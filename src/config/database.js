'use strict';

const { Pool } = require('pg');
const logger = require('./logger');

const pool = new Pool({
  host:     process.env.DB_HOST,
  port:     parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME,
  user:     process.env.DB_USER,
  password: String(process.env.DB_PASSWORD),
  max:      parseInt(process.env.DB_POOL_MAX) || 20,
  idleTimeoutMillis:       Math.max(parseInt(process.env.DB_POOL_IDLE) || 30000, 30000),
  connectionTimeoutMillis: parseInt(process.env.DB_POOL_ACQUIRE) || 30000,
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
});

pool.on('connect', () => {
  logger.debug('New database connection established');
});

pool.on('error', (err) => {
  logger.error('Unexpected DB client error:', err);
  process.exit(-1);
});

const query = async (text, params) => {
  const start = Date.now();
  const res = await pool.query(text, params);
  const duration = Date.now() - start;
  if (duration > 100) {
    logger.warn(`SLOW DB query executed in ${duration}ms: ${text.substring(0, 80)}`);
  } else {
    logger.debug(`DB query executed in ${duration}ms: ${text.substring(0, 80)}`);
  }
  return res;
};

const getClient = () => pool.connect();

const testConnection = async () => {
  const client = await pool.connect();
  try {
    await client.query('SELECT NOW()');
    await client.query(
      `ALTER TABLE workshops 
       ALTER COLUMN category TYPE VARCHAR(500),
       ADD COLUMN IF NOT EXISTS aadhaar_front VARCHAR(500),
       ADD COLUMN IF NOT EXISTS aadhaar_back VARCHAR(500)`
    );
    await client.query(
      `ALTER TABLE otp_store ALTER COLUMN mobile TYPE VARCHAR(150);
       ALTER TABLE otp_store DROP CONSTRAINT IF EXISTS otp_store_purpose_check;`
    );
    logger.info('✅ PostgreSQL connection established and schema verified');
  } finally {
    client.release();
  }
};                                      

module.exports = { pool, query, getClient, testConnection };