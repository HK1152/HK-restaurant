'use strict';

const Joi = require('joi');
const { OTP_LENGTH } = require('../../shared/utils/otp.util');

const mobileSchema = Joi.string()
  .pattern(/^[6-9]\d{9}$/)
  .required()
  .messages({
    'string.pattern.base': 'Enter a valid 10-digit Indian mobile number',
    'any.required': 'Mobile number is required',
  });

// User side - n o purpose needed
exports.sendOtpSchema = Joi.object({
  mobile: mobileSchema,
  purpose: Joi.string().valid('login', 'register', 'vendor_reg', 'vendor_login').default('user_auth'),
});

exports.verifyOtpSchema = Joi.object({
  mobile: mobileSchema,
  otp: Joi.string().length(OTP_LENGTH).pattern(/^\d+$/).required().messages({
    'string.length': `OTP must be ${OTP_LENGTH} digits`,
    'string.pattern.base': 'OTP must contain only digits',
  }),
  name: Joi.string().trim().max(100).optional(),
  gender: Joi.string().trim().max(30).optional(),
  email: Joi.string().email().max(150).optional().allow(''),
  purpose: Joi.string().valid('login', 'register', 'vendor_reg', 'vendor_login', 'user_auth').default('user_auth'),
});

exports.resendOtpSchema = Joi.object({
  mobile: mobileSchema,
  purpose: Joi.string().valid('login', 'register', 'vendor_reg', 'vendor_login', 'user_auth').default('user_auth'),
});

exports.refreshTokenSchema = Joi.object({
  refreshToken: Joi.string().required(),
});

exports.googleAuthSchema = Joi.object({
  idToken: Joi.string().required(),
});