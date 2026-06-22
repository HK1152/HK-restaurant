'use strict';

const router = require('express').Router();
const { query } = require('../../config/database');
const ApiResponse = require('../../shared/utils/response.util');
const { parsePagination } = require('../../shared/utils/pagination.util');
const { requireAdmin } = require('./admin.common');

router.use(...requireAdmin);

router.get('/costs', async (req, res, next) => {
  try {
    const { from, to, companyId } = req.query;
    const { page, limit, offset } = parsePagination(req.query);

    const params = [];
    let where = `WHERE cc.deleted_at IS NULL`;

    if (companyId) { params.push(companyId);  where += ` AND cc.company_id = $${params.length}`; }
    if (from)      { params.push(from);        where += ` AND cc.created_at >= $${params.length}`; }
    if (to)        { params.push(to);          where += ` AND cc.created_at <= $${params.length}`; }

    params.push(limit, offset);

    const rowsSql = `
      SELECT cc.id, cc.company_id, cc.staff_id, cc.created_by_user_id, cc.category,
             cc.description, cc.amount, cc.currency, cc.created_at, cc.updated_at, cc.deleted_at,
             s.name AS staff_name, c.name AS company_name, c.mobile AS company_mobile
      FROM company_costs cc
      LEFT JOIN staff s ON s.id = cc.staff_id
      LEFT JOIN users c ON c.id = cc.company_id
      ${where}
      ORDER BY cc.created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `;
    const countSql = `SELECT COUNT(*)::int AS total FROM company_costs cc ${where}`;

    const [rowsResult, countResult] = await Promise.all([
      query(rowsSql, params),
      query(countSql, params.slice(0, params.length - 2)),
    ]);

    return ApiResponse.paginated(res, rowsResult.rows, { total: countResult.rows[0].total, page, limit });
  } catch (err) { next(err); }
});

module.exports = router;
