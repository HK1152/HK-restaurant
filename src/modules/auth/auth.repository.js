'use strict';

const { query, getClient } = require('../../config/database');

/**
 * Count recent OTPs for a mobile (rate-limit check)
 */
const countRecentOtps = async (mobile, windowMinutes = 15) => {
  const result = await query(
    `SELECT COUNT(1) FROM otp_store
     WHERE mobile = $1
       AND created_at > NOW() - INTERVAL '${windowMinutes} minutes'`,
    [mobile]
  );
  return parseInt(result.rows[0].count);
};

/**
 * Save new OTP to database
 */
const saveOtp = async ({ mobile, otpHash, purpose, expiresAt }) => {
  // Invalidate any existing unused OTPs for this mobile+purpose
  await query(
    `UPDATE otp_store SET is_used = true
     WHERE mobile = $1 AND purpose = $2 AND is_used = false`,
    [mobile, purpose]
  );

  const result = await query(
    `INSERT INTO otp_store (mobile, otp_hash, purpose, expires_at)
     VALUES ($1, $2, $3, $4)
     RETURNING id, mobile, otp_hash, purpose, attempt_count, is_used, expires_at, created_at`,
    [mobile, otpHash, purpose, expiresAt]
  );
  return result.rows[0];
};

/**
 * Get latest valid OTP for mobile+purpose
 */
const getValidOtp = async (mobile, purpose) => {
  const result = await query(
    `SELECT id, mobile, otp_hash, purpose, attempt_count, is_used, expires_at, created_at
     FROM otp_store
     WHERE mobile = $1
       AND purpose = $2
       AND is_used = false
       AND expires_at > NOW()
     ORDER BY created_at DESC
     LIMIT 1`,
    [mobile, purpose]
  );
  return result.rows[0] || null;
};

/**
 * Increment attempt count & mark as used
 */
const incrementAttempt = async (otpId) => {
  await query(
    `UPDATE otp_store SET attempt_count = attempt_count + 1 WHERE id = $1`,
    [otpId]
  );
};

const markOtpUsed = async (otpId) => {
  await query(`UPDATE otp_store SET is_used = true WHERE id = $1`, [otpId]);
};

// ─── USER   ──────────────────────────────────────────────────

const findUserByMobile = async (mobile) => {
  const result = await query(
    `SELECT id, mobile, name, gender, email, profile_photo, google_id, role, is_verified, is_active, deleted_at, created_at, updated_at
     FROM users WHERE mobile = $1 AND deleted_at IS NULL`,
    [mobile]
  );
  return result.rows[0] || null;
};

const findUserByEmail = async (email) => {
  const result = await query(
    `SELECT id, mobile, name, gender, email, profile_photo, google_id, role, is_verified, is_active, password, deleted_at, created_at, updated_at
     FROM users WHERE LOWER(email) = LOWER($1) AND deleted_at IS NULL`,
    [email]
  );
  return result.rows[0] || null;
};

const findUserByMobileAnyStatus = async (mobile) => {
  const result = await query(
    `SELECT id, mobile, name, gender, email, profile_photo, google_id, role, is_verified, is_active, deleted_at, created_at, updated_at
     FROM users WHERE mobile = $1`,
    [mobile]
  );
  return result.rows[0] || null;
};

const findUserByGoogleId = async (googleId) => {
  const result = await query(
    `SELECT id, mobile, name, gender, email, profile_photo, google_id, role, is_verified, is_active, deleted_at, created_at, updated_at
     FROM users WHERE google_id = $1 AND deleted_at IS NULL`,
    [googleId]
  );
  return result.rows[0] || null;
};

const createUser = async ({ mobile, name, gender, email, googleId, password }) => {
  const result = await query(
    `INSERT INTO users (mobile, name, gender, email, google_id, password, is_verified)
     VALUES ($1, $2, $3, $4, $5, $6, true)
     RETURNING id, mobile, name, email, profile_photo, google_id, role, is_verified, is_active, deleted_at, created_at, updated_at`,
    [mobile, name || null, gender || null, email || null, googleId || null, password || null]
  );
  return result.rows[0];
};

const updateUserRole = async (userId, role) => {
  await query(`UPDATE users SET role = $1 WHERE id = $2`, [role, userId]);
};

const updateUserName = async (userId, name) => {
  await query(`UPDATE users SET name = $1, updated_at = NOW() WHERE id = $2`, [name, userId]);
};

const updateUserProfileFields = async (userId, { name, gender, email, password }) => {
  const result = await query(
    `UPDATE users
     SET name = COALESCE($1, name),
         gender = COALESCE($2, gender),
         email = COALESCE($3, email),
         password = COALESCE($4, password),
         updated_at = NOW()
     WHERE id = $5
     RETURNING id, mobile, name, gender, email, profile_photo, google_id, role, is_verified, is_active, deleted_at, created_at, updated_at`,
    [name, gender, email, password, userId]
  );
  return result.rows[0] || null;
};

const updateUserGoogleId = async (userId, googleId) => {
  await query(`UPDATE users SET google_id = $1 WHERE id = $2`, [googleId, userId]);
};

const restoreSoftDeletedUser = async (userId) => {
  const result = await query(
    `UPDATE users
     SET is_active = true,
         deleted_at = NULL,
         updated_at = NOW()
     WHERE id = $1
     RETURNING id, mobile, name, email, profile_photo, google_id, role, is_verified, is_active, deleted_at, created_at, updated_at`,
    [userId]
  );
  return result.rows[0] || null;
};

// ─── SESSIONS ─────────────────────────────────────────────

const createSession = async ({ userId, role, refreshToken, deviceInfo, ipAddress, expiresAt }) => {
  const result = await query(
    `INSERT INTO user_sessions (user_id, role, refresh_token, device_info, ip_address, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, user_id, role, refresh_token, device_info, ip_address, expires_at, created_at`,
    [userId, role, refreshToken, deviceInfo ? JSON.stringify(deviceInfo) : null, ipAddress, expiresAt]
  );
  return result.rows[0];
};

const findSessionByRefreshToken = async (refreshToken) => {
  const result = await query(
    `SELECT s.id, s.user_id, s.role, s.refresh_token, s.device_info, s.ip_address, s.expires_at, s.created_at, u.is_active
     FROM user_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.refresh_token = $1 AND s.expires_at > NOW()`,
    [refreshToken]
  );
  return result.rows[0] || null;
};

const deleteSession = async (refreshToken) => {
  await query(`DELETE FROM user_sessions WHERE refresh_token = $1`, [refreshToken]);
};

const deleteAllUserSessions = async (userId) => {
  await query(`DELETE FROM user_sessions WHERE user_id = $1`, [userId]);
};

const updateSessionToken = async (oldRefreshToken, newRefreshToken, newExpiresAt) => {
  await query(
    `UPDATE user_sessions SET refresh_token = $1, expires_at = $2
     WHERE refresh_token = $3`,
    [newRefreshToken, newExpiresAt, oldRefreshToken]
  );
};

module.exports = {
  countRecentOtps, saveOtp, getValidOtp, incrementAttempt, markOtpUsed,
  findUserByMobile, findUserByMobileAnyStatus, findUserByGoogleId, findUserByEmail, createUser,
  updateUserRole, updateUserGoogleId, restoreSoftDeletedUser,
  updateUserName, updateUserProfileFields,
  createSession, findSessionByRefreshToken, deleteSession,
  deleteAllUserSessions, updateSessionToken,
};
