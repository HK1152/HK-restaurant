'use strict';

/**
 * commission.service.js
 *
 * Commission lifecycle:
 *
 *  1. ensureCommissionForBooking  — called when booking is confirmed (or job finalised).
 *                                   Creates commission record in UNPAID state.
 *
 *  2a. markCommissionOnlinePaid   — called after Razorpay capture.
 *                                   Sets payment_type=ONLINE, status=PAID.
 *                                   Commission was auto-split by gateway; no manual collection needed.
 *
 *  2b. markCommissionCodConfirmed — called after vendor confirms COD cash received.
 *                                   Sets payment_type=COD, status stays UNPAID.
 *                                   Admin must collect commission separately.
 *
 *  3.  recordVendorCommissionPayment — Admin records that a COD vendor has paid their
 *                                      commission dues (cash/transfer to admin).
 *                                      Allocates payment across unpaid commissions FIFO.
 */

const { query, getClient } = require('../../config/database');
const AppError = require('../../shared/errors/AppError');
const commissionRepo = require('./commission.repository');

const toMoney2 = (v) => Number(Number(v || 0).toFixed(2));

// ─── commission rate ─────────────────────────────────────────────────────────

const getCommissionSettings = async () => {
  try {
    const settings = await commissionRepo.getCommissionSettings();
    if (!settings) return _envSettings();
    return settings;
  } catch {
    return _envSettings();
  }
};

const _envSettings = () => {
  const pct = process.env.PLATFORM_COMMISSION_RATE ?? process.env.PLATFORM_FEE_PERCENT ?? 0;
  return {
    commission_percentage: toMoney2(pct),
    platform_fee_amount: 0,
    platform_fee_type: 'flat',
    platform_gst_percent: 0,
    vendor_gst_percent: 0
  };
};

const upsertCommissionSettings = async (settings) => {
  const dbClient = await getClient();
  try {
    await dbClient.query('BEGIN');
    const row = await commissionRepo.setCommissionSettings(dbClient, settings);
    await dbClient.query('COMMIT');
    return row;
  } catch (err) {
    await dbClient.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    dbClient.release();
  }
};

// ─── compute ─────────────────────────────────────────────────────────────────

const computeCommission = ({ totalAmount, commissionPercentage }) => {
  const total            = toMoney2(totalAmount);
  const pct              = toMoney2(commissionPercentage);
  const commissionAmount = toMoney2((total * pct) / 100);
  const vendorEarning    = toMoney2(total - commissionAmount);
  return { totalAmount: total, commissionAmount, vendorEarningAmount: vendorEarning };
};

// ─── lifecycle ───────────────────────────────────────────────────────────────

/**
 * Create (or reset) a commission record for a booking.
 * Called when booking is confirmed. Safe to call multiple times (upserts).
 */
const ensureCommissionForBooking = async (dbClient, { bookingId, vendorId, totalAmount }) => {
  const bookingRow = await dbClient.query(`
    SELECT total_amount, final_amount, applied_platform_fee, total_dynamic_charges, applied_gst_amount, applied_vendor_commission
    FROM bookings WHERE id = $1
  `, [bookingId]);
  
  const b = bookingRow.rows[0];
  if (!b) throw new AppError('Booking not found', 404);

  const total = Number(totalAmount || b.final_amount || b.total_amount || 0);

  let platformFeeDeducted = Number(b.applied_platform_fee || 0);
  const dynamicChargesDeducted = Number(b.total_dynamic_charges || 0);
  const vendorCommissionDeducted = Number(b.applied_vendor_commission || 0);

  const settings = await getCommissionSettings();
  const platformGstPercent = Number(settings?.platform_gst_percent ?? 18);

  if (platformFeeDeducted === 0) {
    if (total > 93.22) {
      platformFeeDeducted = 79;
    } else {
      platformFeeDeducted = total;
    }
  }

  // platformGstDeducted should only be the GST on the platform fee itself (e.g. 18% of 79 = 14.22)
  const platformGstDeducted = toMoney2(platformFeeDeducted * (platformGstPercent / 100));

  const commissionAmount = platformFeeDeducted + dynamicChargesDeducted + platformGstDeducted + vendorCommissionDeducted;
  const vendorEarningAmount = Number(total) - commissionAmount;

  return commissionRepo.ensureCommissionForBooking(dbClient, {
    bookingId,
    vendorId,
    totalAmount:         toMoney2(total),
    commissionAmount:    toMoney2(commissionAmount),
    vendorEarningAmount: toMoney2(vendorEarningAmount),
    platformFeeDeducted: toMoney2(platformFeeDeducted),
    dynamicChargesDeducted: toMoney2(dynamicChargesDeducted),
    platformGstDeducted: toMoney2(platformGstDeducted),
    vendorCommissionDeducted: toMoney2(vendorCommissionDeducted)
  });
};

/**
 * Mark commission PAID after online Razorpay capture.
 * Commission was auto-split by gateway — no further collection needed.
 */
const markCommissionOnlinePaid = async (dbClient, { bookingId, vendorId, commissionPaidAmount }) => {
  return commissionRepo.markCommissionOnlinePaid(dbClient, {
    bookingId,
    vendorId,
    commissionPaidAmount: toMoney2(commissionPaidAmount),
    paidAt: new Date(),
  });
};

/**
 * Mark commission as COD type after vendor confirms cash collection.
 * Status remains UNPAID — admin collects commission separately.
 */
const markCommissionCodConfirmed = async (dbClient, { bookingId, vendorId }) => {
  return commissionRepo.markCommissionCodConfirmed(dbClient, { bookingId, vendorId });
};

// ─── vendor pays commission to admin (COD case) ──────────────────────────────

/**
 * Admin records a payment from a COD vendor settling their commission dues.
 * Allocates across oldest unpaid commissions first (FIFO).
 *
 * Called by admin route — NOT by vendor.
 */
const recordVendorCommissionPayment = async (vendorId, { amountPaid, paidAt, referenceNo, notes }) => {
  const amount = toMoney2(amountPaid);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new AppError('amountPaid must be a positive number', 400);
  }

  const threshold = Number(process.env.MAX_UNPAID_COMMISSIONS_BEFORE_FLAG ?? 0);

  const dbClient = await getClient();
  try {
    await dbClient.query('BEGIN');

    const unpaid = await commissionRepo.getUnpaidCommissionsForVendor(dbClient, vendorId);
    if (!unpaid.rows.length) throw new AppError('No unpaid commissions found for this vendor', 400);

    const vendorPayment = await commissionRepo.insertVendorPayment(dbClient, {
      vendorId,
      amountPaid: amount,
      paidAt:     paidAt || null,
      referenceNo: referenceNo || null,
      notes:      notes || null,
    });

    let remaining = amount;

    for (const c of unpaid.rows) {
      if (remaining <= 0) break;
      const due   = toMoney2(Number(c.commission_amount) - Number(c.paid_amount));
      if (due <= 0) continue;
      const alloc = toMoney2(Math.min(remaining, due));

      await commissionRepo.allocateToCommission(dbClient, {
        vendorPaymentId:  vendorPayment.id,
        commissionId:     c.commission_id,
        allocatedAmount:  alloc,
      });

      const newPaid = toMoney2(Number(c.paid_amount) + alloc);
      await commissionRepo.updateCommissionPaidProgress(dbClient, {
        commissionId:   c.commission_id,
        newPaidAmount:  newPaid,
        paidAt:         alloc >= due ? (paidAt || new Date()) : null,
      });

      remaining = toMoney2(remaining - alloc);
    }

    // Block vendor if too many commissions still unpaid
    if (threshold > 0) {
      const count = await commissionRepo.countUnpaidCommissions(dbClient, vendorId);
      await commissionRepo.updateVendorCommissionFlag(dbClient, {
        vendorId,
        blocked: count > threshold,
        reason:  count > threshold ? `Unpaid commissions (${count}) exceed limit (${threshold})` : null,
      });
    }

    await dbClient.query('COMMIT');
    return { vendorPayment, amountPaid: amount, remainingUnallocatedAmount: remaining };
  } catch (err) {
    await dbClient.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    dbClient.release();
  }
};

// ─── vendor list ─────────────────────────────────────────────────────────────

const listVendorCommissions = async (vendorId, { status, paymentType, from, to, page = 1, limit = 10 }) => {
  return commissionRepo.listVendorCommissions(null, {
    vendorId,
    status,
    paymentType,
    from:  from || null,
    to:    to || null,
    page,
    limit,
  });
};

// ─── admin reports ───────────────────────────────────────────────────────────

const getDailyCommissionSummary = async ({ date }) => {
  let d = new Date().toISOString().slice(0, 10);
  try {
    if (date) {
      const parsed = new Date(date);
      if (!isNaN(parsed.getTime())) {
        d = parsed.toISOString().slice(0, 10);
      }
    }
  } catch(e) {}

  const start  = new Date(`${d}T00:00:00.000Z`);
  const end    = new Date(`${d}T23:59:59.999Z`);


  const [commissions, payments] = await Promise.all([
    query(
      `SELECT
         COUNT(*) FILTER (WHERE commission_status = 'PAID')::int   AS paid_count,
         COUNT(*) FILTER (WHERE commission_status = 'UNPAID')::int AS unpaid_count,
         COALESCE(SUM(commission_amount), 0)::float                 AS total_commission,
         COALESCE(SUM(paid_amount), 0)::float                      AS total_paid
       FROM commissions
       WHERE commission_created_at >= $1 AND commission_created_at <= $2`,
      [start, end]
    ),
    query(
      `SELECT
         COALESCE(SUM(amount_paid), 0)::float AS vendor_payments_total,
         COUNT(*)::int                        AS vendor_payments_count
       FROM vendor_payments
       WHERE paid_at >= $1 AND paid_at <= $2`,
      [start, end]
    ),
  ]);

  return { date: d, ...commissions.rows[0], ...payments.rows[0] };
};

const getWeeklyCommissionReport = async ({ from, to }) => {
  let fromDate = new Date(Date.now() - 7 * 86400000);
  let toDate = new Date();
  try {
    if (from) {
      const f = new Date(from);
      if (!isNaN(f.getTime())) fromDate = f;
    }
    if (to) {
      const t = new Date(to);
      if (!isNaN(t.getTime())) toDate = t;
    }
  } catch(e) {}
  const toKey    = (v) => (v instanceof Date ? v : new Date(v)).toISOString().slice(0, 10);

  const [weekly, vendorWeekly] = await Promise.all([
    query(
      `SELECT
         date_trunc('week', commission_created_at)::date AS week_start,
         COUNT(*) FILTER (WHERE commission_status = 'PAID')::int   AS paid_count,
         COUNT(*) FILTER (WHERE commission_status = 'UNPAID')::int AS unpaid_count,
         COALESCE(SUM(commission_amount), 0)::float                 AS total_commission,
         COALESCE(SUM(paid_amount), 0)::float                      AS total_paid
       FROM commissions
       WHERE commission_created_at >= $1 AND commission_created_at <= $2
       GROUP BY 1 ORDER BY 1`,
      [fromDate, toDate]
    ),
    query(
      `SELECT
         date_trunc('week', paid_at)::date            AS week_start,
         COALESCE(SUM(amount_paid), 0)::float AS vendor_payments_total,
         COUNT(*)::int                        AS vendor_payments_count
       FROM vendor_payments
       WHERE paid_at >= $1 AND paid_at <= $2
       GROUP BY 1 ORDER BY 1`,
      [fromDate, toDate]
    ),
  ]);

  const map = new Map();

  for (const r of weekly.rows) {
    const k = toKey(r.week_start);
    map.set(k, { weekStart: k, paidCount: r.paid_count, unpaidCount: r.unpaid_count, totalCommission: r.total_commission, totalPaid: r.total_paid, vendorPaymentsTotal: 0, vendorPaymentsCount: 0 });
  }

  for (const r of vendorWeekly.rows) {
    const k = toKey(r.week_start);
    if (map.has(k)) {
      const item = map.get(k);
      item.vendorPaymentsTotal = r.vendor_payments_total;
      item.vendorPaymentsCount = r.vendor_payments_count;
    } else {
      map.set(k, { weekStart: k, paidCount: 0, unpaidCount: 0, totalCommission: 0, totalPaid: 0, vendorPaymentsTotal: r.vendor_payments_total, vendorPaymentsCount: r.vendor_payments_count });
    }
  }

  return {
    from:  fromDate.toISOString().slice(0, 10),
    to:    toDate.toISOString().slice(0, 10),
    weeks: Array.from(map.values()).sort((a, b) => (a.weekStart < b.weekStart ? -1 : 1)),
  };
};

module.exports = {
  getCommissionSettings,
  upsertCommissionSettings,
  computeCommission,
  ensureCommissionForBooking,
  markCommissionOnlinePaid,
  markCommissionCodConfirmed,
  recordVendorCommissionPayment,
  listVendorCommissions,
  getDailyCommissionSummary,
  getWeeklyCommissionReport,
};