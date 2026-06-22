'use strict';

const router = require('express').Router();
const bcrypt = require('bcryptjs');
const Joi = require('joi');
const { generateTokens } = require('../../shared/utils/token.util');
const { validate } = require('../../middleware/validate.middleware');
const AppError = require('../../shared/errors/AppError');
const ApiResponse = require('../../shared/utils/response.util');
const { query } = require('../../config/database');

const loginSchema = Joi.object({
  email: Joi.string().email().required(),
  password: Joi.string().required(),
});

router.post('/auth/login', validate(loginSchema), async (req, res, next) => {
  try {
    const { email, password } = req.body;

    const defaultEmail = process.env.ADMIN_DEFAULT_EMAIL;
    const defaultPassword = process.env.ADMIN_DEFAULT_PASSWORD;

    if (!defaultEmail || !defaultPassword) {
      throw new AppError('Admin credentials not configured', 500);
    }

    if (email !== defaultEmail) {
      throw new AppError('Invalid credentials', 401);
    }

    let isMatch = false;
    if (defaultPassword.startsWith('$2')) {
      isMatch = await bcrypt.compare(password, defaultPassword);
    } else {
      isMatch = password === defaultPassword;
    }

    if (!isMatch) {
      throw new AppError('Invalid credentials', 401);
    }

    const { accessToken, refreshToken } = generateTokens({
      id: 'admin-super',
      role: 'super_admin',
      roles: ['super_admin'],
    });

    return ApiResponse.success(
      res,
      {
        accessToken,
        refreshToken,
        admin: {
          id: 'admin-super',
          name: 'Default Admin',
          email: defaultEmail,
          role: 'super_admin',
        },
      },
      'Admin login successful'
    );
  } catch (err) {
    next(err);
  }
});

module.exports = router;
