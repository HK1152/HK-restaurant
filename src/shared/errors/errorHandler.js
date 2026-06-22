'use strict';

const logger = require('../../config/logger');
const ApiResponse = require('../utils/response.util');

const errorHandler = (err, req, res, next) => {
  let statusCode = err.statusCode || 500;
  let message = err.message || 'Internal Server Error';
  let errors = null;

  // PostgreSQL error codes
  if (err.code === '23505') {
    statusCode = 409;
    const field = err.detail?.match(/\(([^)]+)\)/)?.[1] || 'field';
    message = `${field} already exists`;
  } else if (err.code === '23503') {
    statusCode = 400;
    message = 'Referenced resource does not exist';                         
  } else if (err.code === '23502') {
    statusCode = 400;
    message = 'Required field is missing';
  } else if (err.code === '22P02') {
    statusCode = 400;
    message = 'Invalid UUID format';
  }

  // JWT errors
  if (err.name === 'JsonWebTokenError') {
    statusCode = 401;
    message = 'Invalid token. Please log in again.';
  }
  if (err.name === 'TokenExpiredError') {
    statusCode = 401;
    message = 'Token expired. Please log in again.';
  }
  if (err.name === 'NotBeforeError') {
    statusCode = 401;
    message = 'Token not yet valid.';
  }

  // Joi validation errors (passed manually)
  if (err.isJoi) {
    statusCode = 422;
    message = 'Validation failed';
    errors = err.details?.map((d) => d.message) || null;
  }

  // Log server errors (5xx) with stack trace
  if (statusCode >= 500) {
    logger.error({
      message: err.message,
      stack: err.stack,
      path: req.path,
      method: req.method,
      ip: req.ip,
      userId: req.user?.id,
    });
  } else {
    logger.warn({ message, path: req.path, method: req.method, statusCode });
  }

  return ApiResponse.error(res, message, statusCode, errors);
};

module.exports = errorHandler;
