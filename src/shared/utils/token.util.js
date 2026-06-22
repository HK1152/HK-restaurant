'use strict';

const jwt = require('jsonwebtoken');
const jwtConfig = require('../../config/jwt');

/**
 * Generate access + refresh token pair
 */
const generateTokens = (payload) => {
  const accessToken = jwt.sign(payload, jwtConfig.accessSecret, {
    expiresIn: jwtConfig.accessExpiry,
    issuer: 'motnic',
  });

  const refreshToken = jwt.sign(payload, jwtConfig.refreshSecret, {
    expiresIn: jwtConfig.refreshExpiry,
    issuer: 'motnic',
  });

  return { accessToken, refreshToken };
};

/**
 * Verify access token
 */
const verifyAccessToken = (token) => {
  return jwt.verify(token, jwtConfig.accessSecret, { issuer: 'motnic' });
};

/**
 * Verify refresh token
 */
const verifyRefreshToken = (token) => {
  return jwt.verify(token, jwtConfig.refreshSecret, { issuer: 'motnic' });
};

module.exports = { generateTokens, verifyAccessToken, verifyRefreshToken };
