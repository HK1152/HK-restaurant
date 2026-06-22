'use strict';

const router = require('express').Router();
const { query } = require('../../config/database');
const ApiResponse = require('../../shared/utils/response.util');
const AppError = require('../../shared/errors/AppError');
const { requireAdmin } = require('./admin.common');

router.use(...requireAdmin);

router.get('/services', async (req, res, next) => {
  try {
    const r = await query(
      `SELECT id, name, slug, category, description, vehicle_types, base_price, is_active, created_by, created_at
       FROM services WHERE is_active = true ORDER BY category, name`
    );
    return ApiResponse.success(res, r.rows);
  } catch (err) { next(err); }
});

router.post('/services', async (req, res, next) => {
  try {
    const { name, category, description, vehicleTypes, basePrice } = req.body;
    if (!name || !category || !basePrice) {
      throw new AppError('name, category and basePrice are required', 400);
    }
    const slug = name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
    const r = await query(
      `INSERT INTO services (name, slug, category, description, vehicle_types, base_price)
       VALUES ($1, $2, $3, $4, $5::text[], $6)
       RETURNING id, name, slug, category, description, vehicle_types, base_price, is_active, created_by, created_at`,
      [name, slug, category, description || '', vehicleTypes || [], parseFloat(basePrice)]
    );
    return ApiResponse.created(res, r.rows[0]);
  } catch (err) { next(err); }
});

router.put('/services/:id', async (req, res, next) => {
  try {
    const { name, category, description, basePrice } = req.body;
    const r = await query(
      `UPDATE services
       SET name        = COALESCE($1, name),
           category    = COALESCE($2, category),
           description = COALESCE($3, description),
           base_price  = COALESCE($4, base_price),
           updated_at  = NOW()
       WHERE id = $5 RETURNING id, name, slug, category, description, vehicle_types, base_price, is_active, created_by, created_at`,
      [name || null, category || null, description || null, basePrice ? parseFloat(basePrice) : null, req.params.id]
    );
    if (!r.rows.length) throw new AppError('Service not found', 404);
    return ApiResponse.success(res, r.rows[0]);
  } catch (err) { next(err); }
});

module.exports = router;
