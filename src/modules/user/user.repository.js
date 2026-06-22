'use strict';

const { query } = require('../../config/database');
const { getClient } = require('../../config/database');

const findById = async (id) => {
  const r = await query(`SELECT * FROM users WHERE id = $1 AND deleted_at IS NULL`, [id]);
  return r.rows[0] || null;
};

const updateProfile = async (id, { name, gender, email, profilePhoto, latitude, longitude }) => {
  const r = await query(
    `UPDATE users SET name = COALESCE($1, name), email = COALESCE($2, email),
     gender = COALESCE($3, gender),
     profile_photo = COALESCE($4, profile_photo),
     latitude = COALESCE($5, latitude), longitude = COALESCE($6, longitude),
     updated_at = NOW()
     WHERE id = $7 RETURNING *`,
    [name, email, gender, profilePhoto, latitude, longitude, id]
  );
  return r.rows[0];
};

const softDelete = async (id) => {
  const r = await query(
    `UPDATE users
     SET is_active = false,
         deleted_at = NOW(),
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [id]
  );
  return r.rows[0] || null;
};

const hardDeleteExpiredAccounts = async (graceDays = 2) => {
  const client = await getClient();
  try {
    await client.query('BEGIN');

    const candidates = await client.query(
      `SELECT u.id
       FROM users u
       WHERE u.deleted_at IS NOT NULL
         AND u.deleted_at <= NOW() - ($1::text || ' days')::interval
         AND NOT EXISTS (
           SELECT 1
           FROM workshops w
           WHERE w.owner_id = u.id
             AND w.deleted_at IS NULL
         )`,
      [String(graceDays)]
    );

    const ids = candidates.rows.map((row) => row.id);
    if (!ids.length) {
      await client.query('COMMIT');
      return 0;
    }

    // Delete child data in a deterministic order before removing users.
    await client.query(`DELETE FROM ratings_reviews WHERE user_id = ANY($1::uuid[])`, [ids]);
    await client.query(`DELETE FROM app_reviews WHERE user_id = ANY($1::uuid[])`, [ids]);
    await client.query(`DELETE FROM payments WHERE user_id = ANY($1::uuid[])`, [ids]);
    await client.query(`DELETE FROM invoices WHERE user_id = ANY($1::uuid[])`, [ids]);
    await client.query(`DELETE FROM bookings WHERE user_id = ANY($1::uuid[])`, [ids]);

    const deleted = await client.query(
      `DELETE FROM users WHERE id = ANY($1::uuid[])`,
      [ids]
    );

    await client.query('COMMIT');
    return deleted.rowCount || 0;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

module.exports = { findById, updateProfile, softDelete, hardDeleteExpiredAccounts };
