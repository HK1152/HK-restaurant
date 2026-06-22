//admin.routes.js
'use strict';

const { query } = require('../config/database');
const { verifyAccessToken } = require('../shared/utils/token.util');
const AppError = require('../shared/errors/AppError');

/**
 * Verify JWT access token from Authorization header
 */
const authenticate = async (req, res, next) => {
  try {
    let authHeader = req.headers.authorization;
    if (!authHeader && req.query.token) {
      authHeader = `Bearer ${req.query.token}`;
    }

    const allowedPublicPaths = [
      '/api/v1/vendor/register',
    ];
    if ((!authHeader || !authHeader.startsWith('Bearer ')) && allowedPublicPaths.includes(req.originalUrl)) {
      return next();
    }

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next(new AppError('Authorization token missing', 401));
    }

    const token = authHeader.split(' ')[1];
    const decoded = verifyAccessToken(token);

    // Bypass database check for hardcoded admin user
    if (decoded.id === 'admin-super') {
      req.user = decoded;
      return next();
    }

    const userResult = await query(
      `SELECT id, role, is_active, deleted_at
       FROM users
       WHERE id = $1`,
      [decoded.id]
    );
    const userRow = userResult.rows[0];
    if (!userRow || !userRow.is_active || userRow.deleted_at) {
      return next(new AppError('Account not found or deactivated', 401));
    }

    req.user = decoded;
    return next();
  } catch (err) {
    return next(err);
  }
};

/**                                 
 * Optional auth — sets req.user if token present, but doesn't block
 */
const optionalAuth = (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      req.user = verifyAccessToken(token);
    }
  } catch {
    // Ignore invalid tokens for optional auth
  }
  next();
};

module.exports = { authenticate, optionalAuth };
