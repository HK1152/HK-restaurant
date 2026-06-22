'use strict';

const router = require('express').Router();
const { validate } = require('../../middleware/validate.middleware');
const ApiResponse = require('../../shared/utils/response.util');
const { parsePagination } = require('../../shared/utils/pagination.util');
const { query } = require('../../config/database');
const { requireVendor, getWorkshop, companyCostSchema, AppError } = require('./vendor.common');

router.use(...requireVendor);

router.post('/costs', validate(companyCostSchema), async (req, res, next) => {
  try {
    const companyId = req.user.id;
    const workshop = await getWorkshop(req.user.id);

    let staffId = req.body.staffId || null;

    if (staffId) {
      const staffCheck = await query(
        `SELECT id FROM staff WHERE id = $1 AND workshop_id = $2 AND is_active = true`,
        [staffId, workshop.id]
      );
      if (!staffCheck.rows.length) {
        throw new AppError('staffId is not valid for this company', 400);
      }
    }

    const result = await query(
      `INSERT INTO company_costs
       (company_id, staff_id, created_by_user_id, category, description, amount, currency)
       VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, 'INR'))
       RETURNING id, company_id, staff_id, created_by_user_id, category, description,
                 amount, currency, created_at, updated_at, deleted_at`,
      [
        companyId,
        staffId,
        req.user.id,
        req.body.category,
        req.body.description || null,
        req.body.amount,
        req.body.currency || null,
      ]
    );

    return ApiResponse.created(res, result.rows[0], 'Cost added');
  } catch (error) {
    next(error);
  }
});

router.get('/costs', async (req, res, next) => {
  try {
    const companyId = req.user.id;
    const { from, to } = req.query;
    const { page, limit, offset } = parsePagination(req.query);

    const params = [companyId];
    let whereClause = 'WHERE cc.company_id = $1 AND cc.deleted_at IS NULL';

    if (from) {
      params.push(from);
      whereClause += ` AND cc.created_at >= $${params.length}`;
    }

    if (to) {
      params.push(to);
      whereClause += ` AND cc.created_at <= $${params.length}`;
    }

    params.push(limit, offset);

    const rowsResult = await query(
      `SELECT
         cc.id, cc.company_id, cc.staff_id, cc.created_by_user_id, cc.category,
         cc.description, cc.amount, cc.currency, cc.created_at, cc.updated_at,
         s.name AS staff_name
       FROM company_costs cc
       LEFT JOIN staff s ON s.id = cc.staff_id
       ${whereClause}
       ORDER BY cc.created_at DESC
       LIMIT $${params.length - 1}
       OFFSET $${params.length}`,
      params
    );

    const countResult = await query(
      `SELECT COUNT(*)::int AS total
       FROM company_costs cc
       ${whereClause}`,
      params.slice(0, params.length - 2)
    );

    return ApiResponse.paginated(res, rowsResult.rows, {
      total: countResult.rows[0].total,
      page,
      limit,
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
