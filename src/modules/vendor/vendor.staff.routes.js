'use strict';

const router = require('express').Router();
const ApiResponse = require('../../shared/utils/response.util');
const { query } = require('../../config/database');
const { requireVendor, getWorkshop, AppError } = require('./vendor.common');

router.use(...requireVendor);

router.post('/staff', async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const result = await query(
      `INSERT INTO staff (workshop_id, name, mobile, role)
       VALUES ($1, $2, $3, $4)
      RETURNING id, workshop_id, name, mobile, role, is_active, created_at`,
      [workshop.id, req.body.name, req.body.mobile, req.body.role]
    );
    return ApiResponse.created(res, result.rows[0], 'Staff added');
  } catch (error) {
    next(error);
  }
});

router.get('/staff', async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const result = await query(
      `SELECT id, workshop_id, name, mobile, role, is_active, created_at, updated_at
       FROM staff
       WHERE workshop_id = $1 AND is_active = true`,
      [workshop.id]
    );
    return ApiResponse.success(res, result.rows);
  } catch (error) {
    if (error.statusCode === 404 && error.message.includes('Workshop not registered')) {
      return ApiResponse.success(res, []);
    }
    next(error);
  }
});

// update staff details
router.put('/staff/:id', async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const staffId = req.params.id;

    const existing = await query(
      `SELECT id FROM staff WHERE id = $1 AND workshop_id = $2 AND is_active = true`,
      [staffId, workshop.id]
    );
    if (!existing.rows.length) return next(new AppError('Staff not found', 404));

    const updates = [];
    const params = [];
    let idx = 1;

    const add = (col, val) => {
      if (val !== undefined) { updates.push(`${col} = $${idx++}`); params.push(val); }
    };

    add('name', req.body.name);
    add('mobile', req.body.mobile);
    add('role', req.body.role);
    if (req.body.is_active !== undefined) { updates.push(`is_active = $${idx++}`); params.push(!!req.body.is_active); }

    if (!updates.length) return ApiResponse.success(res, null, 'No changes');

    updates.push('updated_at = NOW()');
    params.push(staffId);

    const r = await query(
      `UPDATE staff SET ${updates.join(', ')} WHERE id = $${idx} AND workshop_id = $${idx + 1} RETURNING id, workshop_id, name, mobile, role, is_active, created_at, updated_at`,
      [...params, workshop.id]
    );

    if (!r.rows.length) return next(new AppError('Staff not found', 404));
    return ApiResponse.success(res, r.rows[0], 'Staff updated');
  } catch (error) { next(error); }
});

// DELETE deactivate staff
router.delete('/staff/:id', async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const staffId = req.params.id;

    const r = await query(
      `UPDATE staff SET is_active = false, updated_at = NOW() WHERE id = $1 AND workshop_id = $2 AND is_active = true RETURNING id`,
      [staffId, workshop.id]
    );
    if (!r.rows.length) return next(new AppError('Staff not found', 404));
    return ApiResponse.success(res, null, 'Staff removed');
  } catch (error) { next(error); }
});

router.post('/employees', async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const result = await query(
      `INSERT INTO staff (workshop_id, name, mobile, role)
       VALUES ($1, $2, $3, $4)
      RETURNING id, workshop_id, name, mobile, role, is_active, created_at`,
      [workshop.id, req.body.name, req.body.mobile, req.body.role]
    );
    return ApiResponse.created(res, result.rows[0], 'Employee added');
  } catch (error) {
    next(error);
  }
});

router.get('/employees', async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const result = await query(
      `SELECT id, workshop_id, name, mobile, role, is_active, created_at, updated_at
       FROM staff
       WHERE workshop_id = $1 AND is_active = true`,
      [workshop.id]
    );
    return ApiResponse.success(res, result.rows);
  } catch (error) {
    next(error);
  }
});

module.exports = router;
