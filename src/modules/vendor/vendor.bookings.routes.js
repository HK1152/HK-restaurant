'use strict';

/**
 * vendor.booking.routes.js
 *
 * Booking management for vendor.
 * Notifications fire on:
 *   - Accept  → notifyBookingConfirmed  (Notification #1)
 *   - Reject  → no notification
 *
 * All other existing routes (list, get, status update) unchanged.
 */

const router = require('express').Router();
const { validate } = require('../../middleware/validate.middleware');
const ApiResponse = require('../../shared/utils/response.util');
const { parsePagination } = require('../../shared/utils/pagination.util');
const bookingService = require('../booking/booking.service');
const bookingRepo = require('../booking/booking.repository');
const {
  requireVendor,
  getWorkshop,
  updateStatusSchema,
  rejectBookingSchema,
  AppError,
} = require('./vendor.common');

const { query } = require('../../config/database');

// NEW: single notification service (replaces old whatsapp.notification.service)
const { notifyBookingConfirmed } = require('../../services/notification.service');

router.use(...requireVendor);

/**
 * Helper to fetch and attach services for a list of bookings.
 * Mutates/returns the array of bookings.
 */
async function attachServicesToBookings(bookings) {
  if (!bookings || bookings.length === 0) return bookings;

  const bookingIds = bookings.map(b => b.id);
  const servicesResult = await query(
    `SELECT bs.booking_id,
            bs.item_type,
            bs.workshop_product_id,
            COALESCE(bs.category, s.category) AS category,
            COALESCE(bs.item_name, bs.service_name, s.name) AS name,
            bs.price, 
            COALESCE(bs.quantity, 1) AS quantity,
            COALESCE(bs.line_total, bs.price * COALESCE(bs.quantity, 1)) AS line_total
     FROM booking_services bs
     LEFT JOIN services s ON s.id = bs.service_id
     WHERE bs.booking_id = ANY($1)
     ORDER BY bs.created_at ASC`,
    [bookingIds]
  );

  const servicesByBooking = {};
  for (const s of servicesResult.rows) {
    if (!servicesByBooking[s.booking_id]) {
      servicesByBooking[s.booking_id] = [];
    }
    const resolvedType = s.item_type || (s.workshop_product_id ? 'accessory' : 'service');
    servicesByBooking[s.booking_id].push({
      name: s.name,
      price: Number(s.price || 0),
      quantity: Number(s.quantity || 1),
      line_total: Number(s.line_total || 0),
      lineTotal: Number(s.line_total || 0),
      type: resolvedType,
      itemType: resolvedType,
      item_type: resolvedType,
      category: s.category || null,
      serviceCategory: s.category || null,
      service_category: s.category || null
    });
  }

  for (const booking of bookings) {
    booking.services = servicesByBooking[booking.id] || [];
  }

  return bookings;
}

// ─── Booking stats ─────────────────────────────────────────────

router.get('/bookings/stats', async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const result = await query(
      `SELECT 
         COUNT(*)::int AS total,
         COUNT(CASE WHEN LOWER(status) IN ('pending', 'new') THEN 1 END)::int AS pending,
         COUNT(CASE WHEN LOWER(status) IN ('accepted', 'workshop_assigned', 'vehicle_picked', 'in_progress', 'service_completed', 'ready_for_delivery', 'accept', 'in progreess', 'work completed', 'work complate') THEN 1 END)::int AS active,
         COUNT(CASE WHEN LOWER(status) IN ('delivered', 'completed') THEN 1 END)::int AS delivered,
         COUNT(CASE WHEN LOWER(status) IN ('cancelled', 'rejected', 'cancel') THEN 1 END)::int AS cancelled,
         COUNT(CASE WHEN created_at >= CURRENT_DATE THEN 1 END)::int AS today
       FROM bookings
       WHERE workshop_id = $1 AND deleted_at IS NULL`,
      [workshop.id]
    );
    return ApiResponse.success(res, result.rows[0] || { pending: 0, active: 0, delivered: 0, cancelled: 0, today: 0 });
  } catch (error) {
    next(error);
  }
});

// ─── List bookings ─────────────────────────────────────────────

router.get('/bookings', async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const { page, limit, offset } = parsePagination(req.query);
    const result = await bookingRepo.findByWorkshop(workshop.id, {
      limit,
      offset,
      status: req.query.status,
      search: req.query.search,
    });
    const rows = (result.rows || []).map((row) => ({
      ...row,
      pickupAddress: row.pickup_address || null,
      payment_method: row.payment_method || null,
      user_name: row.user_name || null,
      user_mobile: row.user_mobile || null,
      user: {
        name: row.user_name || null,
        mobile: row.user_mobile || null,
      },
      // Format all price fields
      service_total: Number(row.service_total || 0),
      serviceTotal: Number(row.service_total || 0),
      pickup_charge: Number(row.pickup_charge || 0),
      pickupCharge: Number(row.pickup_charge || 0),
      emergency_charge: Number(row.emergency_charge || 0),
      emergencyCharge: Number(row.emergency_charge || 0),
      discount_amount: Number(row.discount_amount || 0),
      discountAmount: Number(row.discount_amount || 0),
      tax_amount: Number(row.tax_amount || 0),
      taxAmount: Number(row.tax_amount || 0),
      total_amount: Number(row.total_amount || 0),
      totalAmount: Number(row.total_amount || 0),
      payment_amount: row.payment_amount ? Number(row.payment_amount) : null,
      paymentAmount: row.payment_amount ? Number(row.payment_amount) : null,
      platform_fee_amount: row.platform_fee_amount ? Number(row.platform_fee_amount) : null,
      platformFeeAmount: row.platform_fee_amount ? Number(row.platform_fee_amount) : null,
      vendor_net_amount: row.vendor_net_amount ? Number(row.vendor_net_amount) : null,
      vendorNetAmount: row.vendor_net_amount ? Number(row.vendor_net_amount) : null,
    }));

    await attachServicesToBookings(rows);

    return ApiResponse.paginated(res, rows, { total: result.total, page, limit });
  } catch (error) {
    if (error.statusCode === 404 && error.message.includes('Workshop not registered')) {
      return ApiResponse.paginated(res, [], { total: 0, page: 1, limit: 10 });
    }
    next(error);
  }
});

// ─── Get single booking ────────────────────────────────────────

router.get('/bookings/:id', async (req, res, next) => {
  try {
    const booking = await bookingRepo.findById(req.params.id);
    if (!booking) throw new AppError('Booking not found', 404);

    const mappedBooking = {
      ...booking,
      pickupAddress: booking.pickup_address || null,
      payment_method: booking.payment_method || null,
      user_name: booking.user_name || null,
      user_mobile: booking.user_mobile || null,
      user: {
        name: booking.user_name || null,
        mobile: booking.user_mobile || null,
      },
      // Format all price fields
      service_total: Number(booking.service_total || 0),
      serviceTotal: Number(booking.service_total || 0),
      pickup_charge: Number(booking.pickup_charge || 0),
      pickupCharge: Number(booking.pickup_charge || 0),
      emergency_charge: Number(booking.emergency_charge || 0),
      emergencyCharge: Number(booking.emergency_charge || 0),
      discount_amount: Number(booking.discount_amount || 0),
      discountAmount: Number(booking.discount_amount || 0),
      tax_amount: Number(booking.tax_amount || 0),
      taxAmount: Number(booking.tax_amount || 0),
      total_amount: Number(booking.total_amount || 0),
      totalAmount: Number(booking.total_amount || 0),
      payment_amount: booking.payment_amount ? Number(booking.payment_amount) : null,
      paymentAmount: booking.payment_amount ? Number(booking.payment_amount) : null,
      platform_fee_amount: booking.platform_fee_amount ? Number(booking.platform_fee_amount) : null,
      platformFeeAmount: booking.platform_fee_amount ? Number(booking.platform_fee_amount) : null,
      vendor_net_amount: booking.vendor_net_amount ? Number(booking.vendor_net_amount) : null,
      vendorNetAmount: booking.vendor_net_amount ? Number(booking.vendor_net_amount) : null,
    };

    const bookingsList = [mappedBooking];
    await attachServicesToBookings(bookingsList);

    return ApiResponse.success(res, bookingsList[0]);
  } catch (error) {
    next(error);
  }
});

// ─── Accept booking ─────────────────────────────────────────────
// Triggers Notification #1

router.put('/bookings/:id/accept', async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);

    // Existing booking service handles status transition
    await bookingService.acceptBooking(req.params.id, workshop.id, req.user.id);

    // Notification #1: fire-and-forget so response is not delayed
    notifyBookingConfirmed(req.params.id).catch(e =>
      console.error('[notify] bookingConfirmed failed:', e.message)
    );

    return ApiResponse.success(res, { bookingId: req.params.id }, 'Booking accepted');
  } catch (error) {
    next(error);
  }
});

// ─── Reject booking ─────────────────────────────────────────────
// No notification sent on rejection  

router.put('/bookings/:id/reject', validate(rejectBookingSchema), async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    await bookingService.rejectBooking(
      req.params.id,
      workshop.id,
      req.user.id,
      req.body.reason
    );
    return ApiResponse.success(res, null, 'Booking rejected');
  } catch (error) {
    next(error);
  }
});

// ─── Update status (general) ────────────────────────────────────

const { BOOKING_STATUS } = require('../../shared/constants/bookingStatus');

const normalizeStatusMiddleware = (req, res, next) => {
  if (req.body && typeof req.body.status === 'string') {
    const s = req.body.status.toLowerCase().trim().replace(/_/g, ' ');
    if (s === 'in progress' || s === 'in progreess' || s === 'in_progress') {
      req.body.status = BOOKING_STATUS.IN_PROGRESS;
    } else if (s === 'work completed' || s === 'work complate' || s === 'work_completed') {
      req.body.status = BOOKING_STATUS.WORK_COMPLETED;
    } else if (s === 'delivered') {
      req.body.status = BOOKING_STATUS.DELIVERED;
    } else if (s === 'pending') {
      req.body.status = BOOKING_STATUS.PENDING;
    } else if (s === 'accepted') {
      req.body.status = BOOKING_STATUS.ACCEPTED;
    } else if (s === 'payment pending' || s === 'payment_pending') {
      req.body.status = BOOKING_STATUS.PAYMENT_PENDING;
    } else if (s === 'cancelled') {
      req.body.status = BOOKING_STATUS.CANCELLED;
    }
  }
  next();
};

router.put(
  '/bookings/:id/status',
  normalizeStatusMiddleware,
  validate(updateStatusSchema),
  async (req, res, next) => {
    try {
      const workshop = await getWorkshop(req.user.id);
      await bookingService.updateBookingStatus(
        req.params.id,
        workshop.id,
        req.body.status,
        req.user.id,
        req.body.notes
      );
      return ApiResponse.success(res, null, 'Booking status updated');
    } catch (error) {
      next(error);
    }
  }
);

module.exports = router;