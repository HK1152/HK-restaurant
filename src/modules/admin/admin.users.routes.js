'use strict';

const router = require('express').Router();
const { query } = require('../../config/database');
const ApiResponse = require('../../shared/utils/response.util');
const { parsePagination } = require('../../shared/utils/pagination.util');
const { requireAdmin, logAudit } = require('./admin.common');

router.use(...requireAdmin);

router.get('/users', async (req, res, next) => {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const search = req.query.search;
    const params = [];
    let where = `WHERE deleted_at IS NULL AND role != 'super_admin'`;

    if (search) {
      params.push(`%${search}%`);
      where += ` AND (mobile ILIKE $${params.length} OR name ILIKE $${params.length})`;
    }

    params.push(limit, offset);

    const r = await query(
      `SELECT id, name, mobile, email, role, is_active, is_verified, created_at
       FROM users ${where} ORDER BY created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    const cntParams = search ? [`%${search}%`] : [];
    const cnt = await query(`SELECT COUNT(*)::int AS total FROM users ${where.replace(` LIMIT $${params.length - 1} OFFSET $${params.length}`, '')}`,
      cntParams
    );

    return ApiResponse.paginated(res, r.rows, { total: cnt.rows[0]?.total || r.rows.length, page, limit });
  } catch (err) { next(err); }
});

router.put('/users/:id/deactivate', async (req, res, next) => {
  try {
    await query(`UPDATE users SET is_active = false WHERE id = $1`, [req.params.id]);
    await logAudit(req, 'user_deactivated', 'user', req.params.id);
    return ApiResponse.success(res, null, 'User deactivated');
  } catch (err) { next(err); }
});

module.exports = router;
