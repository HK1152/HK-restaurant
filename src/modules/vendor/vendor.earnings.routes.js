'use strict';

const router = require('express').Router();
const ApiResponse = require('../../shared/utils/response.util');
const { query } = require('../../config/database');
const { requireVendor, getWorkshop } = require('./vendor.common');

router.use(...requireVendor);

router.get('/earnings', async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const { from, to } = req.query;

    const params = [workshop.id];
    let dateFilters = '';

    if (from) {
      params.push(from);
      dateFilters += ` AND b.created_at >= $${params.length}`;
    }

    if (to) {
      params.push(to);
      dateFilters += ` AND b.created_at <= $${params.length}`;
    }

    const result = await query(
      `SELECT
         COUNT(DISTINCT b.id)::int as total_bookings,
         COUNT(DISTINCT CASE WHEN LOWER(b.status) = 'delivered' THEN b.id END)::int as completed_bookings,
         COALESCE(SUM(CASE WHEN p.payment_status = 'SUCCESS' THEN p.amount END), 0) as total_revenue,
         COALESCE(SUM(CASE WHEN p.payment_status = 'SUCCESS' AND p.created_at >= NOW() - INTERVAL '30 days'
           THEN p.amount END), 0) as revenue_30d
       FROM bookings b
       LEFT JOIN payments p ON p.booking_id = b.id
       WHERE b.workshop_id = $1 AND b.deleted_at IS NULL
       ${dateFilters}`,
      params
    );

    return ApiResponse.success(res, result.rows[0]);
  } catch (error) {
    if (error.statusCode === 404 && error.message.includes('Workshop not registered')) {
      return ApiResponse.success(res, {
        total_bookings: 0,
        completed_bookings: 0,
        total_revenue: 0,
        revenue_30d: 0,
      });
    }
    next(error);
  }
});

module.exports = router;
