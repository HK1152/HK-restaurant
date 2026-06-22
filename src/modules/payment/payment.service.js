'use strict';

/**
 * payment.service.js
 *
 * Two payment modes:
 *
 * ONLINE (Razorpay split):
 *   1. initiatePayment  — creates Razorpay order with transfer splits
 *                         (vendor net → vendor account, commission → platform account)
 *   2. verifyPayment    — customer-side signature verify + DB capture
 *   3. handleWebhook    — Razorpay server-side confirmation (idempotent)
 *   On capture: commission record → PAID (auto-deducted by gateway)
 *
 * COD:
 *   1. confirmCodPayment — vendor confirms cash received from customer
 *   On confirm: commission record → UNPAID with payment_type=COD
 *               admin will collect commission separately
 *
 * No wallet, no cod_collections table, no finance_ledger table.
 * Single source of truth: payments + commissions tables.
 */

const crypto = require('crypto');
const { query, getClient } = require('../../config/database');
const logger = require('../../config/logger');
const AppError = require('../../shared/errors/AppError');
const invoiceRepo = require('../invoice/invoice.repository');
const commissionService = require('../commission/commission.service');

let razorpay;

const toMoney = (v) => Number(Number(v || 0).toFixed(2));

// ─── Razorpay helpers ────────────────────────────────────────────────────────

const getRazorpay = () => {
  if (!razorpay) {
    const Razorpay = require('razorpay');
    razorpay = new Razorpay({
      key_id:    process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET,
    });
  }
  return razorpay;
};

const verifyPaymentSignature = ({ orderId, paymentId, signature }) => {
  const expected = crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  return expected === signature;
};

const verifyWebhookSignature = (rawBody, receivedSig) => {
  const expected = crypto
    .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody)
    .digest('hex');
  return expected === receivedSig;
};

// ─── Razorpay order creation ─────────────────────────────────────

const createRazorpayOrder = async ({ amount, bookingId, userId }) => {
  try {
    const order = await getRazorpay().orders.create({
      amount:   Math.round(amount * 100),
      currency: 'INR',
      receipt:  `motnic_${bookingId.split('-')[0]}`,
      notes:    { bookingId, userId }
    });
    logger.info(`Razorpay order created: ${order.id} for booking ${bookingId}`);
    return { order };
  } catch (err) {
    logger.error('Razorpay order creation failed:', err.message);
    throw new AppError('Payment initiation failed', 502);
  }
};

// ─── DB helpers ─────────────────────────────────────────────────────────────

/**
 * Load booking + check it belongs to this user and is ready for payment.
 */
const loadBookingForPayment = async (bookingId, userId) => {
  const r = await query(
    `SELECT
       b.*,
       w.owner_id     AS vendor_user_id,
       w.id           AS workshop_id,
       w.razorpay_account_id AS vendor_account_id
     FROM bookings b
     JOIN workshops w ON w.id = b.workshop_id
     WHERE b.id = $1
       AND b.user_id = $2
       AND b.deleted_at IS NULL`,
    [bookingId, userId]
  );
  return r.rows[0] || null;
};

const ensureCommissionRowForBooking = async (booking) => {
  const dbClient = await getClient();
  try {
    await dbClient.query('BEGIN');
    await commissionService.ensureCommissionForBooking(dbClient, {
      bookingId: booking.id,
      vendorId: booking.vendor_user_id,
      totalAmount: booking.final_amount != null ? Number(booking.final_amount) : Number(booking.total_amount),
    });
    await dbClient.query('COMMIT');
  } catch (err) {
    await dbClient.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    dbClient.release();
  }
};

/**
 * Capture an online payment inside a transaction.
 * Idempotent — if already captured, just ensures commission is marked paid.
 */
const captureOnlinePayment = async (dbClient, { bookingId, userId, orderId, paymentId, signature }) => {
  const paymentRes = await dbClient.query(
    `SELECT p.*, b.workshop_id, w.owner_id AS vendor_user_id
     FROM payments p
     JOIN bookings b ON b.id = p.booking_id
     LEFT JOIN workshops w ON w.id = b.workshop_id
     WHERE p.gateway_order_id = $1
       AND p.user_id = $2
       AND p.booking_id = $3
     FOR UPDATE`,
    [orderId, userId, bookingId]
  );

  const payment = paymentRes.rows[0];
  if (!payment) throw new AppError('Payment record not found', 400);

  // Already captured — ensure downstream is consistent and return
  if (payment.status === 'captured') {
    await commissionService.markCommissionOnlinePaid(dbClient, {
      bookingId,
      vendorId: payment.vendor_user_id,
      commissionPaidAmount: toMoney(payment.platform_fee_amount),
    });
    await invoiceRepo.createInvoiceFromCapturedPayment(dbClient, payment.id);
    return { payment, alreadyCaptured: true };
  }

  if (payment.status !== 'pending') {
    throw new AppError('Payment cannot be captured in its current state', 400);
  }

  // Fetch the exact commission amount calculated at checkout
  const commRes = await dbClient.query(
    `SELECT commission_amount FROM commissions WHERE booking_id = $1 AND vendor_id = $2`,
    [bookingId, payment.vendor_user_id]
  );
  
  const commissionAmount = commRes.rows.length ? Number(commRes.rows[0].commission_amount) : 0;
  const vendorNetAmount = payment.amount - commissionAmount;

  const updated = await dbClient.query(
    `UPDATE payments SET
       gateway_payment_id  = $1,
       gateway_signature   = $2,
       status              = 'captured',
       captured_at         = NOW(),
       platform_fee_rate   = 0,
       platform_fee_amount = $3,
       vendor_net_amount   = $4,
       payment_type        = 'ONLINE',
       payment_status      = 'SUCCESS',
       commission_status   = 'PAID',
       transaction_id      = $1,
       gateway_response    = $5::jsonb,
       payment_method      = COALESCE(payment_method, 'online')
     WHERE id = $6
     RETURNING *`,
    [
      paymentId,
      signature,
      commissionAmount,
      vendorNetAmount,
      JSON.stringify({ order_id: orderId, payment_id: paymentId }),
      payment.id,
    ]
  );

  const captured = updated.rows[0];

  // Mark commission as paid (online commission goes directly to admin Razorpay account)
  await commissionService.markCommissionOnlinePaid(dbClient, {
    bookingId,
    vendorId: payment.vendor_user_id,
    commissionPaidAmount: commissionAmount,
  });

  const invoice = await invoiceRepo.createInvoiceFromCapturedPayment(dbClient, captured.id);
  return { payment: captured, invoice };
};

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * POST /api/v1/payments/initiate
 * Customer requests an online payment order for a completed job.
 */
const initiatePayment = async (userId, { bookingId }) => {

  const booking = await loadBookingForPayment(bookingId, userId);
  if (!booking)              throw new AppError('Booking not found', 404);
  if (!booking.vendor_user_id) throw new AppError('Vendor not found for booking', 404);

  // Job must be completed before payment
  const isCompleted = !!(booking.completion_time || booking.final_amount_locked_at);
  if (!isCompleted) throw new AppError('Cannot initiate payment before job completion', 400);

  const finalAmount = booking.final_amount != null ? Number(booking.final_amount) : Number(booking.total_amount);
  if (!Number.isFinite(finalAmount) || finalAmount <= 0) throw new AppError('Invalid booking amount', 400);

  // Always self-heal commission state from the booking before proceeding.
  await ensureCommissionRowForBooking(booking);
  const commissionRow = await query(
    `SELECT commission_status, payment_type
     FROM commissions
     WHERE booking_id = $1 AND vendor_id = $2`,
    [bookingId, booking.vendor_user_id]
  );
  const c = commissionRow.rows[0] || { commission_status: 'UNPAID', payment_type: null };
  if (c.commission_status === 'PAID')   throw new AppError('Payment already settled for this job', 400);
  if (c.payment_type === 'COD')         throw new AppError('Job already marked as COD; online payment not allowed', 400);

  // Guard: no duplicate online payment
  const captured = await query(
    `SELECT id FROM payments WHERE booking_id = $1 AND status = 'captured' AND payment_type = 'ONLINE' LIMIT 1`,
    [bookingId]
  );
  if (captured.rows.length) throw new AppError('Online payment already completed', 400);

  // Reuse existing pending order if present (avoids duplicate Razorpay orders)
  const pending = await query(
    `SELECT gateway_order_id, amount, currency
     FROM payments
     WHERE booking_id = $1 AND status = 'pending' AND payment_type = 'ONLINE'
     ORDER BY created_at DESC LIMIT 1`,
    [bookingId]
  );
  if (pending.rows.length) {
    const p = pending.rows[0];
    return { orderId: p.gateway_order_id, amount: p.amount, currency: p.currency || 'INR', key: process.env.RAZORPAY_KEY_ID, reused: true };
  }

  const { order } = await createRazorpayOrder({
    amount: finalAmount,
    bookingId,
    userId,
  });

  await query(
    `INSERT INTO payments (
       booking_id, user_id, amount, currency,
       payment_method, gateway, gateway_order_id, status,
       payment_type, payment_status, commission_status,
       platform_fee_rate, platform_fee_amount, vendor_net_amount,
       transaction_id, gateway_response
     ) VALUES ($1,$2,$3,$4,'online','razorpay',$5,'pending','ONLINE','PENDING','UNPAID',0,0,0,$5,'{}'::jsonb)`,
    [bookingId, userId, finalAmount, order.currency || 'INR', order.id]
  );

  return { orderId: order.id, amount: order.amount, currency: order.currency, key: process.env.RAZORPAY_KEY_ID };
};

/**
 * POST /api/v1/payments/verify
 * Customer-side verification after Razorpay checkout completes.
 */
const verifyPayment = async (userId, { orderId, paymentId, signature, bookingId }) => {
  if (!verifyPaymentSignature({ orderId, paymentId, signature })) {
    throw new AppError('Payment signature verification failed', 400);
  }

  const dbClient = await getClient();
  try {
    await dbClient.query('BEGIN');

    const booking = await dbClient.query(
      `SELECT id FROM bookings
       WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
         AND (completion_time IS NOT NULL OR final_amount_locked_at IS NOT NULL)`,
      [bookingId, userId]
    );
    if (!booking.rows.length) throw new AppError('Booking not found or not yet completed', 404);

    const result = await captureOnlinePayment(dbClient, { bookingId, userId, orderId, paymentId, signature });

    await dbClient.query(`UPDATE bookings SET updated_at = NOW() WHERE id = $1`, [bookingId]);
    await dbClient.query('COMMIT');

    return {
      verified:      true,
      paymentId,
      invoiceId:     result.invoice?.id || null,
      paymentStatus: result.payment.status,
    };
  } catch (err) {
    await dbClient.query('ROLLBACK');
    throw err;
  } finally {
    dbClient.release();
  }
};

/**
 * POST /api/v1/payments/cod-confirm
 * Vendor confirms cash was collected from customer.
 * Commission record stays UNPAID — vendor owes admin.
 */
const confirmCodPayment = async (vendorId, { bookingId, collectedAmount, referenceNo, notes }) => {
  const dbClient = await getClient();
  try {
    await dbClient.query('BEGIN');

    // Verify booking belongs to this vendor's workshop
    const bookingRes = await dbClient.query(
      `SELECT b.*, b.user_id AS booking_user_id, w.owner_id AS vendor_user_id
       FROM bookings b
       JOIN workshops w ON w.id = b.workshop_id
       WHERE b.id = $1 AND w.owner_id = $2 AND b.deleted_at IS NULL
       FOR UPDATE`,
      [bookingId, vendorId]
    );
    if (!bookingRes.rows.length) throw new AppError('Booking not found for this vendor', 404);

    const booking = bookingRes.rows[0];

    // Job must be completed before COD can be confirmed
    if (!(booking.completion_time || booking.final_amount_locked_at)) {
      throw new AppError('Cannot confirm COD before job completion', 400);
    }

    const finalAmount = booking.final_amount != null ? Number(booking.final_amount) : Number(booking.total_amount);
    const amount = collectedAmount != null ? Number(collectedAmount) : finalAmount;
    if (!Number.isFinite(amount) || amount <= 0) throw new AppError('Invalid COD amount', 400);

    // Idempotency — already confirmed
    const existing = await dbClient.query(
      `SELECT * FROM payments WHERE booking_id = $1 AND payment_type = 'COD' AND payment_status = 'SUCCESS' LIMIT 1`,
      [bookingId]
    );
    if (existing.rows.length) {
      const p = existing.rows[0];
      const invRes = await dbClient.query(`SELECT * FROM invoices WHERE payment_id = $1 LIMIT 1`, [p.id]);
      await dbClient.query('COMMIT');
      return { payment: p, paymentType: 'COD', invoice: invRes.rows[0] || null };
    }

    // Always self-heal commission state from the booking before proceeding.
    await commissionService.ensureCommissionForBooking(dbClient, {
      bookingId,
      vendorId,
      totalAmount: booking.final_amount != null ? Number(booking.final_amount) : Number(booking.total_amount),
    });

    const refreshedCommissionRow = await dbClient.query(
      `SELECT commission_status, payment_type, commission_amount
       FROM commissions WHERE booking_id = $1 AND vendor_id = $2`,
      [bookingId, vendorId]
    );

    const c = refreshedCommissionRow.rows[0] || { commission_status: 'UNPAID', payment_type: null, commission_amount: 0 };
    if (c.commission_status === 'PAID') throw new AppError('Commission already settled', 400);
    if (c.payment_type === 'ONLINE')    throw new AppError('Job has an online payment; COD confirmation not allowed', 400);

    const platformFeeAmount = Number(c.commission_amount || 0);
    const vendorNetAmount = Number((amount - platformFeeAmount).toFixed(2));

    // Record the COD payment
    const paymentInsert = await dbClient.query(
      `INSERT INTO payments (
         booking_id, user_id, amount, currency,
         payment_method, gateway, gateway_order_id,
         status, payment_type, payment_status, commission_status,
         platform_fee_rate, platform_fee_amount, vendor_net_amount,
         transaction_id, gateway_response, captured_at
       ) VALUES ($1,$2,$3,'INR','cod','manual',NULL,'captured','COD','SUCCESS','UNPAID',0,$4,$5,$6,$7::jsonb,NOW())
       RETURNING *`,
      [
        bookingId,
        booking.booking_user_id,
        amount,
        platformFeeAmount,
        vendorNetAmount,
        referenceNo || null,
        JSON.stringify({ reference_no: referenceNo || null, notes: notes || null }),
      ]
    );

    const payment = paymentInsert.rows[0];

    // Mark commission as COD type — still UNPAID (vendor owes admin)
    await commissionService.markCommissionCodConfirmed(dbClient, { bookingId, vendorId });

    // Generate invoice
    const invoice = await invoiceRepo.createInvoiceFromCapturedPayment(dbClient, payment.id);

    await dbClient.query('COMMIT');
    return { payment, paymentType: 'COD', invoice };
  } catch (err) {
    await dbClient.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    dbClient.release();
  }
};

/**
 * POST /api/v1/payments/webhook
 * Razorpay server-side webhook — idempotent capture fallback.
 */
const handleWebhook = async (rawBody, signature) => {
  if (!verifyWebhookSignature(rawBody, signature)) {
    throw new AppError('Invalid webhook signature', 400);
  }

  let event;
  try {
    const text = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
    try {
      event = JSON.parse(text);
    } catch (e) {
      // Try a tolerant fallback: trim any trailing characters after the last closing brace/bracket
      const lastBrace = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
      if (lastBrace > 0) {
        const candidate = text.slice(0, lastBrace + 1);
        try {
          event = JSON.parse(candidate);
        } catch (e2) {
          throw new AppError(`Invalid webhook JSON: ${e.message}`, 400);
        }
      } else {
        throw new AppError(`Invalid webhook JSON: ${e.message}`, 400);
      }
    }
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError(`Invalid webhook JSON: ${e.message}`, 400);
  }

  const dbClient = await getClient();
  try {
    await dbClient.query('BEGIN');

    if (event.event === 'payment.captured') {
      const { id: capturedPaymentId, order_id: orderId } = event.payload.payment.entity;

      const paymentRes = await dbClient.query(
        `SELECT p.*, b.workshop_id, w.owner_id AS vendor_user_id
         FROM payments p
         JOIN bookings b ON b.id = p.booking_id
         LEFT JOIN workshops w ON w.id = b.workshop_id
         WHERE p.gateway_order_id = $1
         FOR UPDATE`,
        [orderId]
      );

      if (!paymentRes.rows.length) {
        // Webhook arrived before verify — nothing to do
        await dbClient.query('ROLLBACK');
        return;
      }

      const payment = paymentRes.rows[0];

      if (payment.status !== 'captured') {
        const commRes = await dbClient.query(
          `SELECT commission_amount FROM commissions WHERE booking_id = $1 AND vendor_id = $2`,
          [payment.booking_id, payment.vendor_user_id]
        );
        let platformFeeAmount = commRes.rows.length ? Number(commRes.rows[0].commission_amount) : 0;
        if (!platformFeeAmount) {
          const total = Number(payment.amount);
          platformFeeAmount = total > 93.22 ? 93.22 : total;
        }
        const vendorNetAmount = Number((payment.amount - platformFeeAmount).toFixed(2));

        await dbClient.query(
          `UPDATE payments SET
             status              = 'captured',
             gateway_payment_id  = $1,
             captured_at         = NOW(),
             platform_fee_rate   = 0,
             platform_fee_amount = $2,
             vendor_net_amount   = $3,
             payment_type        = 'ONLINE',
             payment_status      = 'SUCCESS',
             commission_status   = 'PAID',
             transaction_id      = $1,
             gateway_response    = $4::jsonb
           WHERE id = $5`,
          [
            capturedPaymentId,
            platformFeeAmount,
            vendorNetAmount,
            JSON.stringify({ order_id: orderId, payment_id: capturedPaymentId }),
            payment.id,
          ]
        );

        if (payment.vendor_user_id) {
          await commissionService.markCommissionOnlinePaid(dbClient, {
            bookingId: payment.booking_id,
            vendorId:  payment.vendor_user_id,
            commissionPaidAmount: platformFeeAmount,
          });
        }

        await invoiceRepo.createInvoiceFromCapturedPayment(dbClient, payment.id);
      }

    } else if (event.event === 'payment.failed') {
      const { order_id: orderId, error_description: reason } = event.payload.payment.entity;
      await dbClient.query(
        `UPDATE payments SET
           status             = 'failed',
           failure_reason     = $1,
           payment_type       = 'ONLINE',
           payment_status     = 'FAILED',
           commission_status  = 'UNPAID',
           gateway_response   = COALESCE(gateway_response,'{}')::jsonb || jsonb_build_object('failure_reason',$1)
         WHERE gateway_order_id = $2 AND status = 'pending'`,
        [reason, orderId]
      );
    }

    await dbClient.query('COMMIT');
  } catch (err) {
    await dbClient.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    dbClient.release();
  }
};

module.exports = { initiatePayment, verifyPayment, confirmCodPayment, handleWebhook };