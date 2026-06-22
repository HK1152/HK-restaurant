'use strict';

const { query } = require('../../config/database');

// ── User vehicles ─────────────────────────────────────────

const findAllByUser = async (userId) => {
  const r = await query(
    `SELECT
        v.id,
        v.user_id,
        v.registration_no,
        v.country,
        v.is_primary,
        v.raw_api_data,
        v.vehicle_type,
        v.brand,
        v.model,
        v.year,
        v.fuel_type,
        v.color,
        v.vin,
        v.engine_size,
        v.body_style,
        v.transmission,
        v.drive_type,
        v.trim,
        v.description,
        v.deleted_at,
        v.created_at,
        v.updated_at
     FROM vehicles v
     WHERE v.user_id = $1
       AND v.deleted_at IS NULL
     ORDER BY v.is_primary DESC, v.created_at DESC`,
    [userId]
  );
  return r.rows;
};

const findByIdAndUser = async (id, userId) => {
  const r = await query(
    `SELECT
        v.id,
        v.user_id,
        v.registration_no,
        v.country,
        v.is_primary,
        v.raw_api_data,
        v.vehicle_type,
        v.brand,
        v.model,
        v.year,
        v.fuel_type,
        v.color,
        v.vin,
        v.engine_size,
        v.body_style,
        v.transmission,
        v.drive_type,
        v.trim,
        v.description,
        v.deleted_at,
        v.created_at,
        v.updated_at
     FROM vehicles v
     WHERE v.id = $1
       AND v.user_id = $2
       AND v.deleted_at IS NULL`,
    [id, userId]
  );
  return r.rows[0] || null;
};

const findByPlateAndUser = async (registrationNo, userId) => {
  const r = await query(
    `SELECT id FROM vehicles
     WHERE UPPER(registration_no) = UPPER($1)
       AND user_id = $2
       AND deleted_at IS NULL`,
    [registrationNo, userId]
  );
  return r.rows[0] || null;
};

const create = async ({
  userId, registrationNo, country, isPrimary,
  vehicleType, brand, model, year, fuelType, color,
  vin, engineSize, bodyStyle, transmission, driveType, trim, description,
  rawApiData,
}) => {
  if (isPrimary) {
    await query(`UPDATE vehicles SET is_primary = false WHERE user_id = $1`, [userId]);
  }
  const r = await query(
    `INSERT INTO vehicles (
        user_id, registration_no, country, is_primary,
        vehicle_type, brand, model, year, fuel_type, color,
        vin, engine_size, body_style, transmission, drive_type, trim, description,
        raw_api_data
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     RETURNING *`,
    [
      userId, registrationNo, country, isPrimary || false,
      vehicleType, brand, model, year, fuelType, color,
      vin, engineSize, bodyStyle, transmission, driveType, trim, description,
      rawApiData ? JSON.stringify(rawApiData) : null,
    ]
  );
  return r.rows[0];
};

const setPrimary = async (id, userId, isPrimary) => {
  const targetVal = isPrimary === true || isPrimary === 'true';
  if (targetVal) {
    await query(`UPDATE vehicles SET is_primary = false WHERE user_id = $1`, [userId]);
  }
  const r = await query(
    `UPDATE vehicles SET is_primary = $3, updated_at = NOW()
     WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
     RETURNING *`,
    [id, userId, targetVal]
  );
  return r.rows[0] || null;
};

const softDelete = async (id, userId) => {
  const r = await query(
    `UPDATE vehicles SET deleted_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING id`,
    [id, userId]
  );
  return r.rows[0] || null;
};

module.exports = {
  findAllByUser,
  findByIdAndUser,
  findByPlateAndUser,
  create,
  setPrimary,
  softDelete,
};