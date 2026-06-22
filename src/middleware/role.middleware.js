'use strict';

const AppError = require('../shared/errors/AppError');

/**
 * RBAC — allow only specified roles
 * Usage: authorize('admin', 'super_admin')
 */
const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return next(new AppError('Authentication required', 401));
    }

    // Super admin always allowed (full access).
    const userRoles = Array.isArray(req.user.roles)
      ? req.user.roles
      : (req.user.role ? [req.user.role] : []);

    if (userRoles.includes('super_admin')) return next();

    if (!roles.some((r) => userRoles.includes(r))) {
      return next(new AppError('You do not have permission to perform this action', 403));
    }
    next();
  };
};

module.exports = { authorize };
