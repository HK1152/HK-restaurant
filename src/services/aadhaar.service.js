'use strict';

const axios = require('axios');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const logger = require('../config/logger');
const AppError = require('../shared/errors/AppError');

/**
 * Initiate Aadhaar OTP verification via UIDAI / eKYC partner (Digio/Hyperverge)
 * Returns txnId for subsequent OTP verification step
 */
const initiateAadhaarVerification = async (aadhaarNumber) => {
  if (process.env.NODE_ENV === 'development') {
    logger.info(`[DEV AADHAAR] Initiated for xxxx-xxxx-${aadhaarNumber.slice(-4)}`);
    return { txnId: `MOCK_TXN_${uuidv4()}`, provider: 'mock' };
  }

  try {
    // Integration with UIDAI sandbox or eKYC partner API
    const response = await axios.post(
      `${process.env.UIDAI_API_URL}/generateOtp`,
      {
        uid: aadhaarNumber,
        txnId: uuidv4(),
        consent: 'Y',
      },
      {
        headers: {
          Authorization: `Bearer ${process.env.UIDAI_API_KEY}`,
          'Content-Type': 'application/json',
        },
        timeout: 15000,
      }
    );

    if (!response.data?.txnId) {
      throw new AppError('Aadhaar OTP generation failed', 502);
    }

    return { txnId: response.data.txnId };
  } catch (err) {
    logger.error('Aadhaar initiation failed:', err.message);
    if (err.isOperational) throw err;
    throw new AppError('Aadhaar verification service unavailable', 503);
  }
};

/**
 * Verify Aadhaar OTP — returns { verified: bool, maskedAadhaar }
 */
const verifyAadhaarOtp = async (txnId, otp) => {
  if (process.env.NODE_ENV === 'development') {
    if (otp === '123456') {
      return { verified: true, maskedAadhaar: 'XXXX-XXXX-1234' };
    }
    return { verified: false };
  }

  try {
    const response = await axios.post(
      `${process.env.UIDAI_API_URL}/verifyOtp`,
      { txnId, otp },
      {
        headers: {
          Authorization: `Bearer ${process.env.UIDAI_API_KEY}`,
          'Content-Type': 'application/json',
        },
        timeout: 15000,
      }
    );

    const verified = response.data?.status === 'Y';
    return {
      verified,
      maskedAadhaar: response.data?.maskedAadhaar || null,
    };
  } catch (err) {
    logger.error('Aadhaar OTP verification failed:', err.message);
    throw new AppError('Aadhaar OTP verification failed', 502);
  }
};

/**
 * Hash Aadhaar number for secure storage (never store plaintext)
 */
const hashAadhaar = async (aadhaarNumber) => {
  return bcrypt.hash(aadhaarNumber, 12);
};

module.exports = { initiateAadhaarVerification, verifyAadhaarOtp, hashAadhaar };
