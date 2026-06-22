'use strict';

const bcrypt = require('bcryptjs');
const crypto = require('crypto');

const OTP_LENGTH = 4;
const OTP_MIN = 10 ** (OTP_LENGTH - 1);
const OTP_MAX = 10 ** OTP_LENGTH;

/**
 * Generate a secure 4-digit OTP
 */
const generateOtp = () => {
  return String(crypto.randomInt(OTP_MIN, OTP_MAX));
};

/**
 * Hash OTP using SHA-256 (fast, native, non-blocking)
 */
const hashOtp = async (otp) => {
  return crypto.createHash('sha256').update(String(otp)).digest('hex');
};

/**
 * Verify OTP against hash (backward compatible with bcrypt)
 */
const verifyOtp = async (otp, hash) => {
  if (!hash) return false;
  if (hash.startsWith('$2a$') || hash.startsWith('$2b$')) {
    return bcrypt.compare(String(otp), hash);
  }
  const currentHash = crypto.createHash('sha256').update(String(otp)).digest('hex');
  return currentHash === hash;
};

module.exports = { OTP_LENGTH, generateOtp, hashOtp, verifyOtp };
