'use strict';

/**
 * vendor.jobcard.routes.js
 *
 * Job card management for vendor.
 * Notifications fire on:
 *   - Work complete → notifyJobCompleted(bookingId, otpCode) (Notification #2)
 *     This message contains the OTP so customer sees it in SMS/WhatsApp.
 *     Vendor also sees OTP on their screen from the API response.
 *
 * Routes:
 *   POST /:id/work/start      — start work (in_progress)
 *   POST /:id/work/complete   — complete work → OTP generated → customer notified
 *   GET  /:id/otp             — vendor fetches current OTP
 *   POST /:id/otp/regenerate  — regenerate OTP (rate limited 60s)
 *   POST /:id/otp/verify      — vendor verifies OTP entered → payment_pending
 *   GET  /:id/pdf             — download PDF job card
 *   GET  /                    — list job cards
 *   GET  /:id                 — single job card detail
 */

const router = require('express').Router();
const Joi    = require('joi');
const { authenticate }   = require('../../middleware/auth.middleware');
const { authorize }      = require('../../middleware/role.middleware');
const { validate }       = require('../../middleware/validate.middleware');
const { query, getClient } = require('../../config/database');
const ApiResponse          = require('../../shared/utils/response.util');
const AppError             = require('../../shared/errors/AppError');

// Services
const otpService         = require('../../services/completion.otp.service');
const pdfService         = require('../../services/jobcard.pdf.service');
const { onJobCompleted, onJobCardCreated } = require('../../services/notification.service');
const { BOOKING_STATUS } = require('../../shared/constants/bookingStatus');

const requireVendor = [authenticate, authorize('vendor')];

// Walk-in Job Card Joi Validation Schema
const walkinSchema = Joi.object({
  customerName: Joi.string().required(),
  customerMobile: Joi.string().pattern(/^[6-9]\d{9}$/).required(),
  customerEmail: Joi.string().email().optional().allow('', null),
  customerAddress: Joi.string().optional().allow('', null),
  customerType: Joi.string().valid('own', 'insurance', 'corporate', 'fleet').default('own'),
  vehicleNo: Joi.string().required(),
  vehicleName: Joi.string().required(),
  vehicleType: Joi.string().valid('car', 'bike', 'truck', 'ev', 'scooter').default('car'),
  fuelType: Joi.string().valid('petrol', 'diesel', 'electric', 'cng', 'hybrid').default('petrol'),
  brand: Joi.string().optional().allow('', null),
  model: Joi.string().optional().allow('', null),
  year: Joi.number().integer().min(1980).max(2030).optional().allow(null),
  chassisNo: Joi.string().optional().allow('', null),
  engineNo: Joi.string().optional().allow('', null),
  kmDriven: Joi.number().min(0).optional().allow(null),
  numberPlateColor: Joi.string().optional().allow('', null),
  advisorName: Joi.string().optional().allow('', null),
  supervisorName: Joi.string().optional().allow('', null)
});

// ─── Helpers ──────────────────────────────────────────────────

const getWorkshopForVendor = async (userId) => {
  const result = await query(
    `SELECT w.id, w.name, u.mobile
     FROM workshops w
     LEFT JOIN users u ON u.id = w.owner_id
     WHERE w.owner_id = $1 AND w.deleted_at IS NULL LIMIT 1`,
    [userId]
  );
  if (!result.rows.length) throw new AppError('Workshop not registered', 404);
  return result.rows[0];
};

const ensureBookingBelongsToWorkshop = async (bookingId, workshopId) => {
  const result = await query(
    `SELECT id, status, workshop_id, completion_time, final_amount_locked_at
     FROM bookings WHERE id = $1 AND workshop_id = $2 AND deleted_at IS NULL`,
    [bookingId, workshopId]
  );
  if (!result.rows.length) throw new AppError('Job card not found', 404);
  return result.rows[0];
};

// ─── Create Walk-in Job Card ───────────────────────────────────

router.post(
  '/',
  ...requireVendor,
  validate(walkinSchema),
  async (req, res, next) => {
    const dbClient = await getClient();
    try {
      await dbClient.query('BEGIN');

      const workshop = await getWorkshopForVendor(req.user.id);

      const {
        customerName,
        customerMobile,
        customerEmail,
        customerAddress,
        customerType,
        vehicleNo,
        vehicleName,
        vehicleType,
        fuelType,
        brand,
        model,
        year,
        chassisNo,
        engineNo,
        kmDriven,
        numberPlateColor,
        advisorName,
        supervisorName
      } = req.body;

      // 1. Fetch or create Customer User
      let userId;
      const userResult = await dbClient.query(
        `SELECT id FROM users WHERE mobile = $1 AND deleted_at IS NULL LIMIT 1`,
        [customerMobile]
      );

      if (userResult.rows.length) {
        userId = userResult.rows[0].id;
        // Update customer details if they changed/provided
        await dbClient.query(
          `UPDATE users SET name = COALESCE($1, name), email = COALESCE($2, email), updated_at = NOW() WHERE id = $3`,
          [customerName, customerEmail || null, userId]
        );
      } else {
        const insertUser = await dbClient.query(
          `INSERT INTO users (name, mobile, email, role, is_verified, is_active, created_at, updated_at)
           VALUES ($1, $2, $3, 'user', true, true, NOW(), NOW())
           RETURNING id`,
          [customerName, customerMobile, customerEmail || null]
        );
        userId = insertUser.rows[0].id;
      }

      // 2. Fetch or create Vehicle
      let vehicleId;
      const vehicleResult = await dbClient.query(
        `SELECT id FROM vehicles WHERE registration_no = $1 AND deleted_at IS NULL LIMIT 1`,
        [vehicleNo]
      );

      if (vehicleResult.rows.length) {
        vehicleId = vehicleResult.rows[0].id;
        // Update vehicle owner and stats
        await dbClient.query(
          `UPDATE vehicles 
           SET user_id = $1, vehicle_type = $2, brand = COALESCE($3, brand), model = COALESCE($4, model), 
               year = COALESCE($5, year), fuel_type = $6, updated_at = NOW() 
           WHERE id = $7`,
          [userId, vehicleType, brand || vehicleName, model || vehicleName, year || null, fuelType, vehicleId]
        );
      } else {
        const insertVehicle = await dbClient.query(
          `INSERT INTO vehicles (user_id, vehicle_type, brand, model, year, registration_no, fuel_type, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
           RETURNING id`,
          [userId, vehicleType, brand || vehicleName, model || vehicleName, year || null, vehicleNo, fuelType]
        );
        vehicleId = insertVehicle.rows[0].id;
      }

      // 3. Create walk-in Booking
      const bookingNo = `MOT-WALK-${Date.now().toString().slice(-6)}${Math.floor(100 + Math.random() * 900)}`;

      const bookingResult = await dbClient.query(
        `INSERT INTO bookings (
           booking_no, user_id, vehicle_id, workshop_id, booking_type, service_type, status,
           advisor_name, supervisor_name, customer_type, chassis_no, engine_no, km_driven, notes,
           service_total, pickup_charge, emergency_charge, discount_amount, tax_amount, total_amount,
           created_at, updated_at
         ) VALUES ($1, $2, $3, $4, 'service', 'self', '${BOOKING_STATUS.ACCEPTED}', $5, $6, $7, $8, $9, $10, $11, 0, 0, 0, 0, 0, 0, NOW(), NOW())
         RETURNING *`,
        [
          bookingNo,
          userId,
          vehicleId,
          workshop.id,
          advisorName || null,
          supervisorName || null,
          customerType || 'own',
          chassisNo || null,
          engineNo || null,
          kmDriven || null,
          customerAddress || null
        ]
      );

      const booking = bookingResult.rows[0];

      // 4. Log status change
      await dbClient.query(
        `INSERT INTO booking_status_logs (booking_id, status, changed_by, changed_role, notes, created_at)
         VALUES ($1, '${BOOKING_STATUS.ACCEPTED}', $2, 'vendor', 'Walk-in job card registered', NOW())`,
        [booking.id, req.user.id]
      );

      await dbClient.query('COMMIT');

      // Trigger Notification #1 (fire-and-forget background task)
      onJobCardCreated(booking.id);

      return ApiResponse.success(res, {
        jobCardId: booking.id,
        bookingNo: booking.booking_no,
        customerName,
        customerMobile,
        vehicleNo
      }, 'Job card created successfully');

    } catch (err) {
      await dbClient.query('ROLLBACK').catch(() => {});
      next(err);
    } finally {
      dbClient.release();
    }
  }
);


// ─── List job cards ────────────────────────────────────────────

router.get('/', ...requireVendor, async (req, res, next) => {
  try {
    const workshop = await getWorkshopForVendor(req.user.id);
    const { page = 1, limit = 20, status, search } = req.query;
    const parsedPage = parseInt(page) || 1;
    const parsedLimit = parseInt(limit) || 20;
    const offset = (parsedPage - 1) * parsedLimit;

    let countSql = `
      SELECT COUNT(*) AS total 
      FROM bookings b
      LEFT JOIN users u ON u.id = b.user_id
      LEFT JOIN vehicles v ON v.id = b.vehicle_id
      WHERE b.workshop_id = $1 AND b.deleted_at IS NULL
    `;
    let rowsSql = `
      SELECT b.id, b.booking_no, b.user_id, b.vehicle_id, b.status, b.total_amount,
             b.created_at, b.scheduled_at, b.work_started_at, b.work_completed_at,
             u.name AS customer_name,
             v.registration_no, v.brand, v.model, v.color, v.year
      FROM bookings b
      LEFT JOIN users u ON u.id = b.user_id
      LEFT JOIN vehicles v ON v.id = b.vehicle_id
      WHERE b.workshop_id = $1 AND b.deleted_at IS NULL
    `;
    const params = [workshop.id];

    if (status) {
      params.push(status);
      countSql += ` AND b.status = $${params.length}`;
      rowsSql  += ` AND b.status = $${params.length}`;
    }

    if (search) {
      params.push(`%${search}%`);
      const searchClause = ` AND (
        b.booking_no ILIKE $${params.length} OR
        u.name ILIKE $${params.length} OR
        v.registration_no ILIKE $${params.length} OR
        v.brand ILIKE $${params.length} OR
        v.model ILIKE $${params.length}
      )`;
      countSql += searchClause;
      rowsSql  += searchClause;
    }

    const countParams = [...params];

    rowsSql += ` ORDER BY b.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(parsedLimit, offset);

    const countResult = await query(countSql, countParams);
    const rowsResult  = await query(rowsSql, params);

    const formattedRows = rowsResult.rows.map(row => ({
      ...row,
      user: {
        name: row.customer_name || null
      },
      vehicle: row.vehicle_id ? {
        id: row.vehicle_id,
        registration_no: row.registration_no || null,
        brand: row.brand || null,
        model: row.model || null,
        color: row.color || null,
        year: row.year || null
      } : null
    }));

    return ApiResponse.paginated(res, formattedRows, {
      total: parseInt(countResult.rows[0]?.total || 0),
      page:  parsedPage,
      limit: parsedLimit,
    });
  } catch (err) { next(err); }
});

// ─── Single job card ───────────────────────────────────────────

router.get('/:id', ...requireVendor, async (req, res, next) => {
  try {
    const workshop  = await getWorkshopForVendor(req.user.id);
    const bookingId = req.params.id;

    const result = await query(
      `SELECT
         b.id, b.booking_no, b.user_id, b.vehicle_id, b.workshop_id, b.status,
         b.total_amount, b.final_amount, b.created_at, b.scheduled_at, b.delivery_at,
         b.issue_description, b.notes,
         b.work_started_at, b.work_completed_at,
         COALESCE(b.payment_method, p.payment_method) AS payment_method,
         COALESCE(p.payment_status, 'PENDING') AS payment_status,
         u.name AS customer_name, u.mobile AS customer_mobile, u.email AS customer_email,
         v.registration_no, v.brand, v.model, v.color, v.year,
         w.name AS workshop_name, w.address, w.city
       FROM bookings b
       JOIN users u ON u.id = b.user_id
       LEFT JOIN vehicles v  ON v.id = b.vehicle_id
       LEFT JOIN workshops w ON w.id = b.workshop_id
       LEFT JOIN LATERAL (
         SELECT payment_method, status, payment_status
         FROM payments
         WHERE booking_id = b.id
         ORDER BY created_at DESC
         LIMIT 1
       ) p ON true
       WHERE b.id = $1 AND b.workshop_id = $2 AND b.deleted_at IS NULL`,
      [bookingId, workshop.id]
    );

    if (!result.rows.length) throw new AppError('Job card not found', 404);

    // Include services, complaints, and staff assignments for full detail
    const [services, complaints, staffAssignments] = await Promise.all([
      query(
        `SELECT 
           bs.id,
           bs.booking_id,
           bs.service_id,
           bs.workshop_service_id,
           bs.workshop_product_id,
           bs.product_id,
           bs.item_type,
           COALESCE(bs.item_name, bs.service_name, s.name) AS name,
           bs.price,
           COALESCE(bs.quantity,1) AS quantity,
           (bs.price * COALESCE(bs.quantity,1)) AS line_total,
           bs.gst_percent,
           bs.gst_included,
           bs.tax_amount,
           
           CASE 
             WHEN bs.item_type = 'service' OR bs.workshop_service_id IS NOT NULL THEN (
               SELECT row_to_json(ws_sub) FROM (
                 SELECT id, workshop_id, service_id, price, duration_mins, is_available, created_at, base_price, selling_price, discount_price, discount_percent, price_type, vendor_description, gst_percent, gst_included, name, category, image_url
                 FROM workshop_services
                 WHERE id = bs.workshop_service_id
               ) ws_sub
             )
             ELSE NULL
           END AS service,

           CASE 
             WHEN bs.item_type = 'accessory' OR bs.workshop_product_id IS NOT NULL THEN (
               SELECT row_to_json(wp_sub) FROM (
                 SELECT id, workshop_id, category, name, brand, description, image_url, specs, price, original_price, discount_pct, in_stock, vehicle_types, created_at, updated_at, deleted_at, gst_percent, gst_included
                 FROM workshop_products
                 WHERE id = bs.workshop_product_id
                 UNION ALL
                 SELECT id, workshop_id, category_id::text AS category, name, brand, description, NULL::text AS image_url, NULL::jsonb AS specs, selling_price AS price, mrp AS original_price, NULL::numeric AS discount_pct, is_active AS in_stock, vehicle_types, created_at, updated_at, NULL::timestamptz AS deleted_at, gst_percent, gst_included
                 FROM vendor_accessories
                 WHERE id = bs.product_id OR id = bs.workshop_product_id
                 LIMIT 1
               ) wp_sub
             )
             ELSE NULL
           END AS product

         FROM booking_services bs
         LEFT JOIN services s ON s.id = bs.service_id
         WHERE bs.booking_id = $1 ORDER BY name`,
        [bookingId]
      ),
      query(
        `SELECT complaint, workshop_finding, action, created_at
         FROM booking_complaints
         WHERE booking_id = $1 ORDER BY created_at`,
        [bookingId]
      ),
      query(
        `SELECT bsa.booking_id, bsa.staff_id, s.name AS staff_name, s.role AS staff_role
         FROM booking_staff_assignments bsa
         JOIN staff s ON s.id = bsa.staff_id
         WHERE bsa.booking_id = $1`,
        [bookingId]
      ),
    ]);

    const row = result.rows[0];

    return ApiResponse.success(res, {
      ...row,
      user: {
        name: row.customer_name || null
      },
      vehicle: row.vehicle_id ? {
        id: row.vehicle_id,
        registration_no: row.registration_no || null,
        brand: row.brand || null,
        model: row.model || null,
        color: row.color || null,
        year: row.year || null
      } : null,
      services:   services.rows,
      complaints: complaints.rows,
      staff_assignments: staffAssignments.rows,
    }, 'Job card retrieved');
  } catch (err) { next(err); }
});

// ─── Start work ────────────────────────────────────────────────

router.post('/:id/work/start', ...requireVendor, async (req, res, next) => {
  try {
    const workshop  = await getWorkshopForVendor(req.user.id);
    const bookingId = req.params.id;
    const booking   = await ensureBookingBelongsToWorkshop(bookingId, workshop.id);

    const startable = [BOOKING_STATUS.PENDING, BOOKING_STATUS.ACCEPTED];
    if (!startable.includes(booking.status)) {
      throw new AppError(`Cannot start work — booking is "${booking.status}"`, 400);
    }

    const { deliveryAt, staffIds } = req.body;

    const dbClient = await getClient();
    try {
      await dbClient.query('BEGIN');

      if (booking.status === BOOKING_STATUS.PENDING) {
        await dbClient.query(
          `UPDATE bookings SET status='${BOOKING_STATUS.ACCEPTED}', updated_at=NOW() WHERE id=$1`,
          [bookingId]
        );
        await dbClient.query(
          `INSERT INTO booking_status_logs (booking_id, status, changed_by, changed_role, notes)
           VALUES ($1,'${BOOKING_STATUS.ACCEPTED}',$2,'vendor','Auto-accepted on work start')`,
          [bookingId, req.user.id]
        );
      }

      await dbClient.query(
        `UPDATE bookings
         SET status='${BOOKING_STATUS.IN_PROGRESS}',
             delivery_at = COALESCE($1, delivery_at),
             work_started_at=NOW(),
             updated_at=NOW()
         WHERE id=$2`,
        [deliveryAt || null, bookingId]
      );
      await dbClient.query(
        `INSERT INTO booking_status_logs (booking_id, status, changed_by, changed_role, notes)
         VALUES ($1,'${BOOKING_STATUS.IN_PROGRESS}',$2,'vendor','Work started from vendor app')`,
        [bookingId, req.user.id]
      );

      if (Array.isArray(staffIds)) {
        await dbClient.query(
          `DELETE FROM booking_staff_assignments WHERE booking_id = $1`,
          [bookingId]
        );
        for (const staffId of staffIds) {
          await dbClient.query(
            `INSERT INTO booking_staff_assignments (booking_id, staff_id, assigned_by)
             VALUES ($1, $2, $3)
             ON CONFLICT (booking_id, staff_id) DO NOTHING`,
            [bookingId, staffId, req.user.id]
          );
        }
      }

      await dbClient.query('COMMIT');
    } catch (err) {
      await dbClient.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      dbClient.release();
    }

    // No notification on work start (per requirement: only 2 notifications total)
    return ApiResponse.success(res, {
      jobCardId: bookingId,
      status:    BOOKING_STATUS.IN_PROGRESS,
    }, 'Work started.');
  } catch (err) { next(err); }
});

// ─── Complete work ─────────────────────────────────────────────
// Triggers Notification #2 (job done + OTP in same message)

router.post(
  '/:id/work/complete',
  ...requireVendor,
  validate(Joi.object({ notes: Joi.string().max(1000).optional().allow('', null) })),
  async (req, res, next) => {
    try {
      const workshop  = await getWorkshopForVendor(req.user.id);
      const bookingId = req.params.id;
      const booking   = await ensureBookingBelongsToWorkshop(bookingId, workshop.id);

      const completable = [BOOKING_STATUS.IN_PROGRESS, BOOKING_STATUS.ACCEPTED, BOOKING_STATUS.PENDING];
      if (!completable.includes(booking.status)) {
        throw new AppError(`Cannot complete — booking is "${booking.status}"`, 400);
      }
      if (booking.status === BOOKING_STATUS.CANCELLED) {
        throw new AppError('Cannot complete a cancelled job', 400);
      }

      const dbClient = await getClient();
      try {
        await dbClient.query('BEGIN');

        const amtR = await dbClient.query(
          `SELECT total_amount FROM bookings WHERE id=$1`, [bookingId]
        );
        const finalAmount = Number(amtR.rows[0]?.total_amount || 0);

        if (req.body.notes) {
          await dbClient.query(
            `UPDATE bookings SET notes = COALESCE($1, notes) WHERE id=$2`,
            [req.body.notes, bookingId]
          );
        }

        await dbClient.query(
          `UPDATE bookings
           SET status='${BOOKING_STATUS.WORK_COMPLETED}',
               work_completed_at=NOW(),
               final_amount=$1,
               final_amount_locked_at=NOW(),
               updated_at=NOW()
           WHERE id=$2`,
          [finalAmount, bookingId]
        );
        await dbClient.query(
          `INSERT INTO booking_status_logs (booking_id, status, changed_by, changed_role, notes)
           VALUES ($1,'${BOOKING_STATUS.WORK_COMPLETED}',$2,'vendor','Work completed from vendor app')`,
          [bookingId, req.user.id]
        );

        await dbClient.query('COMMIT');
      } catch (err) {
        await dbClient.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        dbClient.release();
      }

      // Generate OTP synchronously — vendor needs it immediately on screen
      const otpResult = await otpService.generateOtp(bookingId);

      // Notification #2: job completed + OTP sent to customer (fire-and-forget)
      onJobCompleted(bookingId, otpResult.otp);

      return ApiResponse.success(res, {
        jobCardId:    bookingId,
        status:       BOOKING_STATUS.WORK_COMPLETED,
        otp:          otpResult.otp,          // Show this on vendor screen
        otpExpiresAt: otpResult.expiresAt,
      }, 'Work completed. OTP generated. Customer has been notified.');
    } catch (err) { next(err); }
  }
);

// ─── Get current OTP ──────────────────────────────────────────

router.get('/:id/otp', ...requireVendor, async (req, res, next) => {
  try {
    const workshop = await getWorkshopForVendor(req.user.id);
    await ensureBookingBelongsToWorkshop(req.params.id, workshop.id);
    const active = await otpService.getActiveOtp(req.params.id);
    if (!active) {
      return ApiResponse.success(res, null, 'No active OTP. Complete the job first.');
    }
    return ApiResponse.success(res, active);
  } catch (err) { next(err); }
});

// ─── Regenerate OTP (rate-limited 60s) ────────────────────────
// NOTE: regeneration does NOT send another notification to customer

router.post('/:id/otp/regenerate', ...requireVendor, async (req, res, next) => {
  try {
    const result = await otpService.regenerateOtp(req.user.id, req.params.id);
    return ApiResponse.success(res, {
      otp:       result.otp,
      expiresAt: result.expiresAt,
    }, 'New OTP generated. Ask customer to check their app or SMS.');
  } catch (err) { next(err); }
});

// ─── Verify OTP → payment_pending ─────────────────────────────

router.post(
  '/:id/otp/verify',
  ...requireVendor,
  validate(Joi.object({ otp: Joi.string().length(4).pattern(/^\d+$/).required() })),
  async (req, res, next) => {
    try {
      const result = await otpService.verifyOtp(req.user.id, req.params.id, req.body.otp);
      return ApiResponse.success(res, result, 'OTP verified. Booking moved to payment pending.');
    } catch (err) { next(err); }
  }
);

// ─── PDF download ────────────────────────────────────────────── 

router.get('/:id/pdf', ...requireVendor, async (req, res, next) => {
  try {
    const workshop = await getWorkshopForVendor(req.user.id);
    await ensureBookingBelongsToWorkshop(req.params.id, workshop.id);
    const { buffer, filename } = await pdfService.generateBuffer(req.params.id);
    res.set({
      'Content-Type':        'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length':      buffer.length,
    });
    res.end(buffer);
  } catch (err) { next(err); }
});

module.exports = router;