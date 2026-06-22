'use strict';

const router = require('express').Router();
const { query } = require('../../config/database');
const ApiResponse = require('../../shared/utils/response.util');
const workshopRepo = require('../workshop/workshop.repository');
const { parsePagination } = require('../../shared/utils/pagination.util');
const { requireAdmin, logAudit } = require('./admin.common');

router.use(...requireAdmin);

router.get('/vendors/pending', async (req, res, next) => {
  try {
    const r = await query(
      `SELECT w.id, w.name, w.category, w.description, w.address, w.city, w.state, w.pincode, w.created_at, u.name as owner_name, u.mobile as owner_mobile
       FROM workshops w JOIN users u ON u.id = w.owner_id
       WHERE w.approval_status = 'pending' AND w.deleted_at IS NULL
       ORDER BY w.created_at ASC`
    );
    return ApiResponse.success(res, r.rows);
  } catch (err) { next(err); }
});

router.get('/vendors', async (req, res, next) => {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const result = await workshopRepo.listAll({ page, limit, status: req.query.status });
    return ApiResponse.paginated(res, result.rows, { total: result.total, page, limit });
  } catch (err) { next(err); }
});

router.put('/vendors/:id/approve', async (req, res, next) => {
  try {
    await workshopRepo.setApprovalStatus(req.params.id, 'approved', null, null);
    await logAudit(req, 'vendor_approved', 'workshop', req.params.id);
    return ApiResponse.success(res, null, 'Vendor approved');
  } catch (err) { next(err); }
});

router.put('/vendors/:id/reject', async (req, res, next) => {
  try {
    if (!req.body.reason) throw new Error('Rejection reason is required');
    await workshopRepo.setApprovalStatus(req.params.id, 'rejected', null, req.body.reason);
    await logAudit(req, 'vendor_rejected', 'workshop', req.params.id);
    return ApiResponse.success(res, null, 'Vendor rejected');
  } catch (err) { next(err); }
});

router.put('/vendors/:id/suspend', async (req, res, next) => {
  try {
    await workshopRepo.setApprovalStatus(req.params.id, 'suspended', null, req.body.reason || null);
    await logAudit(req, 'vendor_suspended', 'workshop', req.params.id);
    return ApiResponse.success(res, null, 'Vendor suspended');
  } catch (err) { next(err); }
});

module.exports = router;
