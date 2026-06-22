'use strict';

const router = require('express').Router();
const { query } = require('../../config/database');
const ApiResponse = require('../../shared/utils/response.util');
const { parsePagination } = require('../../shared/utils/pagination.util');
const { requireAdmin } = require('./admin.common');

router.use(...requireAdmin);

router.get('/bookings', async (req, res, next) => {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const params = [];
    let where = `WHERE b.deleted_at IS NULL`;

    if (req.query.status) { params.push(req.query.status); where += ` AND b.status = $${params.length}`; }
    if (req.query.from)   { params.push(req.query.from);   where += ` AND b.created_at >= $${params.length}`; }
    if (req.query.to)     { params.push(req.query.to);     where += ` AND b.created_at <= $${params.length}`; }

    params.push(limit, offset);

    const rowsSql = `
      SELECT b.id, b.user_id, b.workshop_id, b.total_amount, b.status, b.created_at, b.updated_at,
             u.name AS user_name, w.name AS workshop_name
      FROM bookings b
      LEFT JOIN users u ON u.id = b.user_id
      LEFT JOIN workshops w ON w.id = b.workshop_id
      ${where}
      ORDER BY b.created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `;

    const countSql = `SELECT COUNT(*)::int AS total FROM bookings b ${where}`;

    const [rowsResult, countResult] = await Promise.all([
      query(rowsSql, params),
      query(countSql, params.slice(0, params.length - 2)),
    ]);

    return ApiResponse.paginated(res, rowsResult.rows, { total: countResult.rows[0].total, page, limit });
  } catch (err) { next(err); }
});

module.exports = router;
