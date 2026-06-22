'use strict';

const { query } = require('../../config/database');

const listLocations = async (userId) => {
  const r = await query(
    `SELECT id, label, address_line, city, state, pincode, phone, note, latitude, longitude, type, is_default, created_at, updated_at
     FROM user_locations WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId]
  );
  return r.rows;
};

const getLocationById = async (userId, locationId) => {
  const r = await query(
    `SELECT * FROM user_locations WHERE user_id = $1 AND id = $2`,
    [userId, locationId]
  );
  return r.rows[0] || null;
};

const createLocation = async (userId, data) => {
  const r = await query(
    `INSERT INTO user_locations (user_id, label, address_line, city, state, pincode, phone, note, latitude, longitude, type, is_default)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [
      userId,
      data.label,
      data.address_line,
      data.city,
      data.state,
      data.pincode,
      data.phone,
      data.note,
      data.latitude,
      data.longitude,
      data.type,
      data.is_default,
    ]
  );
  return r.rows[0];
};

const clearDefaultLocation = async (userId) => {
  await query(
    `UPDATE user_locations SET is_default = false WHERE user_id = $1`,
    [userId]
  );
};

const updateLocation = async (userId, locationId, data) => {
  const r = await query(
    `UPDATE user_locations SET
       label = COALESCE($1, label),
       address_line = COALESCE($2, address_line),
       city = COALESCE($3, city),
       state = COALESCE($4, state),
       pincode = COALESCE($5, pincode),
       phone = COALESCE($6, phone),
       note = COALESCE($7, note),
       latitude = COALESCE($8, latitude),
       longitude = COALESCE($9, longitude),
       type = COALESCE($10, type),
       is_default = COALESCE($11, is_default),
       updated_at = NOW()
     WHERE user_id = $12 AND id = $13
     RETURNING *`,
    [
      data.label,
      data.address_line,
      data.city,
      data.state,
      data.pincode,
      data.phone,
      data.note,
      data.latitude,
      data.longitude,
      data.type,
      data.is_default,
      userId,
      locationId,
    ]
  );
  return r.rows[0];
};

const deleteLocation = async (userId, locationId) => {
  await query(`DELETE FROM user_locations WHERE user_id = $1 AND id = $2`, [userId, locationId]);
};

module.exports = {
  listLocations,
  getLocationById,
  createLocation,
  updateLocation,
  deleteLocation,
  clearDefaultLocation,
};
