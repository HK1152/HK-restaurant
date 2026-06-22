'use strict';

const rateLimit = require('express-rate-limit');

const createLimiter = (options) =>
  rateLimit({
    standardHeaders: true,
    legacyHeaders: false,
    ...options,
  });

const globalLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: 10000,
  message: { success: false, message: 'Too many requests. Please slow down.' },
  skip: (req) => req.originalUrl === '/api-docs' || req.originalUrl === '/api-docs.json',
});

const otpSendLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  keyGenerator: (req) => `otp_send:${req.ip}:${req.body.mobile || ''}`,
  message: { success: false, message: 'Too many OTP requests. Please wait 15 minutes.' },
});

const otpVerifyLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  keyGenerator: (req) => `otp_verify:${req.ip}:${req.body.mobile || ''}`,
  message: { success: false, message: 'Too many OTP attempts. Please wait 15 minutes.' },
});

const otpResendLimiter = createLimiter({
  windowMs: 60 * 60 * 1000,
  max: 1000,
  keyGenerator: (req) => `otp_resend:${req.body.mobile || req.ip}`,
  message: { success: false, message: 'Maximum OTP resends reached. Try after 1 hour.' },
});

const authLimiter = createLimiter({
  windowMs: 5 * 60 * 1000,
  max: 1000,
  message: { success: false, message: 'Too many auth requests. Please wait.' },
});

const bookingLimiter = createLimiter({
  windowMs: 60 * 60 * 1000,
  max: 1000,
  keyGenerator: (req) => `booking:${req.user?.id || req.ip}`,
  message: { success: false, message: 'Too many booking requests. Please wait.' },
});

const paymentLimiter = createLimiter({
  windowMs: 60 * 60 * 1000,
  max: 1000,
  keyGenerator: (req) => `payment:${req.user?.id || req.ip}`,
  message: { success: false, message: 'Too many payment requests.' },
});

const nearbyLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: 1000,
  message: { success: false, message: 'Too many location requests.' },
});

const accountDeleteLimiter = createLimiter({
  windowMs: 60 * 60 * 1000,
  max: 3,
  keyGenerator: (req) => `account_delete:${req.user?.id || req.ip}`,
  message: { success: false, message: 'Account deletion limited to 3 attempts per hour. Please try again later.' },
  skip: (req) => !req.user,
});

module.exports = {
  globalLimiter,
  otpSendLimiter,
  otpVerifyLimiter,
  otpResendLimiter,
  authLimiter,
  bookingLimiter,
  paymentLimiter,
  nearbyLimiter,
  accountDeleteLimiter,
};