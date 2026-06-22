'use strict';

/**
 * completion.otp.service.js
 *
 * Rapido-style delivery OTP — NO SMS. NO WhatsApp.
 *
 * Flow:
 *  1. Vendor marks work complete → generateOtp() is called automatically
 *  2. A 6-digit code appears on the VENDOR'S app screen
 *  3. Customer reads the code from their own app (booking detail screen)
 *  4. Vendor types it in → verifyOtp() → booking moves to payment_pending
 *
 * The code is stored plain in the DB (not hashed) because:
 *  - It expires in 30 minutes
 *  - Max 5 attempts enforced
 *  - No sensitive data is stored (it's just a session token)
 *
 * Customer sees the OTP on their booking screen.
 * Vendor app shows it too (both can verify).
 */

const crypto   = require('crypto');
const { query, getClient } = require('../config/database');
const AppError = require('../shared/errors/AppError');
const { BOOKING_STATUS } = require('../shared/constants/bookingStatus');

const OTP_TTL_MINUTES = 30;
const MAX_ATTEMPTS    = 5;

// ─── Generate 4-digit numeric OTP ──────────────── ────────────

const _generate4 = () => {
  // Cryptographically random 4-digit code
  const buf = crypto.randomBytes(4);
  return String(buf.readUInt32BE(0) % 10000).padStart(4, '0');
};

// ─── Public API ───────────────────────────────────────────────

/**
 * Generate and store a completion OTP for a booking.
 * Called when vendor marks work_completed.
 *
 * @param {string} bookingId
 * @returns {{ otp: string, expiresAt: Date }}
 *   The OTP is returned so it can be shown directly on the VENDOR app.
 *   Do NOT send it via SMS/WhatsApp.
 */
const generateOtp = async (bookingId) => {
  const bookingR = await query(
    `SELECT id, status FROM bookings WHERE id = $1 AND deleted_at IS NULL`,
    [bookingId]
  );
  if (!bookingR.rows.length) throw new AppError('Booking not found', 404);

  // Invalidate any previous unexpired OTPs
  await query(
    `UPDATE completion_otps
     SET expires_at = NOW()
     WHERE booking_id = $1 AND is_verified = false AND expires_at > NOW()`,
    [bookingId]
  );

  const otp       = _generate4();
  const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

  await query(
    `INSERT INTO completion_otps
       (booking_id, otp_code, max_attempts, expires_at)
     VALUES ($1, $2, $3, $4)`,
    [bookingId, otp, MAX_ATTEMPTS, expiresAt]
  );

  return { otp, expiresAt };
};

/**
 * Regenerate OTP (vendor requests refresh).
 * Rate-limited: only once per 60 seconds.
 *
 * @param {string} vendorUserId
 * @param {string} bookingId
 */
const regenerateOtp = async (vendorUserId, bookingId) => {
  // Verify vendor owns this booking's workshop
  const check = await query(
    `SELECT b.id FROM bookings b
     JOIN workshops w ON w.id = b.workshop_id
     WHERE b.id = $1 AND w.owner_id = $2 AND b.deleted_at IS NULL`,
    [bookingId, vendorUserId]
  );
  if (!check.rows.length) throw new AppError('Booking not found for this vendor', 404);

  // Rate limit: no more than once per 60 seconds
  const recent = await query(
    `SELECT id FROM completion_otps
     WHERE booking_id = $1 AND created_at > NOW() - INTERVAL '60 seconds'
     LIMIT 1`,
    [bookingId]
  );
  if (recent.rows.length) {
    throw new AppError('OTP was just generated. Please wait 60 seconds.', 429);
  }

  return generateOtp(bookingId);
};

/**
 * Get the current active OTP for a booking.
 * Used by BOTH vendor and customer apps to display the code.
 * Returns null if no active OTP.
 *
 * @param {string} bookingId
 */
const getActiveOtp = async (bookingId) => {
  const r = await query(
    `SELECT otp_code, expires_at, attempts, max_attempts
     FROM completion_otps
     WHERE booking_id = $1
       AND is_verified = false
       AND expires_at > NOW()
     ORDER BY created_at DESC
     LIMIT 1`,
    [bookingId]
  );
  if (!r.rows.length) return null;
  return {
    otp:         r.rows[0].otp_code,
    expiresAt:   r.rows[0].expires_at,
    attemptsLeft: r.rows[0].max_attempts - r.rows[0].attempts,
  };
};

/**
 * Verify OTP entered by vendor (customer reads it aloud / shows their screen).
 * On success, booking advances to payment_pending.
 *
 * @param {string} vendorUserId
 * @param {string} bookingId
 * @param {string} enteredOtp
 * @returns {{ verified: boolean, bookingStatus: string }}
 */
const verifyOtp = async (vendorUserId, bookingId, enteredOtp) => {
  if (!enteredOtp || String(enteredOtp).length !== 4) {
    throw new AppError('OTP must be exactly 4 digits', 400);
  }

  // Verify vendor is authorised
  const workshopR = await query(
    `SELECT b.id, b.status FROM bookings b
     JOIN workshops w ON w.id = b.workshop_id
     WHERE b.id = $1 AND w.owner_id = $2 AND b.deleted_at IS NULL`,
    [bookingId, vendorUserId]
  );
  if (!workshopR.rows.length) throw new AppError('Booking not found', 404);

  const booking = workshopR.rows[0];
  if (booking.status !== BOOKING_STATUS.WORK_COMPLETED) {
    throw new AppError('OTP can only be verified after work is completed', 400);
  }

  // Load latest active OTP
  const otpR = await query(
    `SELECT id, otp_code, attempts, max_attempts, expires_at
     FROM completion_otps
     WHERE booking_id = $1
       AND is_verified = false
       AND expires_at > NOW()
     ORDER BY created_at DESC
     LIMIT 1`,
    [bookingId]
  );

  if (!otpR.rows.length) {
    throw new AppError('OTP has expired. Please regenerate.', 400);
  }

  const record = otpR.rows[0];

  if (record.attempts >= record.max_attempts) {
    throw new AppError('Maximum OTP attempts exceeded. Please regenerate.', 400);
  }

  // Increment attempt count
  await query(
    `UPDATE completion_otps SET attempts = attempts + 1 WHERE id = $1`,
    [record.id]
  );

  if (String(enteredOtp).trim() !== record.otp_code) {
    const remaining = record.max_attempts - record.attempts - 1;
    throw new AppError(
      `Incorrect OTP. ${remaining} attempt${remaining !== 1 ? 's' : ''} remaining.`,
      400
    );
  }

  // OTP correct — mark verified and advance booking
  const dbClient = await getClient();
  try {
    await dbClient.query('BEGIN');

    await dbClient.query(
      `UPDATE completion_otps
       SET is_verified = true, verified_at = NOW()
       WHERE id = $1`,
      [record.id]
    );

    await dbClient.query(
      `UPDATE bookings
       SET status = '${BOOKING_STATUS.PAYMENT_PENDING}',
           completion_time = NOW(),
           completion_otp_verified_at = NOW(),
           payment_pending_at = NOW(),
           final_amount_locked_at = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [bookingId]
    );

    await dbClient.query(
      `INSERT INTO booking_status_logs
         (booking_id, status, changed_by, changed_role, notes)
       VALUES ($1, '${BOOKING_STATUS.PAYMENT_PENDING}', $2, 'vendor', 'Completion OTP verified')`,
      [bookingId, vendorUserId]
    );

    await dbClient.query('COMMIT');
  } catch (err) {
    await dbClient.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    dbClient.release();
  }

  return { verified: true, bookingStatus: 'payment_pending' };
};

module.exports = { generateOtp, regenerateOtp, getActiveOtp, verifyOtp };
