'use strict';

const router = require('express').Router();
const bcrypt = require('bcryptjs');
const Joi = require('joi');
const { OAuth2Client } = require('google-auth-library');
const { validate } = require('../../middleware/validate.middleware');
const ApiResponse = require('../../shared/utils/response.util');
const authRepo = require('../auth/auth.repository');
const workshopRepo = require('../workshop/workshop.repository');
const { generateTokens } = require('../../shared/utils/token.util');
const { registerSchema, AppError } = require('./vendor.common');
const emailUtil = require('../../shared/utils/email.util');
const otpUtil = require('../../shared/utils/otp.util');

const loginSchema = Joi.object({
  email: Joi.string().email().required(),
  password: Joi.string().required(),
});

const googleLoginSchema = Joi.object({
  idToken: Joi.string().required(),
});

const getRefreshExpiry = () => {
  const d = new Date();
  d.setDate(d.getDate() + 30);
  return d;
};

const createVendorSession = async (user, workshopId, req) => {
  const roles = ['vendor'];
  const payload = { id: user.id, role: 'vendor', roles, mobile: user.mobile };
  if (workshopId) {
    payload.workshopId = workshopId;
  }

  const { accessToken, refreshToken } = generateTokens(payload);
  const expiresAt = getRefreshExpiry();

  await authRepo.createSession({
    userId: user.id,
    role: 'vendor',
    refreshToken,
    deviceInfo: { userAgent: req.headers['user-agent'] },
    ipAddress: req.ip,
    expiresAt,
  });

  return {
    accessToken,
    refreshToken,
    user: { id: user.id, name: user.name, email: user.email, mobile: user.mobile, role: 'vendor' },
  };
};

router.post('/register', validate(registerSchema), async (req, res, next) => {
  try {
    const { mobile, ownerName, email, password } = req.body;
    const hashedPassword = await bcrypt.hash(password, 10);

    let user = await authRepo.findUserByMobile(mobile);
    if (!user) {
      user = await authRepo.createUser({ mobile, name: ownerName, email, password: hashedPassword });
    } else {
      let needsUpdate = false;
      const updates = {};
      if (ownerName && user.name !== ownerName) {
        updates.name = ownerName;
        needsUpdate = true;
      }
      if (email && user.email !== email) {
        updates.email = email;
        needsUpdate = true;
      }
      if (hashedPassword) {
        updates.password = hashedPassword;
        needsUpdate = true;
      }
      if (needsUpdate) {
        user = await authRepo.updateUserProfileFields(user.id, {
          name: updates.name || user.name,
          email: updates.email || user.email,
          password: updates.password || user.password
        });
      }
    }

    if (!user.is_active) {
      throw new AppError('Your account has been deactivated. Please contact support.', 403);
    }

    if (user.role !== 'vendor') {
      await authRepo.updateUserRole(user.id, 'vendor');
      user.role = 'vendor';
    }

    const ownerId = user.id;
    const existing = await workshopRepo.findByOwnerId(ownerId);
    if (existing) throw new AppError('You already have a registered workshop', 409);

    const workshop = await workshopRepo.create({ ownerId, ...req.body });
    return ApiResponse.created(
      res,
      { workshop },
      'Workshop registration submitted. Pending admin approval.'
    );
  } catch (error) {
    next(error);
  }
});

router.post('/login', validate(loginSchema), async (req, res, next) => {
  try {
    const { email, password } = req.body;

    const user = await authRepo.findUserByEmail(email);
    if (!user) {
      throw new AppError('Invalid email or password', 401);
    }

    if (!user.is_active) {
      throw new AppError('Your account has been deactivated. Please contact support.', 403);
    }

    if (!user.password) {
      throw new AppError('Password not set for this account. Please login with OTP or Google Auth.', 401);
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      throw new AppError('Invalid email or password', 401);
    }

    if (user.role !== 'vendor') {
      await authRepo.updateUserRole(user.id, 'vendor');
      user.role = 'vendor';
    }

    const workshop = await workshopRepo.findByOwnerId(user.id);
    if (!workshop) {
      throw new AppError('Workshop not registered. Please complete registration first.', 400);
    }
    if (workshop.approval_status === 'pending') {
      throw new AppError('Workshop approval pending.', 403);
    }
    if (workshop.approval_status === 'rejected') {
      throw new AppError('Workshop registration rejected. Contact support.', 403);
    }
    if (workshop.approval_status === 'suspended') {
      throw new AppError('Workshop suspended. Contact support.', 403);
    }

    const sessionData = await createVendorSession(user, workshop.id, req);
    return ApiResponse.success(res, sessionData, 'Login successful');
  } catch (error) {
    next(error);
  }
});

router.post('/auth/google/callback', validate(googleLoginSchema), async (req, res, next) => {
  try {
    const { idToken } = req.body;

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

    const { sub: googleId, email } = payload;

    let user = await authRepo.findUserByGoogleId(googleId);
    if (!user) {
      user = await authRepo.findUserByEmail(email);
      if (!user) {
        throw new AppError('Google account not registered. Please register first.', 403);
      }
      await authRepo.updateUserGoogleId(user.id, googleId);
      user.google_id = googleId;
    }

    if (!user.is_active) {
      throw new AppError('Your account has been deactivated. Please contact support.', 403);
    }

    if (user.role !== 'vendor') {
      await authRepo.updateUserRole(user.id, 'vendor');
      user.role = 'vendor';
    }

    const workshop = await workshopRepo.findByOwnerId(user.id);
    if (!workshop) {
      throw new AppError('Workshop not registered. Please complete registration first.', 400);
    }
    if (workshop.approval_status === 'pending') {
      throw new AppError('Workshop approval pending.', 403);
    }
    if (workshop.approval_status === 'rejected') {
      throw new AppError('Workshop registration rejected. Contact support.', 403);
    }
    if (workshop.approval_status === 'suspended') {
      throw new AppError('Workshop suspended. Contact support.', 403);
    }

    const sessionData = await createVendorSession(user, workshop.id, req);
    return ApiResponse.success(res, sessionData, 'Google login successful');
  } catch (error) {
    next(error);
  }
});

// ─── Forgot / Reset Password ────────────────────────────────
const forgotPasswordSchema = Joi.object({
  email: Joi.string().email().required(),
});

const resetPasswordSchema = Joi.object({
  email: Joi.string().email().required(),
  otp: Joi.string().length(4).pattern(/^\d+$/).required(),
  password: Joi.string().min(6).required(),
});

router.post('/forgot-password', validate(forgotPasswordSchema), async (req, res, next) => {
  try {
    const { email } = req.body;
    
    const user = await authRepo.findUserByEmail(email);
    if (!user) {
      throw new AppError('No account found with this email address.', 404);
    }
    
    if (!user.is_active) {
      throw new AppError('Your account has been deactivated. Please contact support.', 403);
    }
    
    if (user.role !== 'vendor') {
      throw new AppError('Access denied.', 403);
    }

    const otp = otpUtil.generateOtp();
    const otpHash = await otpUtil.hashOtp(otp);
    
    const expiryMinutes = parseInt(process.env.OTP_EXPIRY_MINUTES) || 10;
    const expiresAt = new Date(Date.now() + expiryMinutes * 60 * 1000);
    
    await authRepo.saveOtp({
      mobile: email,
      otpHash,
      purpose: 'vendor_forgot_password',
      expiresAt,
    });
    
    await emailUtil.sendOtpEmail(email, otp);
    
    return ApiResponse.success(res, null, 'OTP verification code sent to your email.');
  } catch (error) {
    next(error);
  }
});

const verifyResetOtpSchema = Joi.object({
  email: Joi.string().email().required(),
  otp: Joi.string().length(4).pattern(/^\d+$/).required(),
});

router.post('/verify-reset-otp', validate(verifyResetOtpSchema), async (req, res, next) => {
  try {
    const { email, otp } = req.body;
    
    const user = await authRepo.findUserByEmail(email);
    if (!user) {
      throw new AppError('No account found with this email address.', 404);
    }
    
    if (!user.is_active) {
      throw new AppError('Your account has been deactivated. Please contact support.', 403);
    }

    const otpRecord = await authRepo.getValidOtp(email, 'vendor_forgot_password');
    if (!otpRecord) {
      throw new AppError('Verification code expired or invalid. Please request a new one.', 400);
    }
    
    const maxAttempts = parseInt(process.env.OTP_MAX_ATTEMPTS) || 5;
    if (otpRecord.attempt_count >= maxAttempts) {
      await authRepo.markOtpUsed(otpRecord.id);
      throw new AppError('Too many invalid attempts. Please request a new code.', 400);
    }
    
    await authRepo.incrementAttempt(otpRecord.id);
    
    const isValid = await otpUtil.verifyOtp(otp, otpRecord.otp_hash);
    if (!isValid) {
      throw new AppError('Invalid verification code.', 400);
    }
    
    return ApiResponse.success(res, null, 'Verification code verified successfully.');
  } catch (error) {
    next(error);
  }
});

router.post('/reset-password', validate(resetPasswordSchema), async (req, res, next) => {
  try {
    const { email, otp, password } = req.body;
    
    const user = await authRepo.findUserByEmail(email);
    if (!user) {
      throw new AppError('No account found with this email address.', 404);
    }
    
    if (!user.is_active) {
      throw new AppError('Your account has been deactivated. Please contact support.', 403);
    }

    const otpRecord = await authRepo.getValidOtp(email, 'vendor_forgot_password');
    if (!otpRecord) {
      throw new AppError('Verification code expired or invalid. Please request a new one.', 400);
    }
    
    const maxAttempts = parseInt(process.env.OTP_MAX_ATTEMPTS) || 5;
    if (otpRecord.attempt_count >= maxAttempts) {
      await authRepo.markOtpUsed(otpRecord.id);
      throw new AppError('Too many invalid attempts. Please request a new code.', 400);
    }
    
    await authRepo.incrementAttempt(otpRecord.id);
    
    const isValid = await otpUtil.verifyOtp(otp, otpRecord.otp_hash);
    if (!isValid) {
      throw new AppError('Invalid verification code.', 400);
    }
    
    await authRepo.markOtpUsed(otpRecord.id);
    
    const hashedPassword = await bcrypt.hash(password, 10);
    await authRepo.updateUserProfileFields(user.id, { password: hashedPassword });
    
    return ApiResponse.success(res, null, 'Password reset successful. You can now login.');
  } catch (error) {
    next(error);
  }
});

module.exports = router;
