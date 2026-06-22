'use strict';

const { query } = require('../../config/database');

/**
 * Find nearby workshops using PostGIS ST_DWithin
 */
const findNearby = async ({ lat, lng, radiusKm = 10, vehicleType, serviceType }) => {
  const radiusMeters = radiusKm * 1000;
  let sql = `
  SELECT w.*,
    ST_Distance(
      w.location::geography,
      ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography
    ) AS distance_meters
  FROM workshops w
  WHERE w.approval_status = 'approved'
    AND w.is_active = true
    AND w.deleted_at IS NULL
    AND w.location IS NOT NULL
    AND ST_DWithin(
      w.location::geography,
      ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography,
      $3
    )
`;

const params = [lat, lng, radiusMeters];
let paramCount = 3;

if (vehicleType) {
  paramCount++;
  params.push(vehicleType);
  sql += ` AND $${paramCount} = ANY(w.vehicle_types)`;
}

if (serviceType === 'emergency') {
  sql += ` AND w.supports_emergency = true`;
} else if (serviceType === 'pickup') {
  sql += ` AND w.supports_pickup = true`;
}

// ✅ FIXED ORDER BY
sql += `
  ORDER BY 
    ST_Distance(
      w.location::geography,
      ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography
    ) ASC NULLS LAST
  LIMIT 50
`;
  const r = await query(sql, params);
  return r.rows;
};

/**
 * Find nearby workshops first, if none found within radius, 
 * fall back to all approved active workshops sorted by distance
 */
const findNearbyWithFallback = async ({ lat, lng, radiusKm = 10, vehicleType, serviceType }) => {
  try {
    const radiusMeters = radiusKm * 1000;

    let sql = `
      SELECT 
        w.*,
        ST_Distance(
          w.location::geography,
          ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography
        ) AS distance_meters,

        CASE 
          WHEN ST_DWithin(
            w.location::geography,
            ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography,
            $3
          ) THEN true
          ELSE false
        END AS is_nearby

      FROM workshops w
      WHERE w.deleted_at IS NULL
        AND w.location IS NOT NULL
    `;

    const params = [lat, lng, radiusMeters];
    let paramCount = 3;

    // Filters
    if (vehicleType) {
      paramCount++;
      params.push(vehicleType);
      sql += ` AND $${paramCount} = ANY(w.vehicle_types)`;
    }

    if (serviceType === 'emergency') {
      sql += ` AND w.supports_emergency = true`;
    } else if (serviceType === 'pickup') {
      sql += ` AND w.supports_pickup = true`;
    }

    // 🔥 MAIN SORT LOGIC
    sql += `
      ORDER BY 
        is_nearby DESC,   -- nearby first
        distance_meters ASC
      LIMIT 50
    `;

    const r = await query(sql, params);

    const nearby = r.rows.filter(w => w.is_nearby);
    const others = r.rows.filter(w => !w.is_nearby);

    return {
      workshops: r.rows,
      nearbyCount: nearby.length,
      otherCount: others.length,
      source: 'mixed',
      message: nearby.length > 0
        ? `Found ${nearby.length} nearby workshops + ${others.length} other workshops`
        : `No nearby workshops. Showing ${others.length} nearest workshops`
    };

  } catch (error) {
    console.error('❌ Error:', error);
    return {
      workshops: [],
      source: 'error',
      count: 0,
      message: 'Error fetching workshops'
    };
  }
};

const findByCity = async ({ city, vehicleType, serviceType }) => {
  let sql = `
    SELECT w.*,
      NULL::double precision AS distance_meters
    FROM workshops w
    WHERE w.approval_status = 'approved'
      AND w.is_active = true
      AND w.deleted_at IS NULL
      AND LOWER(TRIM(w.city)) = LOWER($1)
  `;

  const params = [city];
  let paramCount = 1;

  if (vehicleType) {
    paramCount++;
    params.push(vehicleType);
    sql += ` AND $${paramCount} = ANY(w.vehicle_types)`;
  }

  if (serviceType === 'emergency') {
    sql += ' AND w.supports_emergency = true';
  } else if (serviceType === 'pickup') {
    sql += ' AND w.supports_pickup = true';
  }

  sql += `
    ORDER BY
      COALESCE(w.rating_avg, 0) DESC,
      COALESCE(w.total_reviews, 0) DESC,
      w.name ASC
    LIMIT 50
  `;

  const r = await query(sql, params);
  return r.rows;
};

const findAll = async ({ vehicleType, serviceType }) => {
  let sql = `
    SELECT w.*,
      NULL::double precision AS distance_meters
    FROM workshops w
    WHERE w.approval_status = 'approved'
      AND w.is_active = true
      AND w.deleted_at IS NULL
  `;

  const params = [];
  let paramCount = 0;

  if (vehicleType) {
    paramCount++;
    params.push(vehicleType);
    sql += ` AND $${paramCount} = ANY(w.vehicle_types)`;
  }

  if (serviceType === 'emergency') {
    sql += ' AND w.supports_emergency = true';
  } else if (serviceType === 'pickup') {
    sql += ' AND w.supports_pickup = true';
  }

  sql += `
    ORDER BY
      COALESCE(w.rating_avg, 0) DESC,
      COALESCE(w.total_reviews, 0) DESC,
      w.name ASC
    LIMIT 50
  `;

  const r = await query(sql, params.length > 0 ? params : []);
  return r.rows;
};

const findById = async (id) => {
  const r = await query(
    `SELECT w.*, u.name as owner_name, u.mobile as owner_mobile
     FROM workshops w
     JOIN users u ON u.id = w.owner_id
     WHERE w.id = $1 AND w.deleted_at IS NULL`,
    [id]
  );
  return r.rows[0] || null;
};

const findByOwnerId = async (ownerId) => {
  const r = await query(
    `SELECT w.*, u.name as owner_name, u.mobile as owner_mobile, u.email as owner_email
     FROM workshops w
     JOIN users u ON u.id = w.owner_id
     WHERE w.owner_id = $1 AND w.deleted_at IS NULL`,
    [ownerId]
  );
  return r.rows[0] || null;
};   
const create = async (data) => {
  const r = await query(
    `INSERT INTO workshops
     (owner_id, name, category, description, address, city, state, pincode,
      latitude, longitude, location, vehicle_types, supports_pickup,
      supports_emergency, supports_tow, workshop_type,
      working_hours_start_time, working_hours_close_time, leave_day)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,
        $9::numeric,$10::numeric,
        ST_SetSRID(ST_MakePoint($10::double precision, $9::double precision), 4326)::geography,
        $11::text[],$12::boolean,$13::boolean,$14::boolean,$15::text,
        $16::time, $17::time, $18::text)
     RETURNING *`,
    [
      data.ownerId, data.name, data.category, data.description,
      data.address, data.city, data.state, data.pincode,
      data.latitude, data.longitude,
      data.vehicleTypes || [],
      data.supportsPickup || false,
      data.supportsEmergency || false,
      data.supportsTow || false,
      data.workshopType || 'local',
      data.workingHoursStartTime || '09:00',
      data.workingHoursCloseTime || '20:00',
      data.leaveDay || 'sunday'
    ]
  );
  return r.rows[0];
};

const update = async (id, data) => {
  const fields = [];
  const values = [];
  let i = 1;

  const addField = (col, val) => {
    if (val !== undefined) {
      fields.push(`${col} = $${i++}`);
      values.push(val);
    }
  };

  addField('name', data.name);
  addField('description', data.description);
  addField('address', data.address);
  addField('city', data.city);
  addField('pincode', data.pincode);
  addField('supports_pickup', data.supportsPickup);
  addField('supports_emergency', data.supportsEmergency);
  addField('supports_tow', data.supportsTow);
  addField('workshop_photo', data.workshopPhoto);
  addField('owner_photo', data.ownerPhoto);
  addField('working_hours_start_time', data.workingHoursStartTime || data.working_hours_start_time);
  addField('working_hours_close_time', data.workingHoursCloseTime || data.working_hours_close_time);
  addField('leave_day', data.leaveDay || data.leave_day);

  if (!fields.length) return null;

  // Crucial: Add ID at the end and match index
  values.push(id);
  const sql = `UPDATE workshops SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${i} RETURNING *`;

  const r = await query(sql, values);
  return r.rows[0];
};

const markAadhaarVerified = async (workshopId, { last4, hash }) => {
  await query(
    `UPDATE workshops SET aadhaar_last4 = $1, aadhaar_hash = $2, aadhaar_verified = true, updated_at = NOW()
     WHERE id = $3`,
    [last4, hash, workshopId]
  );
};

const saveAadhaarPhotos = async (workshopId, frontUrl, backUrl) => {
  await query(
    `UPDATE workshops 
     SET aadhaar_front = $1, aadhaar_back = $2, aadhaar_verified = true, updated_at = NOW()
     WHERE id = $3`,
    [frontUrl, backUrl, workshopId]
  );
};

const setApprovalStatus = async (workshopId, status, adminId, reason) => {
  await query(
    `UPDATE workshops SET approval_status = $1, approved_by = $2, rejection_reason = $3,
     approved_at = CASE WHEN $1 = 'approved' THEN NOW() ELSE NULL END,
     is_active = CASE WHEN $1 = 'approved' THEN true ELSE false END,
     updated_at = NOW()
     WHERE id = $4`,
    [status, adminId, reason, workshopId]
  );
};

const getServices = async (workshopId) => {
  const r = await query(
    `SELECT ws.*, s.name, s.category, s.description, s.vehicle_types
     FROM workshop_services ws
     JOIN services s ON s.id = ws.service_id
     WHERE ws.workshop_id = $1 AND ws.is_available = true`,
    [workshopId]
  );
  return r.rows;
};

/**
 * Nearby service highlights: popular + discounted services, grouped by workshop at route layer
 */
const getNearbyServiceHighlights = async ({
  lat,
  lng,
  radiusKm = 10,
  limit = 40,
  vehicleType,
  serviceCategory,
  minDiscount = 20,
}) => {
  const radiusMeters = radiusKm * 1000;

  let sql = `
    SELECT
      w.id AS workshop_id,
      w.name AS workshop_name,
      w.address AS workshop_address,
      w.city AS workshop_city,
      w.state AS workshop_state,
      w.rating_avg AS workshop_rating_avg,
      w.total_reviews AS workshop_total_reviews,
      w.latitude AS workshop_latitude,
      w.longitude AS workshop_longitude,
      ST_Distance(
        w.location::geography,
        ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography
      ) AS distance_meters,
      ws.id AS workshop_service_id,
      ws.service_id,
      COALESCE(ws.selling_price, ws.price) AS price,
      ws.duration_mins,
      s.name AS service_name,
      s.category AS service_category,
      ws.base_price,
      COALESCE(pop.booking_count, 0) AS booking_count,
      CASE
        WHEN ws.base_price IS NOT NULL AND ws.base_price > 0
          AND COALESCE(ws.selling_price, ws.price) IS NOT NULL
          AND COALESCE(ws.selling_price, ws.price) < ws.base_price
        THEN ROUND(((ws.base_price - COALESCE(ws.selling_price, ws.price)) / ws.base_price) * 100, 2)
        ELSE COALESCE(ws.discount_percent, 0)
      END AS discount_percent
    FROM workshops w
    JOIN workshop_services ws ON ws.workshop_id = w.id AND ws.is_available = true
    JOIN services s ON s.id = ws.service_id AND s.is_active = true
    LEFT JOIN (
      SELECT bs.workshop_service_id, COUNT(*)::int AS booking_count
      FROM booking_services bs
      JOIN bookings b ON b.id = bs.booking_id
      WHERE b.deleted_at IS NULL
        AND b.status IN ('service_completed', 'ready_for_delivery', 'delivered')
      GROUP BY bs.workshop_service_id
    ) pop ON pop.workshop_service_id = ws.id
    WHERE w.approval_status = 'approved'
      AND w.is_active = true
      AND w.deleted_at IS NULL
      AND w.location IS NOT NULL
      AND ST_DWithin(
        w.location::geography,
        ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography,
        $3
      )
  `;

  const params = [lat, lng, radiusMeters];
  let paramCount = 3;

  if (vehicleType) {
    paramCount++;
    params.push(vehicleType);
    sql += ` AND $${paramCount} = ANY(s.vehicle_types)`;
  }

  if (serviceCategory) {
    paramCount++;
    params.push(serviceCategory);
    sql += ` AND s.category = $${paramCount}`;
  }

  paramCount++;
  params.push(minDiscount);

  sql += `
    ORDER BY
      CASE
        WHEN ws.base_price IS NOT NULL
          AND ws.base_price > 0
          AND ((ws.base_price - COALESCE(ws.selling_price, ws.price)) / ws.base_price) * 100 >= $${paramCount}
        THEN 1 ELSE 0
      END DESC,
      COALESCE(pop.booking_count, 0) DESC,
      discount_percent DESC,
      distance_meters ASC
  `;

  paramCount++;
  params.push(limit);
  sql += ` LIMIT $${paramCount}`;

  const r = await query(sql, params);
  return r.rows;
};

const addService = async ({ workshopId, serviceId, price, durationMins }) => {
  const r = await query(
    `INSERT INTO workshop_services (
       workshop_id,
       service_id,
       base_price,
       selling_price,
       discount_price,
       discount_percent,
       price,
       duration_mins
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (workshop_id, service_id)
     DO UPDATE SET
       base_price = COALESCE($3, workshop_services.base_price),
       selling_price = COALESCE($4, workshop_services.selling_price),
       discount_price = COALESCE($5, workshop_services.discount_price),
       discount_percent = COALESCE($6, workshop_services.discount_percent),
       price = $7,
       duration_mins = $8,
       is_available = true
     RETURNING *`,
    [
      workshopId,
      serviceId,
      price.basePrice,
      price.sellingPrice,
      price.discountPrice,
      price.discountPercent,
      price.effectivePrice,
      durationMins,
    ]
  );
  return r.rows[0];
};

const updateService = async (workshopServiceId, workshopId, {
  price,
  basePrice,
  sellingPrice,
  discountPrice,
  discountPercent,
  durationMins,
  isAvailable,
}) => {
  const resolvedSellingPrice = sellingPrice ?? price ?? discountPrice;
  const resolvedEffectivePrice = resolvedSellingPrice ?? price ?? null;

  const r = await query(
    `UPDATE workshop_services SET
       base_price = COALESCE($1, base_price),
       selling_price = COALESCE($2, selling_price),
       discount_price = COALESCE($3, discount_price),
       discount_percent = COALESCE($4, discount_percent),
       price = COALESCE($5, price),
       duration_mins = COALESCE($6, duration_mins),
       is_available = COALESCE($7, is_available)
     WHERE id = $8 AND workshop_id = $9 RETURNING *`,
    [
      basePrice,
      resolvedSellingPrice,
      discountPrice,
      discountPercent,
      resolvedEffectivePrice,
      durationMins,
      isAvailable,
      workshopServiceId,
      workshopId,
    ]
  );
  return r.rows[0];
};

const listAll = async ({ page = 1, limit = 10, status }) => {
  const offset = (page - 1) * limit;
  let where = `WHERE deleted_at IS NULL`;
  const countParams = [];
  
  if (status) { 
    countParams.push(status); 
    where += ` AND approval_status = $1`; 
  }

  const dataParams = [...countParams, limit, offset];
  const dataSql = `SELECT * FROM workshops ${where} ORDER BY created_at DESC LIMIT $${countParams.length + 1} OFFSET $${countParams.length + 2}`;
  
  const [r, count] = await Promise.all([
    query(dataSql, dataParams),
    query(`SELECT COUNT(*) FROM workshops ${where}`, countParams),
  ]);
  
  return { rows: r.rows, total: parseInt(count.rows[0].count) };
};

const setRazorpayAccountId = async (workshopId, razorpayAccountId) => {
  const r = await query(
    `UPDATE workshops
     SET razorpay_account_id = $1,
         updated_at = NOW()
     WHERE id = $2
       AND deleted_at IS NULL
     RETURNING id, razorpay_account_id`,
    [razorpayAccountId, workshopId]
  );
  return r.rows[0] || null;
};

const setBankAccountDetails = async (workshopId, details) => {
  const r = await query(
    `UPDATE workshops
     SET bank_account_name = $1,
         bank_account_no = $2,
         bank_ifsc_code = $3,
         bank_name = $4,
         updated_at = NOW()
     WHERE id = $5
       AND deleted_at IS NULL
     RETURNING *`,
    [
      details.bankAccountName,
      details.bankAccountNo,
      details.bankIfscCode,
      details.bankName,
      workshopId
    ]
  );
  return r.rows[0] || null;
};

module.exports = {
  findNearby, findNearbyWithFallback, findByCity, findAll, findById, findByOwnerId, create, update,
  markAadhaarVerified, saveAadhaarPhotos, setApprovalStatus, getServices, addService,
  updateService, listAll, getNearbyServiceHighlights, setRazorpayAccountId,
  setBankAccountDetails,
};