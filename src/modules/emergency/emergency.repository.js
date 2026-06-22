'use strict';

const { query } = require('../../config/database');

const findWithinRadius = async ({ lat, lng, radiusMeters }) => {
  const sql = `
    WITH reference_point AS (
      SELECT ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography AS geom
    )
    SELECT
      w.*,
      ST_Distance(w.location::geography, reference_point.geom) AS distance_meters
    FROM workshops w
    CROSS JOIN reference_point
    WHERE w.deleted_at IS NULL
      AND w.location IS NOT NULL
      AND w.supports_emergency = true
      AND w.is_active = true
      AND w.approval_status = 'approved'
      AND ST_DWithin(w.location::geography, reference_point.geom, $3)
    ORDER BY distance_meters ASC
  `;

  const r = await query(sql, [lng, lat, radiusMeters]);
  return r.rows;
};

const findAllSortedByDistance = async ({ lat, lng }) => {
  const sql = `
    WITH reference_point AS (
      SELECT ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography AS geom
    )
    SELECT
      w.*,
      ST_Distance(w.location::geography, reference_point.geom) AS distance_meters
    FROM workshops w
    CROSS JOIN reference_point
    WHERE w.deleted_at IS NULL
      AND w.location IS NOT NULL
      AND w.supports_emergency = true
      AND w.is_active = true
      AND w.approval_status = 'approved'
    ORDER BY distance_meters ASC
  `;

  const r = await query(sql, [lng, lat]);
  return r.rows;
};

module.exports = {
  findWithinRadius,
  findAllSortedByDistance,
};
