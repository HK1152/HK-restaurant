// booking.repository.js
'use strict';

const { query } = require('../../config/database');
const { BOOKING_STATUS } = require('../../shared/constants/bookingStatus');


const findByWorkshop = async (workshopId, { limit = 10, offset = 0, status, search } = {}) => {
  let sql = `
    SELECT b.*, 
           u.name as user_name, u.mobile as user_mobile,
           v.registration_no as vehicle_number, v.model, v.vehicle_type,  
           
           COALESCE(b.payment_method, p.payment_method) as payment_method,
           p.status as payment_status,
           p.gateway_order_id,
           p.gateway_payment_id,
           p.amount as payment_amount,
           p.captured_at,
           p.platform_fee_amount,
           p.vendor_net_amount
    FROM bookings b
    LEFT JOIN users u ON u.id = b.user_id
    LEFT JOIN vehicles v ON v.id = b.vehicle_id
    LEFT JOIN LATERAL (
      SELECT payment_method, status, gateway_order_id, gateway_payment_id, amount, captured_at, platform_fee_amount, vendor_net_amount
      FROM payments
      WHERE booking_id = b.id
      ORDER BY created_at DESC
      LIMIT 1
    ) p ON true
    WHERE b.workshop_id = $1 AND b.deleted_at IS NULL
  `;
  
  const params = [workshopId];
  let paramIndex = 2;
  
  if (status) {
    if (typeof status === 'string' && status.includes(',')) {
      const statusList = status.split(',').map(s => s.trim().toLowerCase());
      sql += ` AND LOWER(b.status) = ANY($${paramIndex})`;
      params.push(statusList);
      paramIndex++;
    } else {
      sql += ` AND b.status = $${paramIndex}`;
      params.push(status);
      paramIndex++;
    }
  }

  if (search) {
    sql += ` AND (
      b.booking_no ILIKE $${paramIndex} OR
      u.name ILIKE $${paramIndex} OR
      u.mobile ILIKE $${paramIndex} OR
      v.registration_no ILIKE $${paramIndex} OR
      v.brand ILIKE $${paramIndex} OR
      v.model ILIKE $${paramIndex}
    )`;
    params.push(`%${search}%`);
    paramIndex++;
  }
  
  // Get total count for pagination
  let countSql = `
    SELECT COUNT(*) 
    FROM bookings b 
    LEFT JOIN users u ON u.id = b.user_id
    LEFT JOIN vehicles v ON v.id = b.vehicle_id
    WHERE b.workshop_id = $1 AND b.deleted_at IS NULL
  `;
  const countParams = [workshopId];
  let countParamIndex = 2;

  if (status) {
    if (typeof status === 'string' && status.includes(',')) {
      const statusList = status.split(',').map(s => s.trim().toLowerCase());
      countSql += ` AND LOWER(b.status) = ANY($${countParamIndex})`;
      countParams.push(statusList);
      countParamIndex++;
    } else {
      countSql += ` AND b.status = $${countParamIndex}`;
      countParams.push(status);
      countParamIndex++;
    }
  }

  if (search) {
    countSql += ` AND (
      b.booking_no ILIKE $${countParamIndex} OR
      u.name ILIKE $${countParamIndex} OR
      u.mobile ILIKE $${countParamIndex} OR
      v.registration_no ILIKE $${countParamIndex} OR
      v.brand ILIKE $${countParamIndex} OR
      v.model ILIKE $${countParamIndex}
    )`;
    countParams.push(`%${search}%`);
    countParamIndex++;
  }

  const countResult = await query(countSql, countParams);
  const total = parseInt(countResult.rows[0].count);
  
  // Add pagination
  sql += ` ORDER BY b.created_at DESC LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
  params.push(limit, offset);
  
  const result = await query(sql, params);
  
  return {
    rows: result.rows,
    total
  };
};

/**
 * Find booking by ID
 */
const findById = async (id) => {
  const sql = `
    SELECT b.*, 
           u.name as user_name, u.mobile as user_mobile,
           v.registration_no as vehicle_number, v.model, v.vehicle_type,
           w.name as workshop_name, w.address as workshop_address,
           w.city as workshop_city,
           w.latitude as workshop_latitude,
           w.longitude as workshop_longitude,
           p.payment_method,
           p.status as payment_status,
           p.gateway_order_id,
           p.gateway_payment_id,
           p.amount as payment_amount,
           p.captured_at,
           p.platform_fee_amount,
           p.vendor_net_amount
    FROM bookings b
    LEFT JOIN users u ON u.id = b.user_id
    LEFT JOIN vehicles v ON v.id = b.vehicle_id
    LEFT JOIN workshops w ON w.id = b.workshop_id
    LEFT JOIN LATERAL (
      SELECT payment_method, status, gateway_order_id, gateway_payment_id, amount, captured_at, platform_fee_amount, vendor_net_amount
      FROM payments
      WHERE booking_id = b.id
      ORDER BY created_at DESC
      LIMIT 1
    ) p ON true
    WHERE b.id = $1 AND b.deleted_at IS NULL
  `;
  
  const result = await query(sql, [id]);
  return result.rows[0] || null;
};

/**
 * Find when booking was assigned to workshop
 */
const findAssignedAt = async (bookingId) => {
  const result = await query(
    `SELECT created_at
     FROM booking_status_logs
     WHERE booking_id = $1
       AND status = $2
     ORDER BY created_at ASC
     LIMIT 1`,
    [bookingId, BOOKING_STATUS.ACCEPTED]
  );

  return result.rows[0]?.created_at || null;
};

/**
 * Create a new booking
 */
const create = async (dbClientOrData, dataOrUndefined) => {
  const dbClient = dataOrUndefined ? dbClientOrData : null;
  const data = dataOrUndefined || dbClientOrData;
  const exec = dbClient ? (sql, params) => dbClient.query(sql, params) : query;
  
  const sql = `
    INSERT INTO bookings (
      booking_no, user_id, vehicle_id, workshop_id, booking_type, service_type,
      scheduled_at, issue_description, status, total_amount,
      pickup_address, pickup_latitude, pickup_longitude,
      service_total, pickup_charge, emergency_charge, discount_amount, tax_amount,
      coupon_id, payment_method,
      issue_images, notes,
      applied_platform_fee, applied_dynamic_charges, total_dynamic_charges, applied_gst_amount, applied_vendor_commission
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27)
    RETURNING *
  `;
  
  // Generate booking number if not provided
  const bookingNo = data.bookingNo || `BK${Date.now()}${Math.floor(Math.random() * 1000)}`;
  
  const params = [
    bookingNo,
    data.userId,
    data.vehicleId,
    data.workshopId,
    data.bookingType || 'service',
    data.serviceType,
    data.scheduledAt || new Date(),
    data.issueDescription || null,
    data.status || BOOKING_STATUS.PENDING,
    data.totalAmount || 0,
    data.pickupAddress,
    data.pickupLatitude,
    data.pickupLongitude,
    data.serviceTotal || 0,
    data.pickupCharge || 0,
    data.emergencyCharge || 0,
    data.discountAmount || 0,
    data.taxAmount || 0,
    data.couponId || null,
    data.payment_method || null,
    data.issueImages || null,
    data.notes || null,
    data.appliedPlatformFee || 0,
    JSON.stringify(data.appliedDynamicCharges || []),
    data.totalDynamicCharges || 0,
    data.appliedGstAmount || 0,
    data.appliedVendorCommission || 0
  ];
  
  const result = await exec(sql, params);
  return result.rows[0];
};

/**
 * Update booking status
 */
const updateStatus = async (id, status, updatedBy, cancelReason = null) => {
  let sql = `
    UPDATE bookings 
    SET status = $1, 
        updated_at = NOW()
  `;
  
  const params = [status];
  let paramIndex = 2;
  
  // If booking is being cancelled, store cancellation details
  if (status === 'cancelled') {
    sql += `, cancelled_by = $${paramIndex}, cancel_reason = $${paramIndex + 1}`;
    params.push(updatedBy, cancelReason);
    paramIndex += 2;
  }
  
  sql += ` WHERE id = $${paramIndex} AND deleted_at IS NULL RETURNING *`;
  params.push(id);
  
  const result = await query(sql, params);
  return result.rows[0] || null;
};

/**
 * Update booking details
 */
const update = async (id, data) => {
  const fields = [];
  const values = [];
  let paramIndex = 1;

  const addField = (col, val) => {
    if (val !== undefined) {
      fields.push(`${col} = $${paramIndex++}`);
      values.push(val);
    }
  };

  addField('service_type', data.serviceType);
  addField('scheduled_at', data.scheduledAt);
  addField('issue_description', data.issueDescription);
  addField('status', data.status);
  addField('service_total', data.serviceTotal);
  addField('pickup_charge', data.pickupCharge);
  addField('emergency_charge', data.emergencyCharge);
  addField('discount_amount', data.discountAmount);
  addField('tax_amount', data.taxAmount);
  addField('total_amount', data.totalAmount);
  addField('pickup_address', data.pickupAddress);
  addField('pickup_latitude', data.pickupLatitude);
  addField('pickup_longitude', data.pickupLongitude);
  addField('notes', data.notes);
  
  if (data.issueImages) {
    addField('issue_images', data.issueImages);
  }

  if (!fields.length) return null;

  values.push(id);
  const sql = `UPDATE bookings SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${paramIndex} AND deleted_at IS NULL RETURNING *`;

  const result = await query(sql, values);
  return result.rows[0];
};

/**
 * Get booking statistics for a workshop
 */
const getWorkshopStats = async (workshopId, { from, to } = {}) => {
  let sql = `
    SELECT
      COUNT(*) as total_bookings,
      COUNT(CASE WHEN status = '${BOOKING_STATUS.PENDING}' THEN 1 END) as pending_count,
      COUNT(CASE WHEN status = '${BOOKING_STATUS.ACCEPTED}' THEN 1 END) as accepted_count,
      COUNT(CASE WHEN status = '${BOOKING_STATUS.IN_PROGRESS}' THEN 1 END) as in_progress_count,
      COUNT(CASE WHEN status = '${BOOKING_STATUS.WORK_COMPLETED}' THEN 1 END) as completed_count,
      COUNT(CASE WHEN status = '${BOOKING_STATUS.CANCELLED}' THEN 1 END) as cancelled_count,
      COALESCE(SUM(CASE WHEN status IN ('${BOOKING_STATUS.WORK_COMPLETED}', '${BOOKING_STATUS.DELIVERED}') THEN total_amount ELSE 0 END), 0) as total_revenue
    FROM bookings
    WHERE workshop_id = $1 AND deleted_at IS NULL
  `;
  
  const params = [workshopId];
  let paramIndex = 2;
  
  if (from) {
    sql += ` AND created_at >= $${paramIndex}`;
    params.push(from);
    paramIndex++;
  }
  
  if (to) {
    sql += ` AND created_at <= $${paramIndex}`;
    params.push(to);
  }
  
  const result = await query(sql, params);
  return result.rows[0];
};

/**
 * Get earnings data for a workshop
 */
const getWorkshopEarnings = async (workshopId, { from, to } = {}) => {
  let sql = `
    SELECT
      COUNT(DISTINCT b.id) as total_bookings,
      COUNT(DISTINCT CASE WHEN b.status IN ('completed', 'delivered') THEN b.id END) as completed_bookings,
      COALESCE(SUM(b.total_amount), 0) as total_revenue,
      COALESCE(AVG(b.total_amount), 0) as avg_booking_value
    FROM bookings b
    WHERE b.workshop_id = $1 
      AND b.deleted_at IS NULL
      AND b.status IN ('completed', 'delivered')
  `;
  
  const params = [workshopId];
  let paramIndex = 2;
  
  if (from) {
    sql += ` AND b.created_at >= $${paramIndex}`;
    params.push(from);
    paramIndex++;
  }
  
  if (to) {
    sql += ` AND b.created_at <= $${paramIndex}`;
    params.push(to);
  }
  
  const result = await query(sql, params);
  return result.rows[0];
};

/**
 * Check if workshop has any bookings
 */
const hasWorkshopBookings = async (workshopId) => {
  const sql = `SELECT EXISTS(SELECT 1 FROM bookings WHERE workshop_id = $1 AND deleted_at IS NULL)`;
  const result = await query(sql, [workshopId]);
  return result.rows[0].exists;
};

/**
 * Get upcoming bookings for a workshop
 */
const getUpcomingBookings = async (workshopId, limit = 10) => {
  const sql = `
    SELECT b.*, 
           u.name as user_name, u.mobile as user_mobile,
           v.registration_no as vehicle_number, v.model, v.vehicle_type,
           COALESCE(b.payment_method, p.payment_method) as payment_method,
           p.status as payment_status,
           p.gateway_order_id,
           p.gateway_payment_id,
           p.amount as payment_amount,
           p.captured_at,
           p.platform_fee_amount,
           p.vendor_net_amount
    FROM bookings b
    LEFT JOIN users u ON u.id = b.user_id
    LEFT JOIN vehicles v ON v.id = b.vehicle_id
    LEFT JOIN LATERAL (
      SELECT payment_method, status, gateway_order_id, gateway_payment_id, amount, captured_at, platform_fee_amount, vendor_net_amount
      FROM payments
      WHERE booking_id = b.id
      ORDER BY created_at DESC
      LIMIT 1
    ) p ON true
    WHERE b.workshop_id = $1 
      AND b.deleted_at IS NULL
      AND b.status IN ('${BOOKING_STATUS.PENDING}', '${BOOKING_STATUS.ACCEPTED}', '${BOOKING_STATUS.IN_PROGRESS}')
      AND b.scheduled_at >= NOW()
    ORDER BY b.scheduled_at ASC
    LIMIT $2
  `;
  
  const result = await query(sql, [workshopId, limit]);
  return result.rows;
};

/**
 * Get booking history for a workshop
 */
const getBookingHistory = async (workshopId, { limit = 100, offset = 0, from, to } = {}) => {
  let sql = `
    SELECT b.*, 
           u.name as user_name, u.mobile as user_mobile,
           v.registration_no as vehicle_number, v.model, v.vehicle_type,
           p.payment_method,
           p.status as payment_status,
           p.gateway_order_id,
           p.gateway_payment_id,
           p.amount as payment_amount,
           p.captured_at,
           p.platform_fee_amount,
           p.vendor_net_amount
    FROM bookings b
    LEFT JOIN users u ON u.id = b.user_id
    LEFT JOIN vehicles v ON v.id = b.vehicle_id
    LEFT JOIN LATERAL (
      SELECT payment_method, status, gateway_order_id, gateway_payment_id, amount, captured_at, platform_fee_amount, vendor_net_amount
      FROM payments
      WHERE booking_id = b.id
      ORDER BY created_at DESC
      LIMIT 1
    ) p ON true
    WHERE b.workshop_id = $1 
      AND b.deleted_at IS NULL
      AND b.status IN ('${BOOKING_STATUS.WORK_COMPLETED}', '${BOOKING_STATUS.DELIVERED}', '${BOOKING_STATUS.CANCELLED}')
  `;
  
  const params = [workshopId];
  let paramIndex = 2;
  
  if (from) {
    sql += ` AND b.created_at >= $${paramIndex}`;
    params.push(from);
    paramIndex++;
  }
  
  if (to) {
    sql += ` AND b.created_at <= $${paramIndex}`;
    params.push(to);
    paramIndex++;
  }
  
  // Get total count
  const countSql = `SELECT COUNT(*) FROM bookings b WHERE b.workshop_id = $1 AND b.deleted_at IS NULL AND b.status IN ('${BOOKING_STATUS.WORK_COMPLETED}', '${BOOKING_STATUS.DELIVERED}', '${BOOKING_STATUS.CANCELLED}')${from ? ' AND b.created_at >= $2' : ''}${to ? ` AND b.created_at <= $${from ? 3 : 2}` : ''}`;
  const countParams = [workshopId];
  if (from) countParams.push(from);
  if (to) countParams.push(to);
  const countResult = await query(countSql, countParams);
  const total = parseInt(countResult.rows[0].count);
  
  // Add pagination
  sql += ` ORDER BY b.created_at DESC LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
  params.push(limit, offset);
  
  const result = await query(sql, params);
  
  return {
    rows: result.rows,
    total
  };
};

/**
 * Find bookings by user ID with pagination and optional status filter
 */
const findByUser = async (userId, { limit = 10, offset = 0, status } = {}) => {
  let sql = `
    SELECT b.*, 
           v.registration_no as vehicle_number, v.model, v.vehicle_type,
           w.name as workshop_name, w.address as workshop_address,
           w.city as workshop_city,
          w.workshop_photo as workshop_image_url,
           p.payment_method,
           p.status as payment_status,
           p.gateway_order_id,
           p.gateway_payment_id,
           p.amount as payment_amount,
           p.captured_at,
           p.platform_fee_amount,
           p.vendor_net_amount
    FROM bookings b
    LEFT JOIN vehicles v ON v.id = b.vehicle_id
    LEFT JOIN workshops w ON w.id = b.workshop_id
    LEFT JOIN LATERAL (
      SELECT payment_method, status, gateway_order_id, gateway_payment_id, amount, captured_at, platform_fee_amount, vendor_net_amount
      FROM payments
      WHERE booking_id = b.id
      ORDER BY created_at DESC
      LIMIT 1
    ) p ON true
    WHERE b.user_id = $1 AND b.deleted_at IS NULL
  `;
  
  const params = [userId];
  let paramIndex = 2;
  
  if (status) {
    sql += ` AND b.status = $${paramIndex}`;
    params.push(status);
    paramIndex++;
  }
  
  // Get total count for pagination
  const countSql = `SELECT COUNT(*) FROM bookings b WHERE b.user_id = $1 AND b.deleted_at IS NULL${status ? ' AND b.status = $2' : ''}`;
  const countParams = status ? [userId, status] : [userId];
  const countResult = await query(countSql, countParams);
  const total = parseInt(countResult.rows[0].count);
  
  // Add pagination
  sql += ` ORDER BY b.created_at DESC LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
  params.push(limit, offset);
  
  const result = await query(sql, params);
  
  return {
    rows: result.rows,
    total
  };
};

/**
 * Get booking history for a user
 */
const getUserBookingHistory = async (userId, { from, to, status } = {}) => {
  const normalizedStatus = status ? String(status).trim() : null;

  let sql = `
    SELECT b.*, 
           u.name as user_name, u.mobile as user_mobile,
           v.registration_no as vehicle_number, v.model, v.vehicle_type,
           w.name as workshop_name, w.address as workshop_address,
           w.city as workshop_city,
           w.workshop_photo as workshop_image_url,
           COALESCE(b.payment_method, p.payment_method) as payment_method,
           p.status as payment_status,
           p.gateway_order_id,
           p.gateway_payment_id,
           p.amount as payment_amount,
           p.captured_at,
           p.platform_fee_amount,
           p.vendor_net_amount
    FROM bookings b
    LEFT JOIN users u ON u.id = b.user_id
    LEFT JOIN vehicles v ON v.id = b.vehicle_id
    LEFT JOIN workshops w ON w.id = b.workshop_id
    LEFT JOIN LATERAL (
      SELECT payment_method, status, gateway_order_id, gateway_payment_id, amount, captured_at, platform_fee_amount, vendor_net_amount
      FROM payments
      WHERE booking_id = b.id
      ORDER BY created_at DESC
      LIMIT 1
    ) p ON true
    WHERE b.user_id = $1
      AND b.deleted_at IS NULL
  `;

  const params = [userId];
  let paramIndex = 2;

  if (normalizedStatus) {
    sql += ` AND b.status = $${paramIndex}`;
    params.push(normalizedStatus);
    paramIndex++;
  }

  if (from) {
    sql += ` AND b.created_at >= $${paramIndex}`;
    params.push(from);
    paramIndex++;
  }

  if (to) {
    sql += ` AND b.created_at <= $${paramIndex}`;
    params.push(to);
    paramIndex++;
  }

  sql += ` ORDER BY b.created_at DESC`;

  const result = await query(sql, params);
  return result.rows;
};

/**
 * Add services to a booking
 */
const addServices = async (dbClient, bookingId, services) => {
  const exec = dbClient ? (sql, params) => dbClient.query(sql, params) : query;
  for (const service of services) {
    const sql = `
      INSERT INTO booking_services (
        booking_id,
        item_type,
        workshop_service_id,
        service_id,
        workshop_product_id,
        product_id,
        item_name,
        category,
        brand,
        description,
        image_url,
        specs,
        price,
        original_price,
        gst_percent,
        gst_included,
        tax_amount,
        line_total,
        quantity
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
    `;
    const params = [
      bookingId,
      service.itemType || 'service',
      service.workshopServiceId || null,
      service.itemType === 'accessory' ? null : (service.serviceId || null),
      service.workshopProductId || null,
      service.productId || null,
      service.itemName || service.serviceName || null, 
      service.category || null,
      service.brand || null,
      service.description || null,
      service.imageUrl || null, 
      service.specs ? JSON.stringify(service.specs) : null,
      service.price,
      service.originalPrice ?? null,
      service.gstPercent ?? 0,
      !!service.gstIncluded,
      service.taxAmount ?? 0,
      service.lineTotal ?? (Number(service.price || 0) * Number(service.quantity || 1)),
      service.quantity || 1
    ];
    
    await exec(sql, params);
  }
};

/**
 * Log booking status change
 */
const logStatus = async (dbClient, bookingId, status, userId, role, notes) => {
  const exec = dbClient ? (sql, params) => dbClient.query(sql, params) : query;
  const sql = `
    INSERT INTO booking_status_logs (booking_id, status, changed_by, changed_role, notes)
    VALUES ($1, $2, $3, $4, $5)
  `;
  const params = [bookingId, status, userId, role, notes];
  
  await exec(sql, params);
};

/**
 * Assign workshop to booking
 */
const assignWorkshop = async (dbClient, bookingId, workshopId) => {
  const exec = dbClient ? (sql, params) => dbClient.query(sql, params) : query;
  const sql = `
    UPDATE bookings 
    SET workshop_id = $1, status = '${BOOKING_STATUS.ACCEPTED}', updated_at = NOW()
    WHERE id = $2 AND deleted_at IS NULL
    RETURNING *
  `;
  const params = [workshopId, bookingId];
  
  const result = await exec(sql, params);
  return result.rows[0];
};

/**
 * Cancel booking
 */
const cancel = async (dbClient, bookingId, userId, role, reason) => {
  const exec = dbClient ? (sql, params) => dbClient.query(sql, params) : query;
  const sql = `
    UPDATE bookings 
    SET status = 'cancelled', 
        cancelled_by = $1, 
        cancel_reason = $2,
        updated_at = NOW()
    WHERE id = $3 AND deleted_at IS NULL
    RETURNING *
  `;
  const params = [userId, reason, bookingId];
  
  const result = await exec(sql, params);
  return result.rows[0];
};

module.exports = {
  findByWorkshop,
  findByUser,
  findById,
  findAssignedAt,
  create,
  update,
  updateStatus,
  addServices,
  logStatus,
  assignWorkshop,
  cancel,
  getWorkshopStats,
  getWorkshopEarnings,
  hasWorkshopBookings,
  getUpcomingBookings,
  getBookingHistory,
  getUserBookingHistory
};