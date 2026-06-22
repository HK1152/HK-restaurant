'use strict';

const { OAuth2Client } = require('google-auth-library');
const authRepo = require('./auth.repository');
const workshopRepo = require('../workshop/workshop.repository');
const { generateOtp, hashOtp, verifyOtp } = require('../../shared/utils/otp.util');
const { generateTokens, verifyRefreshToken } = require('../../shared/utils/token.util');
const { sendSms } = require('../../services/sms.service');
const AppError = require('../../shared/errors/AppError');
const logger = require('../../config/logger');

const OTP_EXPIRY_MINUTES  = parseInt(process.env.OTP_EXPIRY_MINUTES, 10) || 10;
const OTP_MAX_ATTEMPTS    = parseInt(process.env.OTP_MAX_ATTEMPTS, 10)   || 5;
const REFRESH_EXPIRY_DAYS = 30;
const ACCOUNT_RECOVERY_WINDOW_DAYS = 2;

// ─── TEST / DEMO CREDENTIALS (Play Store review bypass) ──────────────────────
// Set these in your .env file. Never commit real values.
// TEST_MOBILE=9999999999
// TEST_OTP=1234
const TEST_MOBILE = process.env.TEST_MOBILE || null;   // e.g. '9999999999'
const TEST_OTP    = process.env.TEST_OTP    || null;   // e.g. '1234'
// ─────────────────────────────────────────────────────────────────────────────

const getRefreshExpiry = () => {
  const d = new Date();
  d.setDate(d.getDate() + REFRESH_EXPIRY_DAYS);
  return d;
};

const isTestMobile = (mobile) =>
  TEST_MOBILE && TEST_OTP && mobile === TEST_MOBILE;

/**
 * Send OTP
 * purpose = 'user_auth'   → handles both register & login automatically
 * purpose = 'vendor_login'| 'vendor_reg' → vendor flow with validation
 */
const sendOtp = async (mobile, purpose = 'user_auth') => {

  // ── Vendor login validation ──────────────────────────────────────────────
  if (purpose === 'vendor_login') {
    const user = await authRepo.findUserByMobile(mobile);
    if (!user) throw new AppError('Vendor account not found. Please register first.', 404);
    if (user.role !== 'vendor') throw new AppError('This account is not a vendor account.', 403);

    const workshop = await workshopRepo.findByOwnerId(user.id);
    if (!workshop) throw new AppError('Workshop not registered. Please complete registration first.', 400);
    if (workshop.approval_status === 'pending')   throw new AppError('Workshop approval pending.', 403);
    if (workshop.approval_status === 'rejected')  throw new AppError('Workshop registration rejected. Contact support.', 403);
    if (workshop.approval_status === 'suspended') throw new AppError('Workshop suspended. Contact support.', 403);
    if (workshop.approval_status !== 'approved')  throw new AppError('Workshop not in valid status.', 403);
  }

  // ── Test number: skip SMS, store a fixed-hash OTP ────────────────────────
  if (isTestMobile(mobile)) {
    logger.info(`[TEST] OTP flow for test mobile: ${mobile}`);
    const otpHash   = await hashOtp(TEST_OTP);
    const expiresAt = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000);
    await authRepo.saveOtp({ mobile, otpHash, purpose, expiresAt });
    return { expiresInMinutes: OTP_EXPIRY_MINUTES };
  }

  // ── Rate limit check ─────────────────────────────────────────────────────
  const recentCount = await authRepo.countRecentOtps(mobile, 15);
  if (recentCount >= 5) {
    throw new AppError('Too many OTP requests. Please wait 15 minutes.', 429);
  }

  // ── Generate & send real OTP ─────────────────────────────────────────────
  const otp       = generateOtp();
  const otpHash   = await hashOtp(otp);
  const expiresAt = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000);

  await authRepo.saveOtp({ mobile, otpHash, purpose, expiresAt });

  // SMS format required by Google SMS Retriever API:
  // Must start with <#>, contain the OTP, and end with the 11-char app hash.
  // Replace APP_HASH_HERE with your actual app hash from the SMS Retriever helper.
  const appHash  = process.env.SMS_APP_HASH || 'XXXXXXXXXXX'; // 11 chars
  const smsText  = `<#> Your OTP is ${otp}. Valid for ${OTP_EXPIRY_MINUTES} minutes. Do not share it with anyone.\n${appHash}`;

  // Send SMS in the background so it doesn't block the API response
  sendSms(mobile, smsText).catch((err) => {
    logger.error(`Failed to send SMS to ${mobile} in background: ${err.message}`);
  });

  logger.info(`OTP sent to ${mobile} for purpose: ${purpose} (asynchronous)`);

  return { expiresInMinutes: OTP_EXPIRY_MINUTES };
};

/**
 * Verify OTP and login/register
 */
const verifyOtpAndLogin = async (mobile, otp, purpose = 'user_auth', meta = {}, profile = {}) => {

  // ── Test number: verify fixed OTP directly ───────────────────────────────
  if (isTestMobile(mobile)) {
    if (otp !== TEST_OTP) {
      throw new AppError('Invalid OTP.', 400);
    }
    logger.info(`[TEST] OTP verified for test mobile: ${mobile}`);
    // Fall through to normal user resolution below
  } else {
    // ── Normal OTP verification ──────────────────────────────────────────
    const otpRecord = await authRepo.getValidOtp(mobile, purpose);

    if (!otpRecord) {
      throw new AppError('OTP expired or not found. Please request a new OTP.', 400);
    }

    if (otpRecord.attempt_count >= OTP_MAX_ATTEMPTS) {
      await authRepo.markOtpUsed(otpRecord.id);
      throw new AppError('Too many incorrect attempts. Please request a new OTP.', 429);
    }

    const isValid = await verifyOtp(otp, otpRecord.otp_hash);
    if (!isValid) {
      await authRepo.incrementAttempt(otpRecord.id);
      const remaining = OTP_MAX_ATTEMPTS - (otpRecord.attempt_count + 1);
      throw new AppError(`Invalid OTP. ${remaining} attempts remaining.`, 400);
    }

    await authRepo.markOtpUsed(otpRecord.id);
  }

  // ── Get or create user ───────────────────────────────────────────────────
  let user      = await authRepo.findUserByMobileAnyStatus(mobile);
  let isNewUser = !user;

  if (user && user.deleted_at) {
    const deletedAtMs    = new Date(user.deleted_at).getTime();
    const recoverUntilMs = deletedAtMs + ACCOUNT_RECOVERY_WINDOW_DAYS * 24 * 60 * 60 * 1000;

    if (Date.now() <= recoverUntilMs) {
      user = await authRepo.restoreSoftDeletedUser(user.id);
      logger.info(`Recovered deleted account for mobile: ${mobile}`);
    } else {
      throw new AppError('Recovery window expired. Account has been permanently deleted.', 403);
    }
  }

  if (!user) {
    user = await authRepo.createUser({
      mobile,
      name:   profile.name   || null,
      gender: profile.gender || null,
      email:  profile.email  || null,
    });
    isNewUser = true;
    logger.info(`New user registered: ${mobile}`);
  } else {
    isNewUser = false;
    logger.info(`Existing user login: ${mobile}`);

    const profilePatch = {};
    if (!user.name   && profile.name)   profilePatch.name   = profile.name;
    if (!user.gender && profile.gender) profilePatch.gender = profile.gender;
    if (!user.email  && profile.email)  profilePatch.email  = profile.email;

    if (Object.keys(profilePatch).length > 0) {
      user = await authRepo.updateUserProfileFields(user.id, profilePatch);
    }
  }

  if (!user.is_active) {
    throw new AppError('Your account has been deactivated. Please contact support.', 403);
  }

  // ── Determine role ───────────────────────────────────────────────────────
  let role = 'user';
  if (purpose === 'vendor_reg' || purpose === 'vendor_login') role = 'vendor';
  else role = user.role || 'user';

  if (user.role !== role) {
    await authRepo.updateUserRole(user.id, role);
    user.role = role;
  }

  // ── Vendor approval check ────────────────────────────────────────────────
  if (purpose === 'vendor_login' || (purpose === 'user_auth' && role === 'vendor')) {
    const workshop = await workshopRepo.findByOwnerId(user.id);
    if (workshop) {
      if (workshop.approval_status === 'pending')   throw new AppError('Workshop approval pending.', 403);
      if (workshop.approval_status === 'rejected')  throw new AppError('Workshop rejected. Contact support.', 403);
      if (workshop.approval_status === 'suspended') throw new AppError('Workshop suspended. Contact support.', 403);
    }
  }

  const tokens = await issueTokens(user, role, meta);

  const isProfileCreated    = Boolean(user.name && user.gender);
  const onboardingRequired  = !isProfileCreated;

  return { ...tokens, isProfileCreated, onboardingRequired };
};

/**
 * Google OAuth login
 */
const googleLogin = async (idToken, meta = {}) => {
  if (!process.env.GOOGLE_CLIENT_ID) {
    throw new AppError('Google OAuth not configured', 503);
  }

  const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
  let payload;
  try {
    const ticket = await client.verifyIdToken({
      idToken,
      audience: process.env.GOOGLE_CLIENT_ID,
    });
    payload = ticket.getPayload();
  } catch {
    throw new AppError('Invalid Google token', 401);
  }

  const { sub: googleId, email, name } = payload;

  let user = await authRepo.findUserByGoogleId(googleId);
  if (!user) {
    user = await authRepo.findUserByMobile(email);
    if (user) {
      await authRepo.updateUserGoogleId(user.id, googleId);
    } else {
      user = await authRepo.createUser({ name, email, googleId, mobile: null });
    }
  }

  if (!user.is_active) {
    throw new AppError('Account deactivated. Please contact support.', 403);
  }

  return await issueTokens(user, 'user', meta);
};

/**
 * Refresh access token
 */
const refreshToken = async (token) => {
  let decoded;
  try {
    decoded = verifyRefreshToken(token);
  } catch {
    throw new AppError('Invalid or expired refresh token. Please log in again.', 401);
  }

  const session = await authRepo.findSessionByRefreshToken(token);
  if (!session) {
    throw new AppError('Session not found or expired. Please log in again.', 401);
  }

  const roles   = Array.isArray(decoded.roles) ? decoded.roles : (decoded.role ? [decoded.role] : []);
  const payload = { id: decoded.id, role: decoded.role, roles, workshopId: decoded.workshopId };
  const { accessToken, refreshToken: newRefreshToken } = generateTokens(payload);
  const newExpiry = getRefreshExpiry();

  await authRepo.updateSessionToken(token, newRefreshToken, newExpiry);

  return { accessToken, refreshToken: newRefreshToken };
};

/**
 * Logout
 */
const logout = async (refreshToken) => {
  await authRepo.deleteSession(refreshToken);
};

// ─── PRIVATE ─────────────────────────────────────────────────────────────────

const issueTokens = async (user, role, meta) => {
  const roles   = [role];
  const payload = { id: user.id, role, roles, mobile: user.mobile };

  if (role === 'vendor' && meta.workshopId) {
    payload.workshopId = meta.workshopId;
  }

  const { accessToken, refreshToken } = generateTokens(payload);
  const expiresAt = getRefreshExpiry();

  await authRepo.createSession({
    userId:      user.id,
    role,
    refreshToken,
    deviceInfo:  meta.deviceInfo || null,
    ipAddress:   meta.ip        || null,
    expiresAt,
  });

  return {
    accessToken,
    refreshToken,
    user: { id: user.id, name: user.name, mobile: user.mobile, role },
  };
};

module.exports = { sendOtp, verifyOtpAndLogin, googleLogin, refreshToken, logout };