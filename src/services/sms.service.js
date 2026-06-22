'use strict';

/**
 * sms.service.js
 * ─────────────────────────────────────────────────────────────
 * Fast2SMS DLT OTP sender
 *
 * How DLT route works:
 *   message        = DLT approved Template Message ID  (e.g. "214823")
 *   variables_values = actual OTP value               (e.g. "482910")
 *   sender_id      = approved Sender ID               (e.g. "MOTNIC")
 *
 * ENV vars needed:
 *   FAST2SMS_API_KEY          = MPBhetT8layUq...
 *   FAST2SMS_SENDER_ID        = MOTNIC
 *   FAST2SMS_ROUTE            = dlt
 *   FAST2SMS_DLT_MESSAGE_ID   = 214823   ← Template Message ID from DLT portal
 * ─────────────────────────────────────────────────────────────
 */

const axios  = require('axios');
const logger = require('../config/logger');

const FAST2SMS_URL = 'https://www.fast2sms.com/dev/bulkV2';

// ── Helpers ───────────────────────────────────────────────────

const normalizeMobile = (mobile) => {
  const digits = String(mobile || '').replace(/\D/g, '');
  if (!digits) throw new Error('Invalid mobile number');
  // Fast2SMS expects 10-digit number only (no country code)
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 10) return digits;
  return digits;
};

const getErrorMessage = (err) => {
  const res = err.response?.data;
  if (!res)                    return err.message || 'Fast2SMS request failed';
  if (typeof res === 'string') return res;
  return res.message || res.return || res.error || err.message || 'Fast2SMS request failed';
};

// ── Main ──────────────────────────────────────────────────────

/**
 * sendSms(mobile, otp)
 * Sends DLT OTP SMS via Fast2SMS.
 */
const sendSms = async (mobile, otp) => {
  // ── Dev/test bypass ─────────────────────────────────────────
  if (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test') {
    logger.info(`[DEV] OTP for ${mobile}: ${otp}`);
    return { success: true, provider: 'dev_mock', otp };
  }

  // ── Config guard ─────────────────────────────────────────────
  const apiKey    = process.env.FAST2SMS_API_KEY;
  const senderId  = process.env.FAST2SMS_SENDER_ID  || 'MOTNIC';
  const route     = process.env.FAST2SMS_ROUTE      || 'dlt';
  const messageId = process.env.FAST2SMS_DLT_MESSAGE_ID;  // "214823"

  if (!apiKey)    throw new Error('FAST2SMS_API_KEY is not configured');
  if (!messageId) throw new Error('FAST2SMS_DLT_MESSAGE_ID is not configured (get it from DLT Manager → Content Template)');

  const formattedMobile = normalizeMobile(mobile);

  // ── API call ─────────────────────────────────────────────────
  // DLT route:
  //   message          → DLT Template Message ID  (NOT the text)
  //   variables_values → OTP value only
  try {
    const response = await axios.post(
      FAST2SMS_URL,
      {
        route:            route,
        sender_id:        senderId,
        message:          messageId,          // ← "214823"  (Template ID)
        variables_values: String(otp),        // ← "482910"  (actual OTP)
        flash:            0,
        numbers:          formattedMobile,    // ← "9876543210"
      },
      {
        headers: {
          authorization:  apiKey,
          'Content-Type': 'application/json',
        },
        timeout: 10000,
      }
    );

    // Fast2SMS returns { return: true, request_id: '...', message: [...] }
    if (response.data?.return === false) {
      throw new Error(response.data?.message?.[0] || 'Fast2SMS rejected the request');
    }

    logger.info(`OTP SMS sent via Fast2SMS to ${formattedMobile} | request_id: ${response.data?.request_id}`);

    return {
      success:    true,
      provider:   'fast2sms',
      requestId:  response.data?.request_id,
    };

  } catch (err) {
    const msg = getErrorMessage(err);
    logger.error(`Fast2SMS OTP delivery failed to ${formattedMobile}: ${msg}`, {
      response: err.response?.data,
    });
    throw new Error(`SMS delivery failed: ${msg}`);
  }
};

module.exports = { sendSms };