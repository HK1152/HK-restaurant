'use strict';

const router = require('express').Router();
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/role.middleware');
const ApiResponse = require('../../shared/utils/response.util');
const AppError = require('../../shared/errors/AppError');
const workshopRepo = require('../workshop/workshop.repository');
const { query } = require('../../config/database');

const requireVendor = [authenticate, authorize('vendor')];

const getWorkshop = async (userId) => {
  const workshop = await workshopRepo.findByOwnerId(userId);
  if (!workshop) throw new AppError('Workshop not registered', 404);
  return workshop;
};

const toNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * GET /api/v1/vendor/analytics/overview
 *
 * Returns vendor analytics overview:
 * - Bookings count by status
 * - Unique and repeat customer count
 * - Revenue statistics (Total, Online, COD, Average order value)
 * - Last 6 months monthly revenue
 * - Top categories by bookings
 */
router.get('/overview', ...requireVendor, async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);

    // 1. Booking counts
    const bookingsResult = await query(
      `SELECT 
         COUNT(*)::int AS total,
         COUNT(CASE WHEN LOWER(status) IN ('delivered', 'work completed', 'work complate', 'completed') THEN 1 END)::int AS completed,
         COUNT(CASE WHEN LOWER(status) IN ('pending', 'new') THEN 1 END)::int AS pending,
         COUNT(CASE WHEN LOWER(status) IN ('cancelled', 'rejected') THEN 1 END)::int AS cancelled,
         COUNT(CASE WHEN LOWER(status) IN ('accepted', 'in progress', 'in progreess', 'payment pending') THEN 1 END)::int AS ongoing
       FROM bookings
       WHERE workshop_id = $1 AND deleted_at IS NULL`,
      [workshop.id]
    );
    const bookingStats = bookingsResult.rows[0] || { total: 0, completed: 0, pending: 0, cancelled: 0, ongoing: 0 };

    // 2. Customer counts
    const uniqueCustResult = await query(
      `SELECT COUNT(DISTINCT user_id)::int AS total_unique
       FROM bookings
       WHERE workshop_id = $1 AND deleted_at IS NULL`,
      [workshop.id]
    );
    const totalUniqueCustomers = toNum(uniqueCustResult.rows[0]?.total_unique);

    const repeatCustResult = await query(
      `WITH cust_counts AS (
         SELECT user_id, COUNT(*) AS cnt
         FROM bookings
         WHERE workshop_id = $1 AND deleted_at IS NULL
         GROUP BY user_id
       )
       SELECT COUNT(*)::int AS repeat_count
       FROM cust_counts
       WHERE cnt >= 2`,
      [workshop.id]
    );
    const repeatCustomers = toNum(repeatCustResult.rows[0]?.repeat_count);

    // 3. Financial stats
    const revenueResult = await query(
      `SELECT
         COALESCE(SUM(CASE WHEN p.payment_type = 'ONLINE' THEN p.vendor_net_amount ELSE 0 END), 0)::float AS online_revenue,
         COALESCE(SUM(CASE WHEN p.payment_type = 'COD' THEN p.vendor_net_amount ELSE 0 END), 0)::float AS cod_revenue,
         COALESCE(SUM(p.vendor_net_amount), 0)::float AS total_revenue
       FROM payments p
       JOIN bookings b ON b.id = p.booking_id      
       WHERE b.workshop_id = $1 
         AND p.payment_status = 'SUCCESS'
         AND b.deleted_at IS NULL`,
      [workshop.id]
    );
    const onlineRevenue = toNum(revenueResult.rows[0]?.online_revenue);
    const codRevenue = toNum(revenueResult.rows[0]?.cod_revenue);
    const totalRevenue = toNum(revenueResult.rows[0]?.total_revenue);

    const avgOrderValue = bookingStats.completed > 0 ? toNum((totalRevenue / bookingStats.completed).toFixed(2)) : 0;

    // 4. Monthly revenue (last 6 months)
    const monthlyResult = await query(
      `SELECT
         TO_CHAR(p.created_at, 'Mon') AS month_name,
         DATE_TRUNC('month', p.created_at) AS month_start,
         SUM(p.vendor_net_amount)::float AS revenue
       FROM payments p
       JOIN bookings b ON b.id = p.booking_id
       WHERE b.workshop_id = $1
         AND p.payment_status = 'SUCCESS'
         AND b.deleted_at IS NULL
         AND p.created_at >= DATE_TRUNC('month', NOW() - INTERVAL '5 months')
       GROUP BY month_name, month_start
       ORDER BY month_start ASC`,
      [workshop.id]
    );

    // Build 6 months array in JS
    const monthlyRevenue = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date();
      d.setMonth(d.getMonth() - i);
      const mName = d.toLocaleString('en-US', { month: 'short' });
      monthlyRevenue.push({ month: mName, revenue: 0 });
    }

    monthlyResult.rows.forEach(r => {
      const match = monthlyRevenue.find(m => m.month.toLowerCase() === r.month_name.trim().toLowerCase());
      if (match) match.revenue = toNum(r.revenue);
    });

    // 5. Top categories by bookings
    const categoriesResult = await query(
      `SELECT
         COALESCE(bs.category, s.category, 'General') AS category_name,
         COUNT(DISTINCT bs.booking_id)::int AS bookings_count,
         SUM(bs.price * COALESCE(bs.quantity, 1))::float AS total_sales
       FROM booking_services bs
       LEFT JOIN services s ON s.id = bs.service_id
       JOIN bookings b ON b.id = bs.booking_id
       WHERE b.workshop_id = $1 AND b.deleted_at IS NULL
       GROUP BY category_name
       ORDER BY bookings_count DESC
       LIMIT 5`,
      [workshop.id]
    );
    const topCategories = categoriesResult.rows.map(r => ({
      category: r.category_name,
      bookingsCount: r.bookings_count,
      totalSales: toNum(r.total_sales)
    }));

    return ApiResponse.success(res, {
      bookingStats,
      customerStats: {
        totalUnique: totalUniqueCustomers,
        repeat: repeatCustomers,
        repeatRate: totalUniqueCustomers > 0 ? toNum(((repeatCustomers / totalUniqueCustomers) * 100).toFixed(1)) : 0
      },
      financialStats: {
        totalRevenue,
        onlineRevenue,
        codRevenue,
        averageOrderValue: avgOrderValue
      },
      monthlyRevenue,
      topCategories
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
