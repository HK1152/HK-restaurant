'use strict';

const router = require('express').Router();
const { query } = require('../../config/database');
const ApiResponse = require('../../shared/utils/response.util');
const { requireAdmin } = require('./admin.common');

router.use(...requireAdmin);

router.get('/analytics/overview', async (req, res, next) => {
  try {
    const r = await query(
      `SELECT COUNT(*)::int AS total_users, (SELECT COUNT(*) FROM workshops WHERE approval_status='approved')::int AS total_workshops, (SELECT COUNT(*) FROM bookings WHERE status='completed')::int AS total_completed_bookings`
    );
    return ApiResponse.success(res, r.rows[0]);
  } catch (err) { next(err); }
});

router.get('/analytics/revenue', async (req, res, next) => {
  try {
    const { from, to } = req.query;
    const params = [];
    let dateFilters = '';

    if (from) {
      params.push(from);
      dateFilters += ` AND b.created_at >= $${params.length}`;
    }
    if (to) {
      params.push(to);
      dateFilters += ` AND b.created_at <= $${params.length}`;
    }

    const r = await query(
      `SELECT
         COUNT(DISTINCT b.id)::int as total_bookings,
         COUNT(DISTINCT CASE WHEN b.status IN ('completed','delivered') THEN b.id END)::int as completed_bookings,
         COALESCE(SUM(CASE WHEN p.status = 'captured' THEN p.amount END), 0) as total_revenue,
         COALESCE(SUM(CASE WHEN p.status = 'captured' AND p.created_at >= NOW() - INTERVAL '30 days' THEN p.amount END), 0) as revenue_30d
       FROM bookings b
       LEFT JOIN payments p ON p.booking_id = b.id
       WHERE b.deleted_at IS NULL
       ${dateFilters}`,
      params
    );

    return ApiResponse.success(res, r.rows[0]);
  } catch (err) { next(err); }
});

module.exports = router;
