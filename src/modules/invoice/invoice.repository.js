'use strict';

const { query } = require('../../config/database');

const createInvoiceFromCapturedPayment = async (dbClient, paymentId) => {
  const exec = dbClient ? (sql, params) => dbClient.query(sql, params) : query;

  const paymentResult = await exec(
    `SELECT
        p.id AS payment_id,
        p.booking_id,
        p.user_id AS payment_user_id,
        p.amount,
        p.currency,
        p.payment_method,
        p.gateway_order_id,
        p.gateway_payment_id,
        p.platform_fee_rate,
        p.platform_fee_amount,
        p.vendor_net_amount,
        b.user_id AS booking_user_id,
        b.workshop_id,
        b.booking_no,
        b.service_total,
        b.pickup_charge,
        b.emergency_charge,
        b.discount_amount,
        b.tax_amount,
        b.total_amount,
        b.coupon_id
     FROM payments p
     JOIN bookings b ON b.id = p.booking_id
     WHERE p.id = $1
       AND p.status = 'captured'
       AND b.deleted_at IS NULL`,
    [paymentId]
  );

  const payment = paymentResult.rows[0];
  if (!payment) return null;

  const existing = await exec(
    `SELECT id FROM invoices WHERE booking_id = $1`,
    [payment.booking_id]
  );
  if (existing.rows.length) {
    return { invoiceAlreadyExists: true, invoiceId: existing.rows[0].id };
  }

  const invoiceNoSql =
    `'INV-' || to_char(NOW(), 'YYYYMMDD') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)`;

  const invoiceInsertSql = `
    INSERT INTO invoices (
      invoice_no,
      booking_id,
      payment_id,
      user_id,
      workshop_id,
      status,
      payment_method,
      payment_status,
      currency,
      service_total,
      pickup_charge,
      emergency_charge,
      discount_amount,
      tax_amount,
      subtotal_amount,
      total_amount,
      platform_fee_rate,
      platform_fee_amount,
      vendor_net_amount,
      paid_at,
      notes
    )
    VALUES (
      ${invoiceNoSql},
      $1, $2, $3, $4,
      'paid',
      $5,
      'captured',
      $6,
      $7, $8, $9,
      $10, $11,
      ($7::numeric + $8::numeric + $9::numeric - $10::numeric),
      $12,
      $13, $14, $15,
      NOW(),
      CONCAT('Payment captured. Gateway order: ', $16::text)
    )
    RETURNING *;
  `;

  let invoiceRow;
  try {
    const invoice = await exec(invoiceInsertSql, [
      payment.booking_id,
      payment.payment_id,
      payment.booking_user_id,
      payment.workshop_id,
      payment.payment_method || 'online',
      payment.currency || 'INR',
      payment.service_total || 0,
      payment.pickup_charge || 0,
      payment.emergency_charge || 0,
      payment.discount_amount || 0,
      payment.tax_amount || 0,
      payment.total_amount || 0,
      payment.platform_fee_rate || 0,
      payment.platform_fee_amount || 0,
      payment.vendor_net_amount || 0,
      payment.gateway_order_id || '',
    ]);

    invoiceRow = invoice.rows[0];
  } catch (err) {
    if (err && err.code === '23505') {
      const existingAfterInsert = await exec(
        `SELECT * FROM invoices WHERE booking_id = $1 LIMIT 1`,
        [payment.booking_id]
      );
      if (existingAfterInsert.rows.length) return existingAfterInsert.rows[0];
    }
    throw err;
  }

  await exec(
    `INSERT INTO invoice_items (
      invoice_id,
      service_id,
      workshop_service_id,
      description,
      unit_price,
      quantity,
      line_total
    )
    SELECT
      $1,
      bs.service_id,
      bs.workshop_service_id,
      COALESCE(bs.item_name, bs.service_name, 'Service')::varchar,
      bs.price,
      bs.quantity,
      (bs.price * bs.quantity)
    FROM booking_services bs
    WHERE bs.booking_id = $2;`,
    [invoiceRow.id, payment.booking_id]
  );

  return invoiceRow;
};

const listUserInvoices = async (userId, { from, to, page = 1, limit = 10 }) => {
  const offset = (page - 1) * limit;
  const params = [userId];

  let where = `WHERE i.user_id = $1`;
  if (from) {
    params.push(from);
    where += ` AND i.created_at >= $${params.length}`;
  }
  if (to) {
    params.push(to);
    where += ` AND i.created_at <= $${params.length}`;
  }

  const dataSql = `
    SELECT
      i.id,
      i.invoice_no,
      i.status,
      i.payment_method,
      i.currency,
      i.issued_at,
      i.paid_at,
      i.subtotal_amount,
      i.discount_amount,
      i.tax_amount,
      i.total_amount,
      i.platform_fee_rate,
      i.platform_fee_amount,
      i.vendor_net_amount,
      b.booking_no,
      w.id AS workshop_id,
      w.name AS workshop_name,
      p.gateway_order_id,
      p.gateway_payment_id,
      p.status AS payment_status,
      p.amount AS paid_amount
    FROM invoices i
    JOIN bookings b ON b.id = i.booking_id
    LEFT JOIN workshops w ON w.id = i.workshop_id
    LEFT JOIN payments p ON p.id = i.payment_id
    ${where}
    ORDER BY i.created_at DESC
    LIMIT $${params.length + 1}
    OFFSET $${params.length + 2}
  `;

  const countSql = `
    SELECT COUNT(*)::int AS total
    FROM invoices i
    ${where}
  `;

  const rowsResult = await query(dataSql, [...params, limit, offset]);
  const countResult = await query(countSql, params);

  return { rows: rowsResult.rows, total: countResult.rows[0].total };
};

const listVendorInvoices = async (workshopId, { from, to, page = 1, limit = 10 }) => {
  const offset = (page - 1) * limit;
  const params = [workshopId];

  let where = `WHERE i.workshop_id = $1`;
  if (from) {
    params.push(from);
    where += ` AND i.created_at >= $${params.length}`;
  }
  if (to) {
    params.push(to);
    where += ` AND i.created_at <= $${params.length}`;
  }

  const dataSql = `
    SELECT
      i.id,
      i.invoice_no,
      i.status,
      i.payment_method,
      i.currency,
      i.issued_at,
      i.paid_at,
      i.subtotal_amount,
      i.discount_amount,
      i.tax_amount,
      i.total_amount,
      i.platform_fee_rate,
      i.platform_fee_amount,
      i.vendor_net_amount,
      b.booking_no,
      u.id AS user_id,
      u.name AS user_name,
      u.mobile AS user_mobile,
      p.gateway_order_id,
      p.gateway_payment_id,
      p.status AS payment_status,
      p.amount AS paid_amount
    FROM invoices i
    JOIN bookings b ON b.id = i.booking_id
    JOIN users u ON u.id = i.user_id
    LEFT JOIN payments p ON p.id = i.payment_id
    ${where}
    ORDER BY i.created_at DESC
    LIMIT $${params.length + 1}
    OFFSET $${params.length + 2}
  `;

  const countSql = `
    SELECT COUNT(*)::int AS total
    FROM invoices i
    ${where}
  `;

  const rowsResult = await query(dataSql, [...params, limit, offset]);
  const countResult = await query(countSql, params);

  return { rows: rowsResult.rows, total: countResult.rows[0].total };
};

const getInvoiceDetails = async (invoiceId) => {
  const r = await query(
    `SELECT
      i.*,
      b.booking_no,
      b.issue_description,
      b.pickup_address,
      b.pickup_latitude,
      b.pickup_longitude,
      u.name AS user_name,
      u.mobile AS user_mobile,
      w.name AS workshop_name
     FROM invoices i
     JOIN bookings b ON b.id = i.booking_id
     JOIN users u ON u.id = i.user_id
     LEFT JOIN workshops w ON w.id = i.workshop_id
     WHERE i.id = $1 AND b.deleted_at IS NULL`,
    [invoiceId]
  );
  return r.rows[0] || null;
};

const listAdminInvoiceReportRows = async ({ from, to }) => {
  const params = [];
  let where = `WHERE i.created_at IS NOT NULL`;

  if (from) {
    params.push(from);
    where += ` AND i.created_at >= $${params.length}`;
  }
  if (to) {
    params.push(to);
    where += ` AND i.created_at <= $${params.length}`;
  }

  const sql = `
    SELECT
      i.invoice_no,
      i.status,
      i.payment_method,
      i.currency,
      i.issued_at,
      i.paid_at,
      b.booking_no,
      u.name AS user_name,
      u.mobile AS user_mobile,
      w.name AS workshop_name,
      i.subtotal_amount,
      i.discount_amount,
      i.tax_amount,
      i.total_amount,
      i.platform_fee_rate,
      i.platform_fee_amount,
      i.vendor_net_amount,
      p.gateway_order_id,
      p.gateway_payment_id,
      p.status AS payment_status,
      p.amount AS paid_amount
    FROM invoices i
    JOIN bookings b ON b.id = i.booking_id
    JOIN users u ON u.id = i.user_id
    LEFT JOIN workshops w ON w.id = i.workshop_id
    LEFT JOIN payments p ON p.id = i.payment_id
    ${where}
    ORDER BY i.created_at DESC
  `;

  const r = await query(sql, params);
  return r.rows;
};

const listVendorEarningsRows = async (workshopId, { from, to }) => {
  const params = [workshopId];
  let where = `WHERE i.workshop_id = $1`;

  if (from) {
    params.push(from);
    where += ` AND i.created_at >= $${params.length}`;
  }
  if (to) {
    params.push(to);
    where += ` AND i.created_at <= $${params.length}`;
  }

  const sql = `
    SELECT
      i.invoice_no,
      i.status,
      i.payment_method,
      i.currency,
      i.paid_at,
      b.booking_no,
      u.name AS user_name,
      u.mobile AS user_mobile,
      i.subtotal_amount,
      i.discount_amount,
      i.tax_amount,
      i.total_amount,
      i.platform_fee_rate,
      i.platform_fee_amount,
      i.vendor_net_amount,
      p.gateway_order_id,
      p.gateway_payment_id,
      p.status AS payment_status,
      p.amount AS paid_amount
    FROM invoices i
    JOIN bookings b ON b.id = i.booking_id
    JOIN users u ON u.id = i.user_id
    LEFT JOIN payments p ON p.id = i.payment_id
    ${where}
      AND p.status = 'captured'
    ORDER BY i.paid_at DESC
  `;

  const r = await query(sql, params);
  return r.rows;
};

module.exports = {
  createInvoiceFromCapturedPayment,
  listUserInvoices,
  listVendorInvoices,
  getInvoiceDetails,
  listAdminInvoiceReportRows,
  listVendorEarningsRows,
};
