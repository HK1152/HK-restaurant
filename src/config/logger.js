'use strict';

const winston = require('winston');
const path = require('path');
const fs = require('fs');

const logDir = process.env.LOG_DIR || './logs';
if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });

const { combine, timestamp, printf, colorize, errors, json } = winston.format;

const consoleFormat = printf(({ level, message, timestamp, stack }) => {
  return `${timestamp} [${level}]: ${stack || message}`;
});

const transports = [
  new winston.transports.File({
    filename: path.join(logDir, 'error.log'),
    level: 'error',
    maxsize: 10 * 1024 * 1024, // 10MB
    maxFiles: 5,
    format: combine(timestamp(), errors({ stack: true }), json()),
  }),
  new winston.transports.File({
    filename: path.join(logDir, 'combined.log'),
    maxsize: 20 * 1024 * 1024,
    maxFiles: 10,
    format: combine(timestamp(), errors({ stack: true }), json()),
  }),
];

if (process.env.NODE_ENV !== 'production') {
  transports.push(
    new winston.transports.Console({
      format: combine(
        colorize(),
        timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
        errors({ stack: true }),
        consoleFormat
      ),
    })
  );
}

// Add CloudWatch in production
if (process.env.NODE_ENV === 'production' && process.env.AWS_CLOUDWATCH_LOG_GROUP) {
  try {
    const WinstonCloudWatch = require('winston-cloudwatch');
    transports.push(
      new WinstonCloudWatch({
        logGroupName: process.env.AWS_CLOUDWATCH_LOG_GROUP,
        logStreamName: `motnic-api-${new Date().toISOString().split('T')[0]}`,
        awsRegion: process.env.AWS_REGION,
        jsonMessage: true,
      })
    );
  } catch (e) {
    // CloudWatch optional
  }
}

const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  defaultMeta: { service: 'motnic-api' },
  transports,
  exitOnError: false,
});

module.exports = logger;
