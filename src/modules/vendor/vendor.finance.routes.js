/// vendor.finance.routes.js
'use strict';

/**
 * vendor.finance.routes.js
 *
 * Payment flow rules:
 *
 *  COD  → vendor collects cash directly from customer.
 *          vendor calls POST /payments/cod-confirm when cash is in hand.
 *          commission record stays UNPAID — vendor owes admin.
 *          admin collects commission separately (weekly settlement or manual).
 *                                           
 *  ONLINE → Razorpay split-payment: admin receives full amount via gateway,
 *            commission is deducted automatically, vendor net is transferred.
 *            commission record is marked PAID immediately on capture.
 *
 *  Settlement → admin generates a weekly batch per vendor.
 *               COD vendors: batch shows commission they owe admin.
 *               Online vendors: batch shows net admin must transfer to vendor.
 */

const router = require('express').Router();
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/role.middleware');
const { validate } = require('../../middleware/validate.middleware');
const Joi = require('joi');
const ApiResponse = require('../../shared/utils/response.util');
const AppError = require('../../shared/errors/AppError');
const workshopRepo = require('../workshop/workshop.repository');
const { query } = require('../../config/database');
const { parsePagination } = require('../../shared/utils/pagination.util');

const requireVendor = [authenticate, authorize('vendor')];

// ─── helpers ────────────────────────────────────────────────────────────────

const getWorkshop = async (userId) => {
  const workshop = await workshopRepo.findByOwnerId(userId);
  if (!workshop) throw new AppError('Workshop not registered', 404);
  return workshop;
};

const toNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const dateFilter = (clauses, params, col, from, to) => {
  if (from) { params.push(from); clauses.push(`${col} >= $${params.length}`); }
  if (to) { params.push(to); clauses.push(`${col} <= $${params.length}`); }
};

// Helper to calculate the next Friday
const getNextFriday = (date = new Date()) => {
  const resultDate = new Date(date.getTime());
  const day = resultDate.getDay();
  const distance = (5 - day + 7) % 7;
  const daysToAdd = distance === 0 ? 7 : distance;
  resultDate.setDate(resultDate.getDate() + daysToAdd);
  resultDate.setHours(0, 0, 0, 0);
  return resultDate;
};

// Helper to format date in local timezone YYYY-MM-DD
const formatDateLocal = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

// Helper to mask bank account numbers
const maskBankAccountNo = (accNo) => {
  if (!accNo) return '';
  const str = accNo.toString().trim();
  if (str.length <= 4) return str;
  return 'X'.repeat(str.length - 4) + str.slice(-4);
};

// ─── overview ───────────────────────────────────────────────────────────────

/**
 * GET /api/v1/vendor/finance/overview
 *
 * Returns a summary of the vendor's financial position:
 *   - onlineRevenue   : total captured online payments (vendor net after commission)
 *   - codRevenue      : total COD cash vendor has confirmed receiving
 *   - commissionPaid  : commission already settled to admin (online, auto-deducted)
 *   - commissionOwed  : commission still owed to admin (COD orders, unpaid)
 *   - pendingCod      : completed jobs where customer hasn't paid yet (no payment record)
 *   - paidSettlement  : total settlement batches marked paid by admin
 *   - totalEarnings   : net earnings (online net + COD net)
 *   - totalDebits     : total platform fees charged (sum of all commission_amount)
 *   - pendingSettlement: outstanding settlement batches (draft/approved/pending_approval)
 *   - bankDetails     : masked bank account, name, IFSC, frequency, and nextSettlementDate
 */
router.get('/overview', ...requireVendor, async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const { from, to } = req.query;

    // Online captured payments — vendor net (amount minus commission)
    const onlineClauses = [
      'b.workshop_id = $1',
      "p.payment_type = 'ONLINE'",
      "p.payment_status = 'SUCCESS'",
      'b.deleted_at IS NULL',
    ];
    const onlineParams = [workshop.id];
    dateFilter(onlineClauses, onlineParams, 'p.created_at', from, to);

    // COD captured payments — vendor net (cash collected)
    const codClauses = [
      'b.workshop_id = $1',
      "p.payment_type = 'COD'",
      "p.payment_status = 'SUCCESS'",
      'b.deleted_at IS NULL',
    ];
    const codParams = [workshop.id];
    dateFilter(codClauses, codParams, 'p.created_at', from, to);

    const [
      onlineResult,
      codResult,
      owedResult,
      pendingCodResult,
      settlementResult,
      debitsResult,
      pendingSettlementResult
    ] = await Promise.all([
      query(
        `SELECT
           COALESCE(SUM(p.vendor_net_amount), 0)::float AS net_amount,
           COALESCE(SUM(p.platform_fee_amount), 0)::float AS commission_amount,
           COUNT(*)::int AS count
         FROM payments p
         JOIN bookings b ON b.id = p.booking_id
         WHERE ${onlineClauses.join(' AND ')}`,
        onlineParams
      ),
      query(
        `SELECT
           COALESCE(SUM(p.vendor_net_amount), 0)::float AS net_amount,
           COUNT(*)::int AS count
         FROM payments p
         JOIN bookings b ON b.id = p.booking_id
         WHERE ${codClauses.join(' AND ')}`,
        codParams
      ),
      query(
        `SELECT
           COALESCE(SUM(GREATEST(c.commission_amount - c.paid_amount, 0)), 0)::float AS amount,
           COUNT(*)::int AS count
         FROM commissions c
         JOIN bookings b ON b.id = c.booking_id
         WHERE b.workshop_id = $1  
           AND b.deleted_at IS NULL
           AND c.commission_status = 'UNPAID'
           AND ($2::timestamptz IS NULL OR c.commission_created_at >= $2)
           AND ($3::timestamptz IS NULL OR c.commission_created_at <= $3)`,
        [workshop.id, from || null, to || null]
      ),
      query(
        `SELECT
           COALESCE(SUM(COALESCE(b.final_amount, b.total_amount)), 0)::float AS amount,
           COUNT(*)::int AS count
         FROM bookings b
         WHERE b.workshop_id = $1
           AND b.deleted_at IS NULL
           AND LOWER(b.status) IN ('work complate', 'payment pending', 'delivered')
           AND NOT EXISTS (
             SELECT 1 FROM payments p
             WHERE p.booking_id = b.id
               AND p.payment_status = 'SUCCESS'
           )
           AND ($2::timestamptz IS NULL OR b.created_at >= $2)
           AND ($3::timestamptz IS NULL OR b.created_at <= $3)`,
        [workshop.id, from || null, to || null]
      ),
      query(
        `SELECT COALESCE(SUM(net_amount), 0)::float AS amount
         FROM settlement_batches
         WHERE workshop_id = $1
           AND status = 'paid'
           AND ($2::timestamptz IS NULL OR paid_at >= $2)
           AND ($3::timestamptz IS NULL OR paid_at <= $3)`,
        [workshop.id, from || null, to || null]
      ),
      query(
        `SELECT COALESCE(SUM(commission_amount), 0)::float AS total_debits
         FROM commissions c
         JOIN bookings b ON b.id = c.booking_id
         WHERE c.vendor_id = $1
           AND b.deleted_at IS NULL
           AND ($2::timestamptz IS NULL OR c.commission_created_at >= $2)
           AND ($3::timestamptz IS NULL OR c.commission_created_at <= $3)`,
        [req.user.id, from || null, to || null]
      ),
      query(
        `SELECT COALESCE(SUM(net_amount), 0)::float AS amount
         FROM settlement_batches
         WHERE workshop_id = $1
           AND status IN ('draft', 'pending_approval', 'approved')
           AND ($2::timestamptz IS NULL OR created_at >= $2)
           AND ($3::timestamptz IS NULL OR created_at <= $3)`,
        [workshop.id, from || null, to || null]
      )
    ]);

    const onlineRevenue = toNum(onlineResult.rows[0]?.net_amount);
    const codRevenue = toNum(codResult.rows[0]?.net_amount);

    return ApiResponse.success(res, {
      onlineRevenue,
      onlineCount: toNum(onlineResult.rows[0]?.count),
      codRevenue,
      codCount: toNum(codResult.rows[0]?.count),
      commissionPaid: toNum(onlineResult.rows[0]?.commission_amount),   // auto-deducted on online
      commissionOwed: toNum(owedResult.rows[0]?.amount),                // COD commissions still due
      commissionOwedCount: toNum(owedResult.rows[0]?.count),
      pendingCod: toNum(pendingCodResult.rows[0]?.amount),          // jobs not yet paid by customer
      pendingCodCount: toNum(pendingCodResult.rows[0]?.count),
      paidSettlement: toNum(settlementResult.rows[0]?.amount),
      totalEarnings: toNum((onlineRevenue + codRevenue).toFixed(2)),
      totalDebits: toNum(debitsResult.rows[0]?.total_debits),
      pendingSettlement: toNum(pendingSettlementResult.rows[0]?.amount),
      bankName: workshop.bank_name || null,
      bankAccountNo: maskBankAccountNo(workshop.bank_account_no),
      bankIfscCode: workshop.bank_ifsc_code || null,
      bankAccountName: workshop.bank_account_name || null,
      settlementFrequency: 'Weekly (Friday)',
      nextSettlementDate: formatDateLocal(getNextFriday()),
      bankDetails: {
        bankName: workshop.bank_name || null,
        bankAccountNo: maskBankAccountNo(workshop.bank_account_no),
        bankIfscCode: workshop.bank_ifsc_code || null,
        bankAccountName: workshop.bank_account_name || null,
        settlementFrequency: 'Weekly (Friday)',
        nextSettlementDate: formatDateLocal(getNextFriday()),
      }
    });
  } catch (err) { next(err); }
});

// ─── transactions list ───────────────────────────────────────────────────────

const transactionsQuerySchema = Joi.object({
  from: Joi.date().iso().optional(),
  to: Joi.date().iso().optional(),
  type: Joi.string().valid('ONLINE', 'COD', 'SETTLEMENT', 'COMMISSION', 'CREDIT', 'DEBIT').optional(),
  page: Joi.number().integer().min(1).optional(),
  limit: Joi.number().integer().min(1).max(100).optional(),
});

/**
 * GET /api/v1/vendor/finance/transactions
 *
 * Unified list of all payment events for this vendor:
 *   - online payments (captured, failed, refunded)
 *   - COD confirmations
 *   - commission records
 *   - settlement batches
 *
 * Query params: from, to, type (ONLINE|COD|SETTLEMENT|COMMISSION|CREDIT|DEBIT), page, limit
 */
router.get('/transactions', ...requireVendor, validate(transactionsQuerySchema, 'query'), async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const { page, limit } = parsePagination(req.query);
    const offset = (page - 1) * limit;
    const { from, to, type } = req.query;

    // We UNION four sources into one ledger view:
    // 1. payments (online + cod)
    // 2. commissions
    // 3. settlement_batches
    const params = [workshop.id, workshop.id, workshop.id, from || null, to || null];

    let typeFilter = '';
    if (type) {
      if (type.toUpperCase() === 'CREDIT') {
        typeFilter = `WHERE type IN ('ONLINE', 'COD')`;
      } else if (type.toUpperCase() === 'DEBIT') {
        typeFilter = `WHERE type = 'COMMISSION'`;
      } else {
        params.push(type.toUpperCase());
        typeFilter = `WHERE type = $${params.length}`;
      }
    }

    const limitPlaceholder = `$${params.length + 1}`;
    const offsetPlaceholder = `$${params.length + 2}`;

    const unionSql = `
      WITH rows AS (

        -- online + COD payments
        SELECT
          p.created_at                              AS occurred_at,
          p.payment_type                            AS type,
          p.amount::float                           AS gross_amount,
          p.platform_fee_amount::float              AS commission_amount,
          p.vendor_net_amount::float                AS vendor_net,
          p.payment_status                          AS status,
          p.transaction_id                          AS reference_no,
          b.booking_no,
          b.id                                      AS booking_id,
          NULL::text                                AS settlement_id,
          p.id::text                                AS source_id,
          'payment'                                 AS source_type,
          u.name                                    AS customer_name,
          u.mobile                                  AS customer_mobile
        FROM payments p
        JOIN bookings b ON b.id = p.booking_id
        JOIN users u ON u.id = b.user_id
        WHERE b.workshop_id = $1
          AND b.deleted_at IS NULL
          AND ($4::timestamptz IS NULL OR p.created_at >= $4)
          AND ($5::timestamptz IS NULL OR p.created_at <= $5)

        UNION ALL

        -- settlement batches
        SELECT
          s.created_at                              AS occurred_at,
          'SETTLEMENT'                              AS type,
          s.gross_amount::float                     AS gross_amount,
          s.commission_amount::float                AS commission_amount,
          s.net_amount::float                       AS vendor_net,
          s.status                                  AS status,
          COALESCE(s.payout_reference, s.id::text)  AS reference_no,
          NULL                                      AS booking_no,
          NULL                                      AS booking_id,
          s.id::text                                AS settlement_id,
          s.id::text                                AS source_id,
          'settlement'                              AS source_type,
          NULL::text                                AS customer_name,
          NULL::text                                AS customer_mobile
        FROM settlement_batches s
        WHERE s.workshop_id = $2
          AND ($4::timestamptz IS NULL OR s.created_at >= $4)
          AND ($5::timestamptz IS NULL OR s.created_at <= $5)

        UNION ALL

        -- commission records (for COD — show what vendor owes)
        SELECT
          c.commission_created_at                   AS occurred_at,
          'COMMISSION'                              AS type,
          c.total_amount::float                     AS gross_amount,
          c.commission_amount::float                AS commission_amount,
          c.vendor_earning_amount::float            AS vendor_net,
          c.commission_status                       AS status,
          b.booking_no                              AS reference_no,
          b.booking_no,
          b.id                                      AS booking_id,
          NULL::text                                AS settlement_id,
          c.id::text                                AS source_id,
          'commission'                              AS source_type,
          u.name                                    AS customer_name,
          u.mobile                                  AS customer_mobile
        FROM commissions c
        JOIN bookings b ON b.id = c.booking_id
        JOIN users u ON u.id = b.user_id
        WHERE b.workshop_id = $3
          AND b.deleted_at IS NULL
          AND c.payment_type = 'COD'
          AND ($4::timestamptz IS NULL OR c.commission_created_at >= $4)
          AND ($5::timestamptz IS NULL OR c.commission_created_at <= $5)

      )
      SELECT * FROM rows
      ${typeFilter}
      ORDER BY occurred_at DESC
      LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}
    `;

    const countSql = `
      WITH rows AS (
        SELECT p.id, p.payment_type AS type
        FROM payments p JOIN bookings b ON b.id = p.booking_id
        WHERE b.workshop_id = $1 AND b.deleted_at IS NULL
          AND ($4::timestamptz IS NULL OR p.created_at >= $4)
          AND ($5::timestamptz IS NULL OR p.created_at <= $5)
        UNION ALL
        SELECT s.id, 'SETTLEMENT' AS type FROM settlement_batches s
        WHERE s.workshop_id = $2
          AND ($4::timestamptz IS NULL OR s.created_at >= $4)
          AND ($5::timestamptz IS NULL OR s.created_at <= $5)
        UNION ALL
        SELECT c.id, 'COMMISSION' AS type
        FROM commissions c JOIN bookings b ON b.id = c.booking_id
        WHERE b.workshop_id = $3 AND b.deleted_at IS NULL AND c.payment_type = 'COD'
          AND ($4::timestamptz IS NULL OR c.commission_created_at >= $4)
          AND ($5::timestamptz IS NULL OR c.commission_created_at <= $5)
      )
      SELECT COUNT(*)::int AS total FROM rows
      ${typeFilter}
    `;

    const [rows, count] = await Promise.all([
      query(unionSql, [...params, limit, offset]),
      query(countSql, params),
    ]);

    return ApiResponse.paginated(res, rows.rows, { total: count.rows[0].total, page, limit });
  } catch (err) { next(err); }
});

// ─── COD pending list ────────────────────────────────────────────────────────

const codPendingQuerySchema = Joi.object({
  from: Joi.date().iso().optional(),
  to: Joi.date().iso().optional(),
  page: Joi.number().integer().min(1).optional(),
  limit: Joi.number().integer().min(1).max(100).optional(),
});

/**
 * GET /api/v1/vendor/finance/cod/pending
 *
 * Completed jobs where customer hasn't paid yet —
 * vendor still needs to collect cash or initiate online payment.
 */
router.get('/cod/pending', ...requireVendor, validate(codPendingQuerySchema, 'query'), async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const { page, limit } = parsePagination(req.query);
    const offset = (page - 1) * limit;
    const { from, to } = req.query;

    const [rows, count] = await Promise.all([
      query(
        `SELECT
           b.id AS booking_id,
           b.booking_no,
           b.status AS booking_status,
           b.service_type,
           b.total_amount,
           b.final_amount,
           b.created_at,
           u.name AS customer_name,
           u.mobile AS customer_mobile
         FROM bookings b
         JOIN users u ON u.id = b.user_id 
         WHERE b.workshop_id = $1
           AND b.deleted_at IS NULL
           AND LOWER(b.status) IN ('work complate', 'payment pending', 'delivered')
           AND NOT EXISTS (
             SELECT 1 FROM payments p
             WHERE p.booking_id = b.id AND p.payment_status = 'SUCCESS'
           )
           AND ($2::timestamptz IS NULL OR b.created_at >= $2)
           AND ($3::timestamptz IS NULL OR b.created_at <= $3)
         ORDER BY b.created_at DESC
         LIMIT $4 OFFSET $5`,
        [workshop.id, from || null, to || null, limit, offset]
      ),
      query(
        `SELECT COUNT(*)::int AS total
         FROM bookings b
         WHERE b.workshop_id = $1
           AND b.deleted_at IS NULL
           AND LOWER(b.status) IN ('work complate', 'payment pending', 'delivered')
           AND NOT EXISTS (
             SELECT 1 FROM payments p
             WHERE p.booking_id = b.id AND p.payment_status = 'SUCCESS'
           )
           AND ($2::timestamptz IS NULL OR b.created_at >= $2)
           AND ($3::timestamptz IS NULL OR b.created_at <= $3)`,
        [workshop.id, from || null, to || null]
      )
    ]);

    return ApiResponse.paginated(res, rows.rows, { total: count.rows[0].total, page, limit });
  } catch (err) { next(err); }
});

// ─── commissions list ────────────────────────────────────────────────────────

/**
 * GET /api/v1/vendor/finance/commissions
 *
 * All commission records for this vendor.
 * Filter by status=PAID|UNPAID, paymentType=ONLINE|COD
 */
const commissionsQuerySchema = Joi.object({
  status: Joi.string().valid('PAID', 'UNPAID').optional(),
  paymentType: Joi.string().valid('ONLINE', 'COD').optional(),
  from: Joi.date().iso().optional(),
  to: Joi.date().iso().optional(),
  page: Joi.number().integer().min(1).optional(),
  limit: Joi.number().integer().min(1).max(100).optional(),
});

router.get('/commissions', ...requireVendor, validate(commissionsQuerySchema, 'query'), async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const { page, limit } = parsePagination(req.query);
    const offset = (page - 1) * limit;
    const { from, to, status, paymentType } = req.query;

    const clauses = ['c.vendor_id = $1', 'b.deleted_at IS NULL'];
    const params = [req.user.id];

    if (status) { params.push(status); clauses.push(`c.commission_status = $${params.length}`); }
    if (paymentType) { params.push(paymentType); clauses.push(`c.payment_type = $${params.length}`); }
    dateFilter(clauses, params, 'c.commission_created_at', from, to);

    const [rows, count] = await Promise.all([
      query(
        `SELECT
           c.id AS commission_id,
           c.booking_id,
           b.booking_no,
           b.status AS booking_status,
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
         WHERE ${clauses.join(' AND ')}
         ORDER BY c.commission_created_at DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      ),
      query(
        `SELECT COUNT(*)::int AS total
         FROM commissions c
         JOIN bookings b ON b.id = c.booking_id
         WHERE ${clauses.join(' AND ')}`,
        params
      )
    ]);

    return ApiResponse.paginated(res, rows.rows, { total: count.rows[0].total, page, limit });
  } catch (err) { next(err); }
});

// ─── settlements list ────────────────────────────────────────────────────────

/**
 * GET /api/v1/vendor/finance/settlements
 * GET /api/v1/vendor/finance/settlements/:id
 *
 * Vendor reads their settlement batches (admin creates these).
 */
const settlementsQuerySchema = Joi.object({
  status: Joi.string().valid('draft', 'pending_approval', 'approved', 'paid').optional(),
  from: Joi.date().iso().optional(),
  to: Joi.date().iso().optional(),
  page: Joi.number().integer().min(1).optional(),
  limit: Joi.number().integer().min(1).max(100).optional(),
});

router.get('/settlements', ...requireVendor, validate(settlementsQuerySchema, 'query'), async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const { page, limit } = parsePagination(req.query);
    const offset = (page - 1) * limit;
    const { from, to, status } = req.query;

    const clauses = ['s.workshop_id = $1'];
    const params = [workshop.id];

    if (status) { params.push(status); clauses.push(`s.status = $${params.length}`); }
    dateFilter(clauses, params, 's.created_at', from, to);

    const [rows, count] = await Promise.all([
      query(
        `SELECT
           s.id, s.period_from, s.period_to,
           s.gross_amount, s.commission_amount, s.net_amount,
           s.status, s.payout_method, s.payout_reference,
           s.approved_at, s.paid_at, s.notes, s.created_at
         FROM settlement_batches s
         WHERE ${clauses.join(' AND ')}
         ORDER BY s.created_at DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      ),
      query(
        `SELECT COUNT(*)::int AS total FROM settlement_batches s WHERE ${clauses.join(' AND ')}`,
        params
      )
    ]);

    return ApiResponse.paginated(res, rows.rows, { total: count.rows[0].total, page, limit });
  } catch (err) { next(err); }
});

router.get('/settlements/:id', ...requireVendor, async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const { id } = req.params;

    const [settlement, items] = await Promise.all([
      query(
        `SELECT * FROM settlement_batches WHERE id = $1 AND workshop_id = $2`,
        [id, workshop.id]
      ),
      query(
        `SELECT * FROM settlement_items WHERE settlement_batch_id = $1 ORDER BY created_at ASC`,
        [id]
      )
    ]);
    if (!settlement.rows.length) throw new AppError('Settlement not found', 404);

    return ApiResponse.success(res, { ...settlement.rows[0], items: items.rows });
  } catch (err) { next(err); }
});

module.exports = router;