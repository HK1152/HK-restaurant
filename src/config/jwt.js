'use strict';

module.exports = {
  accessSecret: process.env.JWT_ACCESS_SECRET || 'dev_access_secret_min_32_chars_!!',
  refreshSecret: process.env.JWT_REFRESH_SECRET || 'dev_refresh_secret_min_32_chars_!!',
  accessExpiry: process.env.JWT_ACCESS_EXPIRES || '365d',
  refreshExpiry: process.env.JWT_REFRESH_EXPIRES || '30d',
};
