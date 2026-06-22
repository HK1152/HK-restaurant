// booking.controller.js
'use strict';

const bookingService = require('./booking.service');
const ApiResponse = require('../../shared/utils/response.util');
const { query } = require('../../config/database');

const toNumber = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const resolveItemType = (row) => row.item_type || (row.workshop_product_id ? 'accessory' : 'service');

const toPositiveAmount = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const buildCompactBookingHistoryItem = async (booking) => {
  const servicesResult = await query(
    `SELECT
        bs.item_type,
        bs.workshop_service_id,
        bs.service_id,
        bs.workshop_product_id,
        bs.product_id,
        COALESCE(bs.item_name, bs.service_name, s.name, s_ws.name, s_ws_from_service_id.name, wp.name) AS item_name,
        COALESCE(bs.category, s.category, s_ws.category, s_ws_from_service_id.category, c.name, s2.name) AS category,
        COALESCE(bs.brand, wp.brand) AS brand,
        COALESCE(bs.image_url, wp.media->>'thumbnail', wp.media->'images'->>0) AS image_url,
        COALESCE(bs.quantity, 1) AS quantity,
        bs.price,
        ws.price AS workshop_service_price,
        ws_from_service_id.price AS workshop_service_price_from_service_id,
        s.base_price AS service_base_price,
        wp.selling_price AS product_price,
        bs.line_total
      FROM booking_services bs
      LEFT JOIN services s ON s.id = bs.service_id
      LEFT JOIN workshop_services ws ON ws.id = bs.workshop_service_id
      LEFT JOIN services s_ws ON s_ws.id = ws.service_id
      LEFT JOIN workshop_services ws_from_service_id ON ws_from_service_id.id = bs.service_id
      LEFT JOIN services s_ws_from_service_id ON s_ws_from_service_id.id = ws_from_service_id.service_id
      LEFT JOIN vendor_accessories wp ON wp.id = bs.workshop_product_id
      LEFT JOIN accessory_categories c ON c.id = wp.category_id
      LEFT JOIN accessory_subcategories s2 ON s2.id = wp.subcategory_id
      WHERE bs.booking_id = $1
      ORDER BY bs.created_at ASC`,
    [booking.id]
  );

  const allItems = servicesResult.rows.map((row) => {
    const itemType = resolveItemType(row);
    const id = itemType === 'accessory'
      ? (row.product_id || row.workshop_product_id || null)
      : (row.workshop_service_id || row.service_id || null);

    const quantity = Math.max(1, toNumber(row.quantity));
    const effectivePrice = itemType === 'accessory'
      ? (toPositiveAmount(row.price) || toPositiveAmount(row.product_price))
      : (
        toPositiveAmount(row.price)
        || toPositiveAmount(row.workshop_service_price)
        || toPositiveAmount(row.workshop_service_price_from_service_id)
        || toPositiveAmount(row.service_base_price)
      );

    const lineTotal = toPositiveAmount(row.line_total) || toNumber((effectivePrice * quantity).toFixed(2));

    return {
      itemType,
      id,
      name: row.item_name || null,
      category: row.category || null,
      brand: row.brand || null,
      imageUrl: row.image_url || null,
      quantity,
      price: effectivePrice,
      totalAmount: lineTotal,
    };
  });

  const bookingType = booking.booking_type === 'accessory' ? 'accessory' : 'service';
  const items = allItems.filter((item) => item.itemType === bookingType);
  const services = bookingType === 'service' ? items : [];
  const accessories = bookingType === 'accessory' ? items : [];

  const computedItemsTotal = toNumber(items.reduce((sum, item) => sum + toNumber(item.totalAmount), 0).toFixed(2));
  const bookingTotalAmount = toPositiveAmount(booking.total_amount) || computedItemsTotal;

  const basePayload = {
    bookingId: booking.booking_no,
    bookingType,
    status: booking.status,
    serviceType: booking.service_type,
    scheduledAt: booking.scheduled_at,
    createdAt: booking.created_at,
    pickupAddress: booking.pickup_address || null,
    pickup_address: booking.pickup_address || null,
    payment_method: booking.payment_method || null,
    user: {
      name: booking.user_name || null,
      mobile: booking.user_mobile || null,
    },
    user_name: booking.user_name || null,
    user_mobile: booking.user_mobile || null,
    totalAmount: bookingTotalAmount,
    workshop: {
      workshopId: booking.workshop_id || null,
      name: booking.workshop_name || null,
      address: booking.workshop_address || null,
      city: booking.workshop_city || null,
      imageUrl: booking.workshop_image_url || null,
    },
  };

  if (bookingType === 'service') {
    return {
      ...basePayload,
      services,
    };
  }

  return {
    ...basePayload,
    accessories,
  };
};

const buildCreateBookingResponse = async (booking, requestBody = {}) => {
  const bookingResult = await query(
    `SELECT
        b.id,
        b.booking_no,
        b.booking_type,
        b.status,
        b.service_type,
        b.pickup_address,
        b.pickup_latitude,
        b.pickup_longitude,
        b.service_total,
        b.pickup_charge,
        b.emergency_charge,
        b.tax_amount,
        b.discount_amount,
        b.total_amount,
        b.applied_platform_fee,
        b.applied_dynamic_charges,
        b.total_dynamic_charges,
        b.applied_gst_amount,
        b.created_at,
        c.code AS coupon_code,
        v.id AS vehicle_id,
        v.brand AS vehicle_brand,
        v.model AS vehicle_model,
        v.registration_no,
        w.id AS workshop_id,
        w.name AS workshop_name,
        wu.mobile AS workshop_phone,
        w.address AS workshop_address,
        w.city AS workshop_city,
        w.state AS workshop_state,
        p.payment_method,
        p.status AS payment_status
      FROM bookings b
      LEFT JOIN coupons c ON c.id = b.coupon_id
      LEFT JOIN vehicles v ON v.id = b.vehicle_id
      LEFT JOIN workshops w ON w.id = b.workshop_id
      LEFT JOIN users wu ON wu.id = w.owner_id
      LEFT JOIN LATERAL (
        SELECT payment_method, status
        FROM payments
        WHERE booking_id = b.id
        ORDER BY created_at DESC
        LIMIT 1
      ) p ON true
      WHERE b.id = $1`,
    [booking.id]
  );

  const bookingRow = bookingResult.rows[0] || booking;

  const servicesResult = await query(
    `SELECT
        bs.item_type,
        bs.service_id,
        bs.workshop_product_id,
        bs.product_id,
        COALESCE(bs.item_name, bs.service_name, s.name) AS service_name,
        bs.item_name,
        bs.category,
        bs.brand,
        bs.description,
        bs.image_url,
        bs.specs,
        COALESCE(bs.quantity, 1) AS quantity,
        COALESCE(bs.price, 0) AS price,
        COALESCE(bs.original_price, s.base_price, bs.price, 0) AS original_price,
        COALESCE(bs.gst_percent, 0) AS gst_percent,
        COALESCE(bs.gst_included, false) AS gst_included,
        COALESCE(bs.tax_amount, 0) AS tax_amount,
        COALESCE(bs.line_total, bs.price * COALESCE(bs.quantity, 1), 0) AS line_total
      FROM booking_services bs
      LEFT JOIN services s ON s.id = bs.service_id
      WHERE bs.booking_id = $1
      ORDER BY bs.created_at ASC`,
    [booking.id]
  );

  const items = servicesResult.rows.map((row) => ({
    itemType: row.item_type || 'service',
    serviceId: row.service_id,
    productId: row.product_id || row.workshop_product_id || null,
    workshopProductId: row.workshop_product_id || null,
    workshopServiceId: row.workshop_service_id || null,
    name: row.item_name || row.service_name,
    category: row.category || null,
    brand: row.brand || null,
    description: row.description || null,
    imageUrl: row.image_url || null,
    specs: row.specs || null,
    quantity: toNumber(row.quantity),
    price: toNumber(row.price),
    originalPrice: toNumber(row.original_price),
    gstPercent: toNumber(row.gst_percent),
    gstIncluded: Boolean(row.gst_included),
    taxAmount: toNumber(row.tax_amount),
    lineTotal: toNumber(row.line_total),
    totalAmount: toNumber(row.line_total),
  }));

  const workshopAddress = [
    bookingRow.workshop_address,
    bookingRow.workshop_city,
    bookingRow.workshop_state,
  ].filter(Boolean).join(', ');

  return {
    bookingId: bookingRow.booking_no,
    bookingType: bookingRow.booking_type || requestBody.bookingType || 'service',
    bookingStatus: bookingRow.status,
    serviceType: bookingRow.service_type,
    payment_method: bookingRow.payment_method || requestBody.payment_method || null,
    paymentStatus: bookingRow.payment_status || 'pending',
    vehicle: {
      vehicleId: bookingRow.vehicle_id,
      name: [bookingRow.vehicle_brand, bookingRow.vehicle_model].filter(Boolean).join(' ').trim() || null,
      registrationNumber: bookingRow.registration_no || null,
    },
    workshop: {
      workshopId: bookingRow.workshop_id || null,
      name: bookingRow.workshop_name || null,
      phone: bookingRow.workshop_phone || null,
      address: workshopAddress || null,
    },
    items,
    // Only include `services` array for service bookings to avoid duplicate payloads for accessories
    ...((bookingRow.booking_type || requestBody.bookingType || 'service') === 'service' ? { services: items } : {}),
    pickupDetails: {
      address: bookingRow.pickup_address || null,
      latitude: bookingRow.pickup_latitude == null ? null : toNumber(bookingRow.pickup_latitude),
      longitude: bookingRow.pickup_longitude == null ? null : toNumber(bookingRow.pickup_longitude),
    },
    billSummary: {
      itemTotal: toNumber(bookingRow.service_total),
      platformFee: toNumber(bookingRow.applied_platform_fee),
      deliveryFee: toNumber(bookingRow.pickup_charge) + toNumber(bookingRow.emergency_charge),
      dynamicCharges: toNumber(bookingRow.total_dynamic_charges),
      gst: toNumber(bookingRow.applied_gst_amount ?? bookingRow.tax_amount),
      discount: toNumber(bookingRow.discount_amount),
      couponCode: bookingRow.coupon_code || requestBody.couponCode || null,
      totalAmount: toNumber(bookingRow.total_amount),
      currency: 'INR',
    },
    createdAt: bookingRow.created_at,
  };
};

const create = async (req, res, next) => {
  try {
    // Normalize incoming items: support unified `id` while keeping legacy keys
    const body = { ...req.body };
    const bookingType = (body.bookingType || 'service');
    const normalizedPaymentMethod = body.payment_method || null;
    if (normalizedPaymentMethod) {
      body.payment_method = normalizedPaymentMethod;
    }
    body.services = (body.services || []).map((it) => {
      const item = { ...it };
      if (item.id) {
        if (bookingType === 'accessory') {
          if (!item.workshopProductId && !item.productId) item.workshopProductId = item.id;
        } else {
          if (!item.workshopServiceId && !item.serviceId) item.workshopServiceId = item.id;
        }
      }
      return item;
    });

    const booking = await bookingService.createBooking(req.user.id, body);
    const responseData = await buildCreateBookingResponse(booking, body);
    return res.status(201).json({
      success: true,
      statusCode: 201,
      message: 'Booking created successfully',
      data: responseData,
    });
  } catch (err) { next(err); }
};

const quote = async (req, res, next) => {
  try {
    // Normalize incoming items for unified `id` support
    const body = { ...req.body };
    const bookingType = (body.bookingType || 'service');
    body.services = (body.services || []).map((it) => {
      const item = { ...it };
      if (item.id) {
        if (bookingType === 'accessory') {
          if (!item.workshopProductId && !item.productId) item.workshopProductId = item.id;
        } else {
          if (!item.workshopServiceId && !item.serviceId) item.workshopServiceId = item.id;
        }
      }
      return item;
    });

    const data = await bookingService.quoteBooking(req.user.id, body);

    const priced = data.pricedItems || data.items || [];
    const items = priced.map((row) => ({
      itemType: row.itemType || 'service',
      serviceId: row.serviceId || null,
      productId: row.productId || row.workshopProductId || null,
      workshopProductId: row.workshopProductId || null,
      workshopServiceId: row.workshopServiceId || null,
      name: row.itemName || null,
      category: row.category || null,
      brand: row.brand || null,
      description: row.description || null,
      imageUrl: row.imageUrl || null,
      specs: row.specs || null,
      quantity: toNumber(row.quantity),
      price: toNumber(row.price),
      originalPrice: toNumber(row.originalPrice || row.unitGrossPrice),
      gstPercent: toNumber(row.gstPercent),
      gstIncluded: Boolean(row.gstIncluded),
      taxAmount: toNumber(row.taxAmount),
      lineTotal: toNumber(row.lineTotal),
      totalAmount: toNumber(row.lineTotal),
    }));

    const response = Object.assign({}, data, { items, services: items });
    return ApiResponse.success(res, response, 'Pricing calculated successfully');
  } catch (err) { next(err); }
};

const list = async (req, res, next) => {
  try {
    const q = { ...req.query };
    delete q.status;
    delete q.onlyDone;
    const result = await bookingService.getUserBookings(req.user.id, q);
    return ApiResponse.paginated(res, result.rows, {
      total: result.total, page: req.query.page || 1, limit: req.query.limit || 10,
    });
  } catch (err) { next(err); }
};

const history = async (req, res, next) => {
  try {
    const q = { ...req.query };
    delete q.status;
    delete q.onlyDone;
    const rows = await bookingService.getBookingHistory(req.user.id, q);
    const compactRows = await Promise.all((rows || []).map((booking) => buildCompactBookingHistoryItem(booking)));
    return ApiResponse.success(res, compactRows);
  } catch (err) { next(err); }
};

const getOne = async (req, res, next) => {
  try {
    const booking = await bookingService.getBooking(req.params.id, req.user.id, req.user.role);
    const responseData = await buildCreateBookingResponse(booking);
    return ApiResponse.success(res, responseData);
  } catch (err) { next(err); }
};

const cancel = async (req, res, next) => {
  try {
    await bookingService.cancelBooking(req.params.id, req.user.id, req.body.reason);
    return ApiResponse.success(res, null, 'Booking cancelled');
  } catch (err) { next(err); }
};

const getDriverLocation = async (req, res, next) => {
  try {
    const data = await bookingService.getDriverLocation(req.params.id, req.user.id, req.user.role);
    return ApiResponse.success(res, data);
  } catch (err) { next(err); }
};

const getTracking = async (req, res, next) => {
  try {
    const data = await bookingService.getTracking(req.params.id, req.user.id, req.user.role);
    return ApiResponse.success(res, data);
  } catch (err) { next(err); }
};
 
module.exports = { create, quote, list, history, getOne, cancel, getDriverLocation, getTracking };
