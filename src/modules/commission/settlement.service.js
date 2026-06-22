'use strict';

const { getClient, query } = require('../../config/database');
const AppError = require('../../shared/errors/AppError');

const toNum = (val) => Number(Number(val || 0).toFixed(2));

/**
 * Generate a settlement draft for a workshop.
 * Used by Admin API and weekly Cron jobs.
 */
const generateSettlementBatch = async (workshopId, payoutMethod = 'bank_transfer', from = null, to = null, notes = null) => {
  const workshopRes = await query(
    `SELECT w.id, w.owner_id, u.name AS owner_name
     FROM workshops w JOIN users u ON u.id = w.owner_id
     WHERE w.id = $1 AND w.deleted_at IS NULL`,
    [workshopId]
  );
  if (!workshopRes.rows.length) throw new AppError('Workshop not found', 404);

  // Online payments — vendor net (commission already deducted by gateway)
  const onlineRes = await query(
    `SELECT COALESCE(SUM(p.vendor_net_amount), 0)::float AS vendor_net,
            COALESCE(SUM(p.platform_fee_amount), 0)::float AS commission_paid
     FROM payments p
     JOIN bookings b ON b.id = p.booking_id
     WHERE b.workshop_id = $1 AND b.deleted_at IS NULL
       AND p.payment_type = 'ONLINE' AND p.payment_status = 'SUCCESS'
       AND ($2::timestamptz IS NULL OR p.created_at >= $2)
       AND ($3::timestamptz IS NULL OR p.created_at <= $3)
       AND NOT EXISTS (
         SELECT 1 FROM settlement_items si 
         JOIN settlement_batches sb ON sb.id = si.settlement_batch_id
         WHERE si.source_id = p.id::text AND sb.status <> 'cancelled'
       )`,
    [workshopId, from, to]
  );

  // COD confirmed payments — vendor received cash
  const codRes = await query(
    `SELECT COALESCE(SUM(p.amount), 0)::float AS cod_amount
     FROM payments p
     JOIN bookings b ON b.id = p.booking_id
     WHERE b.workshop_id = $1 AND b.deleted_at IS NULL
       AND p.payment_type = 'COD' AND p.payment_status = 'SUCCESS'
       AND ($2::timestamptz IS NULL OR p.created_at >= $2)
       AND ($3::timestamptz IS NULL OR p.created_at <= $3)`,
    [workshopId, from, to]
  );

  // Unpaid COD commissions — vendor owes admin
  const codCommOwed = await query(
    `SELECT COALESCE(SUM(GREATEST(c.commission_amount - c.paid_amount, 0)), 0)::float AS owed
     FROM commissions c
     JOIN bookings b ON b.id = c.booking_id
     WHERE b.workshop_id = $1 AND b.deleted_at IS NULL
       AND c.payment_type = 'COD' AND c.commission_status = 'UNPAID'
       AND ($2::timestamptz IS NULL OR c.commission_created_at >= $2)
       AND ($3::timestamptz IS NULL OR c.commission_created_at <= $3)
       AND NOT EXISTS (
         SELECT 1 FROM settlement_items si 
         JOIN settlement_batches sb ON sb.id = si.settlement_batch_id
         WHERE si.source_id = c.booking_id::text AND sb.status <> 'cancelled'
       )`,
    [workshopId, from, to]
  );

  const vendorNet       = toNum(onlineRes.rows[0]?.vendor_net);
  const commissionPaid  = toNum(onlineRes.rows[0]?.commission_paid);
  const codAmount       = toNum(codRes.rows[0]?.cod_amount);
  const codCommission   = toNum(codCommOwed.rows[0]?.owed);

  // If there's literally no net movements, skip generating empty drafts for cron
  if (vendorNet === 0 && codCommission === 0 && payoutMethod === 'cron-system') {
    throw new AppError('No unsettled transactions found for this workshop.', 400);
  }

  const grossAmount = Number((vendorNet + codAmount).toFixed(2));
  const netAmount = Number((vendorNet - codCommission).toFixed(2));

  const dbClient = await getClient();
  try {
    await dbClient.query('BEGIN');

    const batch = await dbClient.query(
      `INSERT INTO settlement_batches (
         workshop_id, period_from, period_to,
         gross_amount, commission_amount, net_amount,
         status, payout_method, notes
       ) VALUES ($1,$2,$3,$4,$5,$6,'draft',$7,$8)
       RETURNING *`,
      [workshopId, from, to, grossAmount, commissionPaid + codCommission, netAmount, payoutMethod, notes]
    );

    const batchId = batch.rows[0].id;

    // Get un-settled payments to associate line items
    const pendingOnlinePayments = await dbClient.query(
      `SELECT p.id, p.vendor_net_amount, p.platform_fee_amount
       FROM payments p
       JOIN bookings b ON b.id = p.booking_id
       WHERE b.workshop_id = $1 AND b.deleted_at IS NULL
         AND p.payment_type = 'ONLINE' AND p.payment_status = 'SUCCESS'
         AND ($2::timestamptz IS NULL OR p.created_at >= $2)
         AND ($3::timestamptz IS NULL OR p.created_at <= $3)
         AND NOT EXISTS (
           SELECT 1 FROM settlement_items si 
           JOIN settlement_batches sb ON sb.id = si.settlement_batch_id
           WHERE si.source_id = p.id::text AND sb.status <> 'cancelled'
         )`,
      [workshopId, from, to]
    );

    for (const p of pendingOnlinePayments.rows) {
       await dbClient.query(
         `INSERT INTO settlement_items (settlement_batch_id, source_type, source_id, item_type, amount)
          VALUES ($1,'payment',$2,'online_net',$3)`,
         [batchId, p.id, p.vendor_net_amount]
       );
    }

    const pendingCodCommissions = await dbClient.query(
      `SELECT c.booking_id, GREATEST(c.commission_amount - c.paid_amount, 0)::float AS owed
       FROM commissions c
       JOIN bookings b ON b.id = c.booking_id
       WHERE b.workshop_id = $1 AND b.deleted_at IS NULL
         AND c.payment_type = 'COD' AND c.commission_status = 'UNPAID'
         AND ($2::timestamptz IS NULL OR c.commission_created_at >= $2)
         AND ($3::timestamptz IS NULL OR c.commission_created_at <= $3)
         AND NOT EXISTS (
           SELECT 1 FROM settlement_items si 
           JOIN settlement_batches sb ON sb.id = si.settlement_batch_id
           WHERE si.source_id = c.booking_id::text AND sb.status <> 'cancelled'
         )`,
      [workshopId, from, to]
    );

    for (const c of pendingCodCommissions.rows) {
       await dbClient.query(
         `INSERT INTO settlement_items (settlement_batch_id, source_type, source_id, item_type, amount)
          VALUES ($1,'commission',$2,'cod_commission_owed',$3)`,
         [batchId, c.booking_id, c.owed]
       );
    }

    await dbClient.query('COMMIT');
    return {
      ...batch.rows[0],
      breakdown: { vendorNet, commissionPaid, codAmount, codCommission, grossAmount, netAmount },
    };
  } catch (err) {
    await dbClient.query('ROLLBACK');
    throw err;
  } finally {
    dbClient.release();
  }
};

module.exports = {
  generateSettlementBatch
};
