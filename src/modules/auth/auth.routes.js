'use strict';

const router = require('express').Router();
const ctrl = require('./auth.controller');
const { validate } = require('../../middleware/validate.middleware');
const { authenticate } = require('../../middleware/auth.middleware');
const {
  otpSendLimiter, otpVerifyLimiter, otpResendLimiter, authLimiter,
} = require('../../middleware/rateLimit.middleware');
const v = require('./auth.validation');

// ─── USER ROUTES (no purpose needed) ─────────────────────
// POST /api/v1/auth/send-otp
router.post('/send-otp', otpSendLimiter, validate(v.sendOtpSchema), ctrl.sendOtp); 

// POST /api/v1/auth/verify-otp
router.post('/verify-otp', otpVerifyLimiter, validate(v.verifyOtpSchema), ctrl.verifyOtp);

// POST /api/v1/auth/resend-otp
router.post('/resend-otp', otpResendLimiter, validate(v.resendOtpSchema), ctrl.resendOtp);

// ─── VENDOR ROUTES (purpose required) ──────── ────────────
// POST /api/v1/auth/vendor/send-otp
router.post('/vendor/send-otp', otpSendLimiter, validate(v.sendOtpSchema), ctrl.sendVendorOtp);
 
//  POST /api/v1/auth/vendor/verify-otp
router.post('/vendor/verify-otp', otpVerifyLimiter, validate(v.verifyOtpSchema), ctrl.verifyVendorOtp);

// ─── COMMON ───────────────────────────────────────────────
// POST /api/v1/auth/google
router.post('/google', authLimiter, validate(v.googleAuthSchema), ctrl.googleAuth);

// POST /api/v1/auth/refresh-token
router.post('/refresh-token', validate(v.refreshTokenSchema), ctrl.refresh);

// POST /api/v1/auth/logout
router.post('/logout', authenticate, ctrl.logout);

module.exports = router;