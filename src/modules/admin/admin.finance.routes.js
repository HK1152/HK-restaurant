'use strict';

/**
 * admin.finance.routes.js
 *
 * Admin finance operations:
 *
 *  Commission settings  — get/set platform commission %
 *  Commission reports   — daily + weekly summaries
 *  Booking finance      — per-booking commission + payment view
 *  Vendor commissions   — list all unpaid COD commissions, record vendor payment
 *  Settlements          — generate weekly batch, approve, mark-paid
 */

const router = require('express').Router();
const Joi = require('joi');
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/role.middleware');
const { validate } = require('../../middleware/validate.middleware');
const ApiResponse = require('../../shared/utils/response.util');
const AppError = require('../../shared/errors/AppError');
const { query, getClient } = require('../../config/database');
const { parsePagination } = require('../../shared/utils/pagination.util');
const commissionService = require('../commission/commission.service');
const commissionRepo = require('../commission/commission.repository');

const requireAdmin = [authenticate, authorize('admin', 'super_admin')];

router.use(...requireAdmin);

const toNum = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

// ─── commission settings ─────────────────────────────────────────────────────

router.get('/commission-settings', async (req, res, next) => {
  try {
    const settings = await commissionService.getCommissionSettings();
    return ApiResponse.success(res, settings);
  } catch (err) { next(err); }
});

router.put('/commission-settings',
  validate(Joi.object({
    commissionPercentage: Joi.number().min(0).max(100).optional(),
    platformFeeAmount: Joi.number().min(0).optional(),
    platformFeeType: Joi.string().valid('flat', 'percentage').optional(),
    platformGstPercent: Joi.number().min(0).max(100).optional(),
    vendorGstPercent: Joi.number().min(0).max(100).optional(),
  })),
  async (req, res, next) => {
    try {
      const row = await commissionService.upsertCommissionSettings(req.body);
      return ApiResponse.success(res, row, 'Commission settings updated');
    } catch (err) { next(err); }
  }
);

// ─── dynamic charges ─────────────────────────────────────────────────────────

router.get('/dynamic-charges', async (req, res, next) => {
  try {
    const result = await query(`SELECT * FROM admin_dynamic_charges ORDER BY created_at DESC`);
    return ApiResponse.success(res, result.rows);
  } catch (err) { next(err); }
});

router.post('/dynamic-charges',
  validate(Joi.object({
    name: Joi.string().max(100).required(),
    chargeType: Joi.string().valid('flat', 'percentage').required(),
    amount: Joi.number().positive().required(),
    isActive: Joi.boolean().optional().default(true)
  })),
  async (req, res, next) => {
    try {
      const { name, chargeType, amount, isActive } = req.body;
      const result = await query(
        `INSERT INTO admin_dynamic_charges (name, charge_type, amount, is_active) 
         VALUES ($1, $2, $3, $4) RETURNING *`,
        [name, chargeType, amount, isActive]
      );
      return ApiResponse.created(res, result.rows[0], 'Dynamic charge created');
    } catch (err) { next(err); }
  }
);

router.put('/dynamic-charges/:id',
  validate(Joi.object({
    name: Joi.string().max(100).optional(),
    chargeType: Joi.string().valid('flat', 'percentage').optional(),
    amount: Joi.number().positive().optional(),
    isActive: Joi.boolean().optional()
  })),
  async (req, res, next) => {
    try {
      const { id } = req.params;
      const { name, chargeType, amount, isActive } = req.body;
      
      const updates = [];
      const params = [];
      let idx = 1;

      if (name !== undefined) { updates.push(`name = $${idx++}`); params.push(name); }
      if (chargeType !== undefined) { updates.push(`charge_type = $${idx++}`); params.push(chargeType); }
      if (amount !== undefined) { updates.push(`amount = $${idx++}`); params.push(amount); }
      if (isActive !== undefined) { updates.push(`is_active = $${idx++}`); params.push(isActive); }

      if (updates.length === 0) return ApiResponse.success(res, null, 'No changes provided');

      updates.push(`updated_at = NOW()`);
      params.push(id);

      const result = await query(
        `UPDATE admin_dynamic_charges SET ${updates.join(', ')} WHERE id = $${idx} RETURNING *`,
        params
      );

      if (!result.rows.length) throw new AppError('Dynamic charge not found', 404);
      return ApiResponse.success(res, result.rows[0], 'Dynamic charge updated');
    } catch (err) { next(err); }
  }
);

// ─── commission reports ──────────────────────────────────────────────────────

router.get('/commission-report/daily',
  validate(Joi.object({ date: Joi.date().iso().optional() }), 'query'),
  async (req, res, next) => {
    try {
      const summary = await commissionService.getDailyCommissionSummary({ date: req.query.date || null });
      return ApiResponse.success(res, summary);
    } catch (err) { next(err); }
  }
);

router.get('/commission-report/weekly',
  validate(Joi.object({ from: Joi.date().iso().optional(), to: Joi.date().iso().optional() }), 'query'),
  async (req, res, next) => {
    try {
      const report = await commissionService.getWeeklyCommissionReport({ from: req.query.from || null, to: req.query.to || null });
      return ApiResponse.success(res, report);
    } catch (err) { next(err); }
  }
);

// ─── booking finance view ─────────────────────────────────────────────────────

/**
 * GET /api/v1/admin/finance/bookings
 *
 * All bookings with their commission + latest payment.
 * Optional filter by workshopId.
 */
router.get('/bookings',
  validate(Joi.object({
    workshopId: Joi.string().uuid().optional(),
    from:  Joi.date().iso().optional(),
    to:    Joi.date().iso().optional(),
    page:  Joi.number().integer().min(1).optional(),
    limit: Joi.number().integer().min(1).max(100).optional(),
  }), 'query'),
  async (req, res, next) => {
    try {
      const { page, limit } = parsePagination(req.query);
      const result = await commissionRepo.listAdminBookingFinance(null, {
        workshopId: req.query.workshopId || null,
        from:       req.query.from || null,
        to:         req.query.to || null,
        page,
        limit,
      });
      return ApiResponse.paginated(res, result.rows, { total: result.total, page, limit });
    } catch (err) { next(err); }
  }
);

// ─── vendor commission management ────────────────────────────────────────────

/**
 * GET /api/v1/admin/finance/vendors/balances
 *
 * Shows financial balances for all workshops (pending COD commission vs pending Settlements).
 */
router.get('/vendors/balances', async (req, res, next) => {
  try {
    const { page, limit } = parsePagination(req.query);
    const offset = (page - 1) * limit;

    const sql = `
      SELECT 
        w.id AS workshop_id,
        w.name AS workshop_name,
        u.mobile AS owner_mobile,
        COALESCE(
          (SELECT SUM(GREATEST(c.commission_amount - c.paid_amount, 0))
           FROM commissions c
           JOIN bookings b ON b.id = c.booking_id
           WHERE b.workshop_id = w.id
             AND c.commission_status = 'UNPAID'
             AND c.payment_type = 'COD'
             AND b.deleted_at IS NULL), 0
        )::float AS pending_commission,
        COALESCE(
          (SELECT SUM(s.net_amount)
           FROM settlement_batches s
           WHERE s.workshop_id = w.id
             AND s.status IN ('draft', 'pending_approval', 'approved')), 0
        )::float AS pending_settlement
      FROM workshops w
      JOIN users u ON u.id = w.owner_id
      WHERE w.deleted_at IS NULL AND w.approval_status = 'approved'
      ORDER BY w.name ASC
      LIMIT $1 OFFSET $2
    `;

    const countSql = `SELECT COUNT(*)::int AS total FROM workshops WHERE deleted_at IS NULL AND approval_status = 'approved'`;

    const [rows, count] = await Promise.all([
      query(sql, [limit, offset]),
      query(countSql)
    ]);

    return ApiResponse.paginated(res, rows.rows, { total: count.rows[0].total, page, limit });
  } catch (err) { next(err); }
});

/**
 * PUT /api/v1/admin/finance/vendors/:vendorId/commission
 *
 * Update a specific vendor's commission percentage override.
 */
router.put('/vendors/:vendorId/commission',
  validate(Joi.object({
    commissionPercentage: Joi.number().min(0).max(100).allow(null).required()
  }), 'body'),
  async (req, res, next) => {
    try {
      const { vendorId } = req.params;
      const { commissionPercentage } = req.body;
      
      const workshopRepo = require('../workshop/workshop.repository');
      const workshop = await workshopRepo.findById(vendorId);
      if (!workshop) {
        throw new require('../../shared/errors/AppError')('Workshop not found', 404);
      }
      
      const updated = await workshopRepo.setCommissionPercentage(vendorId, commissionPercentage);
      return ApiResponse.success(res, updated, 'Vendor commission percentage updated successfully');
    } catch (err) { next(err); }
  }
);

/**
 * GET /api/v1/admin/finance/vendors/:vendorId/commissions
 *
 * All commission records for a specific vendor.
 * Shows UNPAID COD commissions that admin needs to collect.
 */
router.get('/vendors/:vendorId/commissions',
  validate(Joi.object({
    status:      Joi.string().valid('PAID', 'UNPAID').optional(),
    paymentType: Joi.string().valid('ONLINE', 'COD').optional(),
    from:        Joi.date().iso().optional(),
    to:          Joi.date().iso().optional(),
    page:        Joi.number().integer().min(1).optional(),
    limit:       Joi.number().integer().min(1).max(100).optional(),
  }), 'query'),
  async (req, res, next) => {
    try {
      const { page, limit } = parsePagination(req.query);
      const result = await commissionService.listVendorCommissions(req.params.vendorId, {
        status:      req.query.status || null,
        paymentType: req.query.paymentType || null,
        from:        req.query.from || null,
        to:          req.query.to || null,
        page,
        limit,
      });
      return ApiResponse.paginated(res, result.rows, { total: result.total, page, limit });
    } catch (err) { next(err); }
  }
);

/**
 * POST /api/v1/admin/finance/vendors/:vendorId/commissions/record-payment
 *
 * Admin records that a COD vendor has paid their outstanding commission dues.
 * Allocates payment across oldest unpaid commissions first (FIFO).
 *
 * Body: { amountPaid, paidAt?, referenceNo?, notes? }
 */
router.post('/vendors/:vendorId/commissions/record-payment',
  validate(Joi.object({
    amountPaid:  Joi.number().positive().required(),
    paidAt:      Joi.date().iso().optional(),
    referenceNo: Joi.string().max(120).optional(),
    notes:       Joi.string().max(1000).optional(),
  })),
  async (req, res, next) => {
    try {
      const result = await commissionService.recordVendorCommissionPayment(req.params.vendorId, {
        amountPaid:  req.body.amountPaid,
        paidAt:      req.body.paidAt || null,
        referenceNo: req.body.referenceNo || null,
        notes:       req.body.notes || null,
      });
      return ApiResponse.success(res, result, 'Commission payment recorded');
    } catch (err) { next(err); }
  }
);

// ─── settlement overview ─────────────────────────────────────────────────────

router.get('/overview', async (req, res, next) => {
  try {
    const [paid, pending, totalCommission] = await Promise.all([
      query(`SELECT COALESCE(SUM(net_amount),0)::float AS amount, COUNT(*)::int AS count FROM settlement_batches WHERE status='paid'`),
      query(`SELECT COALESCE(SUM(net_amount),0)::float AS amount, COUNT(*)::int AS count FROM settlement_batches WHERE status IN ('draft','pending_approval','approved')`),
      query(`SELECT COALESCE(SUM(commission_amount),0)::float AS amount FROM commissions`),
    ]);

    return ApiResponse.success(res, {
      totalSettled:         toNum(paid.rows[0]?.amount),
      paidBatches:          toNum(paid.rows[0]?.count),
      pendingSettlement:    toNum(pending.rows[0]?.amount),
      pendingBatches:       toNum(pending.rows[0]?.count),
      totalCommissionEarned: toNum(totalCommission.rows[0]?.amount),
    });
  } catch (err) { next(err); }
});

// ─── settlements CRUD ─────────────────────────────────────────────────────────

/**
 * GET /api/v1/admin/finance/settlements
 * List all settlement batches with workshop info.
 */
router.get('/settlements',
  validate(Joi.object({
    status:     Joi.string().valid('draft','pending_approval','approved','paid').optional(),
    workshopId: Joi.string().uuid().optional(),
    from:       Joi.date().iso().optional(),
    to:         Joi.date().iso().optional(),
    page:       Joi.number().integer().min(1).optional(),
    limit:      Joi.number().integer().min(1).max(100).optional(),
  }), 'query'),
  async (req, res, next) => {
    try {
      const { page, limit } = parsePagination(req.query);
      const offset = (page - 1) * limit;
      const clauses = [];
      const params  = [];

      if (req.query.status)     { params.push(req.query.status);     clauses.push(`s.status = $${params.length}`); }
      if (req.query.workshopId) { params.push(req.query.workshopId); clauses.push(`s.workshop_id = $${params.length}`); }
      if (req.query.from)       { params.push(req.query.from);       clauses.push(`s.created_at >= $${params.length}`); }
      if (req.query.to)         { params.push(req.query.to);         clauses.push(`s.created_at <= $${params.length}`); }

      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

      const rows = await query(
        `SELECT s.*, w.name AS workshop_name, u.name AS owner_name, u.mobile AS owner_mobile
         FROM settlement_batches s
         JOIN workshops w ON w.id = s.workshop_id
         JOIN users u ON u.id = w.owner_id
         ${where}
         ORDER BY s.created_at DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      );

      const count = await query(
        `SELECT COUNT(*)::int AS total FROM settlement_batches s ${where}`,
        params
      );

      return ApiResponse.paginated(res, rows.rows, { total: count.rows[0].total, page, limit });
    } catch (err) { next(err); }
  }
);

/**
 * POST /api/v1/admin/finance/settlements/generate
 *
 * Generate a settlement draft for a workshop.
 *
 * Numbers:
 *   grossAmount     = online payments (vendor net) + COD confirmed by vendor
 *   commissionOwed  = unpaid COD commissions (vendor must pay admin)
 *   commissionPaid  = online commissions (already auto-deducted by Razorpay)
 *   netAmount       = grossAmount - commissionOwed  (what admin owes vendor for online)
 *                     OR negative = vendor owes admin (COD heavy workshop)
 *
 * settlement_type is stored in notes field:
 *   ONLINE_PAYOUT   — admin pays vendor net after commission
 *   COD_COMMISSION  — admin collects commission from vendor
 */
router.post('/settlements/generate',
  validate(Joi.object({
    workshopId:  Joi.string().uuid().required(),
    from:        Joi.date().iso().optional(),
    to:          Joi.date().iso().optional(),
    notes:       Joi.string().max(1000).optional(),
    payoutMethod: Joi.string().max(30).optional(),
  })),
  async (req, res, next) => {
    try {
      const { workshopId, from, to, notes, payoutMethod } = req.body;

      const settlementService = require('../../modules/commission/settlement.service');
      const result = await settlementService.generateSettlementBatch(workshopId, payoutMethod, from, to, notes);

      return ApiResponse.created(res, result, 'Settlement draft generated');
    } catch (err) { next(err); }
  }
);

/**
 * POST /api/v1/admin/finance/settlements/:id/approve
 */
router.post('/settlements/:id/approve',
  validate(Joi.object({ notes: Joi.string().max(1000).optional() })),
  async (req, res, next) => {
    try {
      const { id } = req.params;
      if (!id || !/^[0-9a-f-]{36}$/.test(id)) throw new AppError('Invalid settlement id', 422);

      const r = await query(
        `UPDATE settlement_batches
         SET status = 'approved', approved_by = $2, approved_at = NOW(),
             notes = COALESCE($3, notes), updated_at = NOW()
         WHERE id = $1 AND status IN ('draft','pending_approval')
         RETURNING *`,
        [id, req.user.id, req.body.notes || null]
      );
      if (!r.rows.length) throw new AppError('Settlement not found or not editable', 404);
      return ApiResponse.success(res, r.rows[0], 'Settlement approved');
    } catch (err) { next(err); }
  }
);

/**
 * POST /api/v1/admin/finance/settlements/:id/mark-paid
 *
 * Marks settlement as paid.
 * For ONLINE settlements: admin has transferred net amount to vendor.
 * For COD settlements:    vendor has paid commission to admin.
 */
router.post('/settlements/:id/mark-paid',
  validate(Joi.object({
    notes:          Joi.string().max(1000).optional(),
    payoutReference: Joi.string().max(120).optional(),
  })),
  async (req, res, next) => {
    try {
      const { id } = req.params;
      if (!id || !/^[0-9a-f-]{36}$/.test(id)) throw new AppError('Invalid settlement id', 422);

      const r = await query(
        `UPDATE settlement_batches
         SET status = 'paid', paid_by = $2, paid_at = NOW(),
             payout_reference = COALESCE($3, payout_reference),
             notes = COALESCE($4, notes), updated_at = NOW()
         WHERE id = $1 AND status = 'approved'
         RETURNING *`,
        [id, req.user.id, req.body.payoutReference || null, req.body.notes || null]
      );
      if (!r.rows.length) throw new AppError('Settlement not found or not approved', 404);
      return ApiResponse.success(res, r.rows[0], 'Settlement marked as paid');
    } catch (err) { next(err); }
  }
);

/**
 * GET /api/v1/admin/finance/settlements/:id
 */
router.get('/settlements/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const settlement = await query(
      `SELECT s.*, w.name AS workshop_name, u.name AS owner_name, u.mobile AS owner_mobile
       FROM settlement_batches s
       JOIN workshops w ON w.id = s.workshop_id
       JOIN users u ON u.id = w.owner_id
       WHERE s.id = $1`,
      [id]
    );
    if (!settlement.rows.length) throw new AppError('Settlement not found', 404);

    const items = await query(
      `SELECT * FROM settlement_items WHERE settlement_batch_id = $1 ORDER BY created_at ASC`,
      [id]
    );

    return ApiResponse.success(res, { ...settlement.rows[0], items: items.rows });
  } catch (err) { next(err); }
});

module.exports = router;