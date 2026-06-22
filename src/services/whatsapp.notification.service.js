'use strict';

/**
 * whatsapp.notification.service.js
 *
 * WhatsApp notification service using the Fast2SMS Simple API.
 * Uses FAST2SMS_API_KEY and WHATSAPP_PHONE_NUMBER_ID from environment variables.
 *
 * ONLY 2 WhatsApp notifications fire in the entire lifecycle:
 *
 *   1. notifyJobCardCreated(bookingId)
 *      → Fired when vendor creates a job card or accepts a booking
 *      → Template: motnic_booking_confirmed (Message ID: 22045)
 *
 *   2. notifyJobCompleted(bookingId, otp)
 *      → Fired when vendor marks work complete
 *      → Template: motnic_job_completed (Message ID: 22044)
 */

const axios = require('axios');
const { query } = require('../config/database');
const logger = require('../config/logger');

// Template message IDs from Fast2SMS
const TEMPLATES = {
  JOB_CARD_CREATED: 22045, // motnic_booking_confirmed
  VEHICLE_READY:    22940, // motnic_vehicle_ready_for_pickup
  PICKUP_OTP:       22941, // motnic_pickup_otp
};

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Convert any Indian mobile to 12-digit format: 91XXXXXXXXXX
 */
const normalizeMobile = (mobile) => {
  const digits = String(mobile || '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.startsWith('91') && digits.length === 12) return digits;
  return null;
};

const fmt = (n) => `Rs.${Number(n || 0).toFixed(0)}`;

const isConfigured = () =>
  !!(process.env.FAST2SMS_API_KEY && process.env.WHATSAPP_PHONE_NUMBER_ID);

// ── DB log ────────────────────────────────────────────────────────────────────

const _log = async ({ bookingId, recipientId, eventType, templateId, payload, status, msgId }) => {
  await query(
    `INSERT INTO notification_logs
       (booking_id, recipient_id, channel, event_type, template_name,
        payload, status, provider_ref, sent_at)
     VALUES ($1,$2,'whatsapp',$3,$4,$5::jsonb,$6,$7,NOW())`,
    [
      bookingId, recipientId, eventType,
      templateId ? String(templateId) : null,
      JSON.stringify(payload || {}),
      status,
      msgId || null,
    ]
  ).catch((e) => logger.error('[WhatsApp] DB log failed:', e.stack));
};

// ── Booking data loader ───────────────────────────────────────────────────────

const _loadBooking = async (bookingId) => {
  const r = await query(
    `SELECT
       b.id, b.booking_no, b.status,
       b.total_amount, b.final_amount,
       b.scheduled_at, b.work_started_at, b.work_completed_at, b.notes,
       u.id     AS user_id,
       u.name   AS customer_name,
       u.mobile AS customer_mobile,
       v.registration_no,
       v.brand  AS vehicle_brand,
       v.model  AS vehicle_model,
       w.name   AS workshop_name,
       w.address AS workshop_address,
       w.city   AS workshop_city
     FROM bookings b
     JOIN users u          ON u.id = b.user_id
     LEFT JOIN vehicles v  ON v.id = b.vehicle_id
     LEFT JOIN workshops w ON w.id = b.workshop_id
     WHERE b.id = $1 AND b.deleted_at IS NULL`,
    [bookingId]
  );
  return r.rows[0] || null;
};

// ── Core dispatcher ───────────────────────────────────────────────────────────

const _dispatch = async ({
  bookingId,
  recipientId,
  mobile,
  eventType,
  templateId,
  bodyParams = [],
}) => {
  const to = normalizeMobile(mobile);
  if (!to) {
    logger.warn(`[WhatsApp] Invalid mobile for ${eventType}: ${mobile}`);
    await _log({ bookingId, recipientId, eventType, templateId, payload: {}, status: 'skipped' });
    return false;
  }

  // DEV MODE — just log, never call Fast2SMS
  if (process.env.NODE_ENV === 'development') {
    logger.info(
      `[DEV WhatsApp] ▶ ${eventType} (Template: ${templateId}) → ${to}\n` +
      `Variables: ${bodyParams.join('|')}`
    );
    await _log({
      bookingId, recipientId, eventType, templateId,
      payload: { to, bodyParams },
      status: 'dev_mock',
      msgId: `dev-${Date.now()}`,
    });
    return true;
  }

  const apiKey = process.env.FAST2SMS_API_KEY;
  const rawPhoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const phoneNumberId = normalizeMobile(rawPhoneNumberId) || rawPhoneNumberId;

  if (!apiKey || !phoneNumberId) {
    logger.warn('[WhatsApp] FAST2SMS_API_KEY or WHATSAPP_PHONE_NUMBER_ID missing in .env');
    await _log({ bookingId, recipientId, eventType, templateId, payload: { to }, status: 'skipped' });
    return false;
  }

  try {
    const response = await axios.get('https://www.fast2sms.com/dev/whatsapp', {
      params: {
        authorization: apiKey,
        message_id: templateId,
        phone_number_id: phoneNumberId,
        numbers: to,
        variables_values: bodyParams.join('|'),
      },
      timeout: 15000,
    });

    const success = response.data?.return === true || response.data?.status === 'success';
    const msgId = response.data?.request_id || `f2s-${Date.now()}`;

    await _log({
      bookingId, recipientId, eventType, templateId,
      payload: { to, response: response.data },
      status: success ? 'sent' : 'failed',
      msgId,
    });

    if (success) {
      logger.info(`[WhatsApp] ✅ ${eventType} (Template: ${templateId}) sent to ${to} (msgId: ${msgId})`);
    } else {
      logger.error(`[WhatsApp] ❌ ${eventType} (Template: ${templateId}) API rejected: ${JSON.stringify(response.data)}`);
    }
    return success;

  } catch (err) {
    const detail = err.response?.data ? JSON.stringify(err.response.data) : err.message;
    logger.error(`[WhatsApp] ❌ ${eventType} (Template: ${templateId}) FAILED for ${to}: ${detail}`);
    await _log({
      bookingId, recipientId, eventType, templateId,
      payload: { to, error: detail },
      status: 'failed',
    });
    return false;
  }
};

// ════════════════════════════════════════════════════════════════════════════
// PUBLIC API
// ════════════════════════════════════════════════════════════════════════════

/**
 * NOTIFICATION #1 — Job Card Created / Booking Confirmed
 * Sends template motnic_booking_confirmed (22045) via Fast2SMS Simple API
 */
const notifyJobCardCreated = async (bookingId, pdfBuffer = null, pdfFilename = null) => {
  const b = await _loadBooking(bookingId);
  if (!b || !b.customer_mobile) {
    logger.warn(`[WhatsApp] notifyJobCardCreated: no mobile for booking ${bookingId}`);
    return false;
  }

  const workshopAddr = [b.workshop_address, b.workshop_city].filter(Boolean).join(', ') || 'N/A';

  // Template variables mapping:
  // {{1}} = Customer Name
  // {{2}} = Booking No
  // {{3}} = Workshop Name
  // {{4}} = Workshop Address
  const bodyParams = [
    b.customer_name || 'Customer',
    b.booking_no,
    b.workshop_name || 'Workshop',
    workshopAddr,
  ];

  return await _dispatch({
    bookingId,
    recipientId: b.user_id,
    mobile: b.customer_mobile,
    eventType: 'job_card_created',
    templateId: TEMPLATES.JOB_CARD_CREATED,
    bodyParams,
  });
};

// Re-add original notifyJobCompleted implementation
const notifyJobCompleted = async (bookingId, otp, pdfBuffer = null, pdfFilename = null) => {
  const b = await _loadBooking(bookingId);
  if (!b || !b.customer_mobile) {
    logger.warn(`[WhatsApp] notifyJobCompleted: no mobile for booking ${bookingId}`);
    return false;
  }

  const total = fmt(b.final_amount || b.total_amount);

  // Template variables mapping:
  // {{1}} = Customer Name
  // {{2}} = Booking No
  // {{3}} = Workshop Name
  // {{4}} = Amount due
  // {{5}} = Delivery OTP
  const bodyParams = [
    b.customer_name || 'Customer',
    b.booking_no,
    b.workshop_name || 'Workshop',
    total,
    String(otp),
  ];

  return await _dispatch({
    bookingId,
    recipientId: b.user_id,
    mobile: b.customer_mobile,
    eventType: 'job_completed',
    templateId: TEMPLATES.JOB_COMPLETED,
    bodyParams,
  });
};

/**
 * NOTIFICATION #2 — Job Completed
 * Sends template motnic_job_completed (22044) via Fast2SMS Simple API
 */
const notifyVehicleReady = async (bookingId, amountDue) => {
  const b = await _loadBooking(bookingId);
  if (!b || !b.customer_mobile) {
    logger.warn(`[WhatsApp] notifyVehicleReady: no mobile for booking ${bookingId}`);
    return false;
  }
  const total = fmt(amountDue || b.final_amount || b.total_amount);
  const bodyParams = [
    b.customer_name || 'Customer',
    b.booking_no,
    b.workshop_name || 'Workshop',
    total,
  ];
  return await _dispatch({
    bookingId,
    recipientId: b.user_id,
    mobile: b.customer_mobile,
    eventType: 'vehicle_ready',
    templateId: TEMPLATES.VEHICLE_READY,
    bodyParams,
  });
};

const notifyPickupOtp = async (bookingId, otp) => {
  const b = await _loadBooking(bookingId);
  if (!b || !b.customer_mobile) {
    logger.warn(`[WhatsApp] notifyPickupOtp: no mobile for booking ${bookingId}`);
    return false;
  }
  const bodyParams = [
    String(otp),
  ];
  return await _dispatch({
    bookingId,
    recipientId: b.user_id,
    mobile: b.customer_mobile,
    eventType: 'pickup_otp',
    templateId: TEMPLATES.PICKUP_OTP,
    bodyParams,
  });
};

module.exports = {
  notifyJobCardCreated,
  notifyJobCompleted,
  TEMPLATES,
  notifyVehicleReady,
  notifyPickupOtp,
};