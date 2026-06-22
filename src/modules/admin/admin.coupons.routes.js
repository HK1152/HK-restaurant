'use strict';

const router = require('express').Router();
const { query } = require('../../config/database');
const ApiResponse = require('../../shared/utils/response.util');
const { requireAdmin } = require('./admin.common');

router.use(...requireAdmin);

router.post('/coupons', async (req, res, next) => {
  try {
    const { code, discountType, discountValue, minOrder, maxDiscount, usageLimit, validFrom, validUntil } = req.body;
    const r = await query(
      `INSERT INTO coupons (code, discount_type, discount_value, min_order, max_discount, usage_limit, valid_from, valid_until)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING id, code, discount_type, discount_value, min_order, max_discount, usage_limit, valid_from, valid_until, is_active, created_at`,
      [code.toUpperCase(), discountType, discountValue, minOrder || 0, maxDiscount || null, usageLimit || null, validFrom || null, validUntil || null]
    );
    return ApiResponse.created(res, r.rows[0]);
  } catch (err) { next(err); }
});

module.exports = router;
