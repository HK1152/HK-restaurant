//commission.repository.js
'use strict';

const { query } = require('../../config/database');

const exec = (dbClient, sql, params = []) => {
  if (dbClient) return dbClient.query(sql, params);
  return query(sql, params);
};

const toMoney2 = (value) => Number(Number(value || 0).toFixed(2));

const getCommissionSettings = async (dbClient) => {
  const r = await exec(
    dbClient,
    `SELECT commission_percentage, platform_fee_amount, platform_fee_type, platform_gst_percent, vendor_gst_percent
     FROM platform_commission_settings
     WHERE id = 1`,
    []
  );
  if (!r.rows.length) return null;
  return r.rows[0];
};

const setCommissionSettings = async (dbClient, settings) => {
  const { commissionPercentage, platformFeeAmount, platformFeeType, platformGstPercent, vendorGstPercent } = settings;
  const pct = commissionPercentage !== undefined ? toMoney2(commissionPercentage) : null;
  const feeAmt = platformFeeAmount !== undefined ? toMoney2(platformFeeAmount) : null;
  const pGst = platformGstPercent !== undefined ? toMoney2(platformGstPercent) : null;
  const vGst = vendorGstPercent !== undefined ? toMoney2(vendorGstPercent) : null;

  const updates = [];
  const params = [];
  let idx = 1;

  if (pct !== null) { updates.push(`commission_percentage = $${idx++}`); params.push(pct); }
  if (feeAmt !== null) { updates.push(`platform_fee_amount = $${idx++}`); params.push(feeAmt); }
  if (platformFeeType !== undefined) { updates.push(`platform_fee_type = $${idx++}`); params.push(platformFeeType); }
  if (pGst !== null) { updates.push(`platform_gst_percent = $${idx++}`); params.push(pGst); }
  if (vGst !== null) { updates.push(`vendor_gst_percent = $${idx++}`); params.push(vGst); }

  if (updates.length === 0) return null;
  updates.push(`updated_at = NOW()`);

  const r = await exec(
    dbClient,
    `UPDATE platform_commission_settings
     SET ${updates.join(', ')}
     WHERE id = 1
     RETURNING *`,
    params
  );

  if (!r.rows.length) {
    const cols = ['id'];
    const vals = [1];
    const placeholders = ['$1'];
    let insertIdx = 2;

    if (pct !== null) { cols.push('commission_percentage'); vals.push(pct); placeholders.push(`$${insertIdx++}`); }
    if (feeAmt !== null) { cols.push('platform_fee_amount'); vals.push(feeAmt); placeholders.push(`$${insertIdx++}`); }
    if (platformFeeType !== undefined) { cols.push('platform_fee_type'); vals.push(platformFeeType); placeholders.push(`$${insertIdx++}`); }
    if (pGst !== null) { cols.push('platform_gst_percent'); vals.push(pGst); placeholders.push(`$${insertIdx++}`); }
    if (vGst !== null) { cols.push('vendor_gst_percent'); vals.push(vGst); placeholders.push(`$${insertIdx++}`); }

    const ins = await exec(
      dbClient,
      `INSERT INTO platform_commission_settings (${cols.join(', ')})
       VALUES (${placeholders.join(', ')})
       RETURNING *`,
      vals
    );
    return ins.rows[0];
  }

  return r.rows[0];
};

const ensureCommissionForBooking = async (dbClient, {
  bookingId,
  vendorId,
  totalAmount,
  commissionAmount,
  vendorEarningAmount,
  platformFeeDeducted,
  dynamicChargesDeducted,
  platformGstDeducted,
  vendorCommissionDeducted,
}) => {
  return exec(
    dbClient,
    `INSERT INTO commissions (
       booking_id,
       vendor_id,
       total_amount,
       commission_amount,
       vendor_earning_amount,
       payment_type,
       commission_status,
       paid_amount,
       paid_at,
       platform_fee_deducted,
       dynamic_charges_deducted,
       platform_gst_deducted,
       vendor_commission_deducted
     ) VALUES ($1, $2, $3, $4, $5, NULL, 'UNPAID', 0, NULL, $6, $7, $8, $9)
     ON CONFLICT (booking_id)
     DO UPDATE SET
       vendor_id = EXCLUDED.vendor_id,
       total_amount = EXCLUDED.total_amount,
       commission_amount = EXCLUDED.commission_amount,
       vendor_earning_amount = EXCLUDED.vendor_earning_amount,
       payment_type = NULL,
       commission_status = 'UNPAID',
       paid_amount = 0,
       paid_at = NULL,
       platform_fee_deducted = EXCLUDED.platform_fee_deducted,
       dynamic_charges_deducted = EXCLUDED.dynamic_charges_deducted,
       platform_gst_deducted = EXCLUDED.platform_gst_deducted,
       vendor_commission_deducted = EXCLUDED.vendor_commission_deducted,
       updated_at = NOW()`,
    [bookingId, vendorId, totalAmount, commissionAmount, vendorEarningAmount, platformFeeDeducted, dynamicChargesDeducted, platformGstDeducted, vendorCommissionDeducted]
  );
};

const markCommissionOnlinePaid = async (dbClient, {
  bookingId,
  vendorId,
  commissionPaidAmount,
  paidAt = null,
}) => {
  const paidMoment = paidAt ? new Date(paidAt) : null;
  const r = await exec(
    dbClient,
    `UPDATE commissions
     SET payment_type = 'ONLINE',
         commission_status = 'PAID',
         paid_amount = $1,
         paid_at = COALESCE($2, NOW()),
         net_admin_owes_vendor = vendor_earning_amount,
         net_vendor_owes_admin = 0,
         updated_at = NOW()
     WHERE booking_id = $3
       AND vendor_id = $4
       AND commission_status <> 'PAID'
     RETURNING *`,
    [commissionPaidAmount, paidMoment, bookingId, vendorId]
  );

  return r.rows[0] || null;
};

const markCommissionCodConfirmed = async (dbClient, {
  bookingId,
  vendorId,
}) => {
  const r = await exec(
    dbClient,
    `UPDATE commissions
     SET payment_type = 'COD',
         commission_status = 'UNPAID',
         net_admin_owes_vendor = 0,
         net_vendor_owes_admin = commission_amount,
         updated_at = NOW()
     WHERE booking_id = $1
       AND vendor_id = $2
       AND commission_status <> 'PAID'
     RETURNING *`,
    [bookingId, vendorId]
  );

  return r.rows[0] || null;
};

const listVendorCommissions = async (dbClient, {
  vendorId,
  status,
  paymentType,
  from,
  to,
  page = 1,
  limit = 10,
}) => {
  const offset = (page - 1) * limit;
  const params = [vendorId];
  const where = [`c.vendor_id = $1`];

  let paramIndex = 2;
  if (status) {
    params.push(status);
    where.push(`c.commission_status = $${paramIndex}`);
    paramIndex++;
  }
  if (paymentType) {
    params.push(paymentType);
    where.push(`c.payment_type = $${paramIndex}`);
    paramIndex++;
  }
  if (from) {
    params.push(from);
    where.push(`c.commission_created_at >= $${paramIndex}`);
    paramIndex++;
  }
  if (to) {
    params.push(to);
    where.push(`c.commission_created_at <= $${paramIndex}`);
    paramIndex++;
  }

  const rowsSql = `
    SELECT
      c.id AS commission_id,
      c.booking_id,
      b.booking_no,
      b.status AS booking_status,
      b.completion_time,
      c.total_amount,
      c.commission_amount,
      c.vendor_earning_amount,
      c.payment_type,
      c.commission_status,
      c.paid_amount,
      c.paid_at,
      c.commission_created_at
    FROM commissions c
    JOIN bookings b ON b.id = c.booking_id
    WHERE ${where.join(' AND ')}
    ORDER BY c.commission_created_at DESC
    LIMIT $${paramIndex} OFFSET $${paramIndex + 1}
  `;

  const countSql = `
    SELECT COUNT(*)::int AS total
    FROM commissions c
    JOIN bookings b ON b.id = c.booking_id
    WHERE ${where.join(' AND ')}
  `;

  const rows = await exec(dbClient, rowsSql, [...params, limit, offset]);
  const count = await exec(dbClient, countSql, params);

  return { rows: rows.rows, total: count.rows[0].total };
};

const getUnpaidCommissionsForVendor = async (dbClient, vendorId) => {
  return exec(
    dbClient,
    `SELECT
       id AS commission_id,
       commission_amount,
       paid_amount
     FROM commissions
     WHERE vendor_id = $1
       AND commission_status = 'UNPAID'
       AND paid_amount < commission_amount
     ORDER BY commission_created_at ASC
     FOR UPDATE`,
    [vendorId]
  );
};

const insertVendorPayment = async (dbClient, {
  vendorId,
  amountPaid,
  paidAt,
  referenceNo,
  notes,
}) => {
  const r = await exec(
    dbClient,
    `INSERT INTO vendor_payments (
       vendor_id,
       amount_paid,
       paid_at,
       reference_no,
       notes
     ) VALUES ($1, $2, COALESCE($3, NOW()), $4, $5)
     RETURNING *`,
    [vendorId, amountPaid, paidAt || null, referenceNo || null, notes || null]
  );

  return r.rows[0];
};

const allocateToCommission = async (dbClient, {
  vendorPaymentId,
  commissionId,
  allocatedAmount,
}) => {
  await exec(
    dbClient,
    `INSERT INTO vendor_payment_commission_allocations (
       vendor_payment_id,
       commission_id,
       allocated_amount
     ) VALUES ($1, $2, $3)`,
    [vendorPaymentId, commissionId, allocatedAmount]
  );
};

const updateCommissionPaidProgress = async (dbClient, {
  commissionId,
  newPaidAmount,
  paidAt,
}) => {
  const r = await exec(
    dbClient,
    `UPDATE commissions
     SET paid_amount = $1,
         commission_status = CASE WHEN $1 >= commission_amount THEN 'PAID' ELSE 'UNPAID' END,
         paid_at = CASE WHEN $1 >= commission_amount THEN COALESCE($2, NOW()) ELSE paid_at END,
         updated_at = NOW()
     WHERE id = $3
     RETURNING *`,
    [newPaidAmount, paidAt || null, commissionId]
  );

  return r.rows[0] || null;
};

const updateVendorCommissionFlag = async (dbClient, {
  vendorId,
  blocked,
  reason,
}) => {
  await exec(
    dbClient,
    `UPDATE workshops
     SET commission_blocked = $1,
         commission_blocked_reason = $2,
         updated_at = NOW()
     WHERE owner_id = $3`,
    [blocked, reason || null, vendorId]
  );
};

const countUnpaidCommissions = async (dbClient, vendorId) => {
  const r = await exec(
    dbClient,
    `SELECT COUNT(*)::int AS count
     FROM commissions
     WHERE vendor_id = $1
       AND commission_status = 'UNPAID'
       AND paid_amount < commission_amount`,
    [vendorId]
  );
  return r.rows[0]?.count || 0;
};

/** Aggregates for vendor workshop dashboard (bookings + commissions + payments). */
const getVendorFinanceOverview = async (dbClient, { workshopId, vendorId, from, to }) => {
  const win = [workshopId, vendorId, from || null, to || null];

  const commissionsAgg = await exec(
    dbClient,
    `SELECT
       COUNT(*)::int AS jobs_with_commission,
       COALESCE(SUM(c.total_amount), 0)::float AS sum_total_amount,
       COALESCE(SUM(c.commission_amount), 0)::float AS sum_commission_amount,
       COALESCE(SUM(c.vendor_earning_amount), 0)::float AS sum_vendor_earning_amount,
       COALESCE(SUM(c.paid_amount), 0)::float AS sum_commission_paid_to_platform,
       COALESCE(SUM(GREATEST(c.commission_amount - c.paid_amount, 0)), 0)::float AS sum_commission_outstanding,
       COUNT(*) FILTER (WHERE c.commission_status = 'PAID')::int AS commission_paid_jobs,
       COUNT(*) FILTER (WHERE c.commission_status = 'UNPAID' AND c.paid_amount < c.commission_amount)::int AS commission_partial_or_unpaid_jobs,
       COUNT(*) FILTER (WHERE c.payment_type = 'ONLINE')::int AS jobs_payment_online,
       COUNT(*) FILTER (WHERE c.payment_type = 'COD')::int AS jobs_payment_cod
     FROM commissions c
     JOIN bookings b ON b.id = c.booking_id
     WHERE b.workshop_id = $1
       AND b.deleted_at IS NULL
       AND c.vendor_id = $2
       AND ($3::timestamptz IS NULL OR b.created_at >= $3)
       AND ($4::timestamptz IS NULL OR b.created_at <= $4)`,
    win
  );

  const paymentsAgg = await exec(
    dbClient,
    `SELECT
       COUNT(*) FILTER (
         WHERE p.payment_type = 'ONLINE' AND p.status = 'captured'
       )::int AS online_captured_count,
       COALESCE(SUM(p.amount) FILTER (
         WHERE p.payment_type = 'ONLINE' AND p.status = 'captured'
       ), 0)::float AS online_captured_amount,
       COALESCE(SUM(COALESCE(p.platform_fee_amount, 0)) FILTER (
         WHERE p.payment_type = 'ONLINE' AND p.status = 'captured'
       ), 0)::float AS online_platform_fee_sum,
       COUNT(*) FILTER (
         WHERE p.payment_type = 'COD' AND p.payment_status = 'SUCCESS'
       )::int AS cod_success_count,
       COALESCE(SUM(p.amount) FILTER (
         WHERE p.payment_type = 'COD' AND p.payment_status = 'SUCCESS'
       ), 0)::float AS cod_success_amount
     FROM payments p
     JOIN bookings b ON b.id = p.booking_id
     WHERE b.workshop_id = $1
       AND b.deleted_at IS NULL
       AND ($2::timestamptz IS NULL OR p.created_at >= $2)
       AND ($3::timestamptz IS NULL OR p.created_at <= $3)`,
    [workshopId, from || null, to || null]
  );

  const vendorPaymentsAgg = await exec(
    dbClient,
    `SELECT
       COUNT(*)::int AS vendor_payment_entries,
       COALESCE(SUM(vp.amount_paid), 0)::float AS sum_vendor_payments_to_platform
     FROM vendor_payments vp
     WHERE vp.vendor_id = $1
       AND ($2::timestamptz IS NULL OR vp.paid_at >= $2)
       AND ($3::timestamptz IS NULL OR vp.paid_at <= $3)`,
    [vendorId, from || null, to || null]
  );

  const bookingsCount = await exec(
    dbClient,
    `SELECT COUNT(*)::int AS cnt
     FROM bookings b
     WHERE b.workshop_id = $1
       AND b.deleted_at IS NULL
       AND ($2::timestamptz IS NULL OR b.created_at >= $2)
       AND ($3::timestamptz IS NULL OR b.created_at <= $3)`,
    [workshopId, from || null, to || null]
  );

  return {
    commissions: commissionsAgg.rows[0] || {},
    payments: paymentsAgg.rows[0] || {},
    vendorPayments: vendorPaymentsAgg.rows[0] || {},
    bookingsInPeriod: bookingsCount.rows[0]?.cnt || 0,
  };
};

/** Paginated booking rows with commission + latest payment for a workshop. */
const listVendorBookingFinance = async (dbClient, {
  workshopId,
  vendorId,
  from,
  to,
  page = 1,
  limit = 20,
}) => {
  const offset = (page - 1) * limit;
  const params = [workshopId, vendorId, from || null, to || null, limit, offset];

  const rowsSql = `
    SELECT
      b.id AS booking_id,
      b.booking_no,
      b.status AS booking_status,
      b.service_type,
      b.total_amount,
      b.final_amount,
      b.completion_time,
      b.created_at AS booking_created_at,
      c.id AS commission_id,
      c.total_amount AS commission_total_amount,
      c.commission_amount,
      c.vendor_earning_amount,
      c.payment_type AS commission_payment_type,
      c.commission_status,
      c.paid_amount AS commission_paid_amount,
      c.paid_at AS commission_paid_at,
      c.platform_fee_deducted,
      c.platform_gst_deducted,
      p.id AS payment_id,
      p.amount AS payment_amount,
      p.payment_type AS payment_record_type,
      p.payment_status,
      p.status AS gateway_status,
      p.transaction_id,
      p.created_at AS payment_created_at
    FROM bookings b
    LEFT JOIN commissions c
      ON c.booking_id = b.id AND c.vendor_id = $2
    LEFT JOIN LATERAL (
      SELECT *
      FROM payments
      WHERE booking_id = b.id
      ORDER BY created_at DESC
      LIMIT 1
    ) p ON true
    WHERE b.workshop_id = $1
      AND b.deleted_at IS NULL
      AND ($3::timestamptz IS NULL OR b.created_at >= $3)
      AND ($4::timestamptz IS NULL OR b.created_at <= $4)
    ORDER BY b.created_at DESC
    LIMIT $5 OFFSET $6
  `;

  const countSql = `
    SELECT COUNT(*)::int AS total
    FROM bookings b
    WHERE b.workshop_id = $1
      AND b.deleted_at IS NULL
      AND ($2::timestamptz IS NULL OR b.created_at >= $2)
      AND ($3::timestamptz IS NULL OR b.created_at <= $3)
  `;

  const rows = await exec(dbClient, rowsSql, params);
  const count = await exec(dbClient, countSql, [workshopId, from || null, to || null]);
  return { rows: rows.rows, total: count.rows[0]?.total || 0 };
};

/** Admin: all workshops or one workshop — booking + commission + latest payment. */
const listAdminBookingFinance = async (dbClient, {
  workshopId,
  from,
  to,
  page = 1,
  limit = 20,
}) => {
  const offset = (page - 1) * limit;
  const params = [workshopId || null, from || null, to || null, limit, offset];

  const rowsSql = `
    SELECT
      b.id AS booking_id,
      b.booking_no,
      b.workshop_id,
      w.name AS workshop_name,
      b.status AS booking_status,
      b.total_amount,
      b.final_amount,
      b.completion_time,
      b.created_at AS booking_created_at,
      u.name AS customer_name,
      u.mobile AS customer_mobile,
      c.id AS commission_id,
      c.vendor_id,
      c.commission_amount,
      c.vendor_earning_amount,
      c.payment_type AS commission_payment_type,
      c.commission_status,
      c.paid_amount AS commission_paid_amount,
      c.platform_fee_deducted,
      c.platform_gst_deducted,
      p.payment_type AS payment_record_type,
      p.payment_status,
      p.status AS gateway_status,
      p.amount AS payment_amount
    FROM bookings b
    JOIN workshops w ON w.id = b.workshop_id AND w.deleted_at IS NULL
    LEFT JOIN users u ON u.id = b.user_id
    LEFT JOIN commissions c ON c.booking_id = b.id
    LEFT JOIN LATERAL (
      SELECT *
      FROM payments
      WHERE booking_id = b.id
      ORDER BY created_at DESC
      LIMIT 1
    ) p ON true
    WHERE b.deleted_at IS NULL
      AND ($1::uuid IS NULL OR b.workshop_id = $1)
      AND ($2::timestamptz IS NULL OR b.created_at >= $2)
      AND ($3::timestamptz IS NULL OR b.created_at <= $3)
    ORDER BY b.created_at DESC
    LIMIT $4 OFFSET $5
  `;

  const countSql = `
    SELECT COUNT(*)::int AS total
    FROM bookings b
    WHERE b.deleted_at IS NULL
      AND ($1::uuid IS NULL OR b.workshop_id = $1)
      AND ($2::timestamptz IS NULL OR b.created_at >= $2)
      AND ($3::timestamptz IS NULL OR b.created_at <= $3)
  `;

  const rows = await exec(dbClient, rowsSql, params);
  const count = await exec(dbClient, countSql, [workshopId || null, from || null, to || null]);
  return { rows: rows.rows, total: count.rows[0]?.total || 0 };
};

module.exports = {
  getCommissionSettings,
  setCommissionSettings,
  ensureCommissionForBooking,
  markCommissionOnlinePaid,
  markCommissionCodConfirmed,
  listVendorCommissions,
  getUnpaidCommissionsForVendor,
  insertVendorPayment,
  allocateToCommission,
  updateCommissionPaidProgress,
  updateVendorCommissionFlag,
  countUnpaidCommissions,
  getVendorFinanceOverview,
  listVendorBookingFinance,
  listAdminBookingFinance,
};

