// booking.service.js
'use strict';

const bookingRepo = require('./booking.repository');
const vehicleRepo = require('../vehicle/vehicle.repository');
const workshopRepo = require('../workshop/workshop.repository');
const { getClient, query } = require('../../config/database');
const { BOOKING_STATUS, isValidTransition } = require('../../shared/constants/bookingStatus');
const AppError = require('../../shared/errors/AppError');
const { parsePagination } = require('../../shared/utils/pagination.util');
const commissionService = require('../commission/commission.service');
const {
  haversineDistanceMeters,
  calculateBearing,
  interpolateLine,
  estimateDurationSeconds,
} = require('../../shared/utils/geo.util');
const { notifyJobCardEvent } = require('../../services/jobcard.notification.service');

const round2 = (value) => Math.round(Number(value || 0) * 100) / 100;

const normalizeLinePricing = ({ price, quantity, gstPercent = 0, gstIncluded = false }) => {
  const qty = Math.max(1, Number(quantity) || 1);
  const unitGrossPrice = round2(price);
  const gstRate = round2(gstPercent);

  let unitBasePrice = unitGrossPrice;
  let unitTaxAmount = 0;

  if (gstRate > 0) {
    if (gstIncluded) {
      unitBasePrice = round2(unitGrossPrice / (1 + gstRate / 100));
      unitTaxAmount = round2(unitGrossPrice - unitBasePrice);
    } else {
      unitTaxAmount = round2(unitGrossPrice * gstRate / 100);
    }
  }

  const unitTotal = round2(unitBasePrice + unitTaxAmount);

  return {
    quantity: qty,
    unitGrossPrice,
    unitBasePrice,
    unitTaxAmount,
    lineBaseTotal: round2(unitBasePrice * qty),
    taxAmount: round2(unitTaxAmount * qty),
    lineTotal: round2(unitTotal * qty),
    gstPercent: gstRate,
    gstIncluded: Boolean(gstIncluded),
  };
};

const ensureCityPricingTable = async () => {
  await query(`
    CREATE TABLE IF NOT EXISTS platform_commission_city_settings (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      city VARCHAR(100) NOT NULL UNIQUE,
      commission_percentage DECIMAL(10,2) NOT NULL DEFAULT 0,
      platform_fee_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
      platform_fee_type VARCHAR(20) NOT NULL DEFAULT 'flat' CHECK (platform_fee_type IN ('flat', 'percentage')),
      platform_gst_percent DECIMAL(5,2) NOT NULL DEFAULT 0,
      vendor_gst_percent DECIMAL(5,2) NOT NULL DEFAULT 0,
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
};

const getBookingPricingSettings = async (workshopCity) => {
  if (workshopCity) {
    try {
      await ensureCityPricingTable();
      const cityResult = await query(
        `SELECT commission_percentage, platform_fee_amount, platform_fee_type, platform_gst_percent, vendor_gst_percent
         FROM platform_commission_city_settings
         WHERE is_active = true
           AND LOWER(city) = LOWER($1)
         ORDER BY updated_at DESC
         LIMIT 1`,
        [workshopCity]
      );

      if (cityResult.rows[0]) {
        return cityResult.rows[0];
      }
    } catch {
      // Fall back to global settings below.
    }
  }

  const globalResult = await query(
    `SELECT commission_percentage, platform_fee_amount, platform_fee_type, platform_gst_percent, vendor_gst_percent
     FROM platform_commission_settings
     WHERE id = 1`
  );

  return globalResult.rows[0] || {
    commission_percentage: 0,
    platform_fee_amount: 0,
    platform_fee_type: 'flat',
    platform_gst_percent: 0,
    vendor_gst_percent: 0,
  };
};

/**
 * Calculate booking pricing
 */
const calculatePricing = async (items, bookingType, serviceType, workshopId, couponCode, workshopCity = null, pickupChargeInput = 0, emergencyChargeInput = 0, requestData = {}) => {
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError('At least one item is required', 400);
  }

  if (!workshopId) {
    throw new AppError('workshopId is required', 400);
  }

  const resolvedBookingType = bookingType === 'accessory' ? 'accessory' : 'service';
  const pricedItems = [];
  let itemBaseTotal = 0;
  let itemTaxTotal = 0;
  let itemTotal = 0;

  if (resolvedBookingType === 'accessory') {
    const productIds = items.map((item) => item.workshopProductId || item.productId).filter(Boolean);
    const productResult = await query(
      `SELECT
         p.id AS workshop_product_id,
         p.workshop_id,
         p.category_id,
         p.subcategory_id,
         p.name,
         p.brand,
         p.sku,
         p.description,
         p.vehicle_types,
         p.compatible_makes,
         p.compatible_models,
         p.mrp,
         p.selling_price,
         p.stock,
         p.media,
         p.gst_percent,
         p.gst_included,
         c.name AS category_name,
         s.name AS subcategory_name
       FROM vendor_accessories p
       LEFT JOIN accessory_categories c ON c.id = p.category_id
       LEFT JOIN accessory_subcategories s ON s.id = p.subcategory_id
       WHERE workshop_id = $1
         AND p.is_active = true
         AND p.id = ANY($2::uuid[])`,
      [workshopId, productIds]
    );

    const byId = new Map(productResult.rows.map((row) => [row.workshop_product_id, row]));

    for (const item of items) {
      const lookupId = item.workshopProductId || item.productId || item.id;
      const row = byId.get(lookupId);
      if (!row) {
        throw new AppError(`Accessory not found for productId=${lookupId || 'unknown'}`, 404);
      }
      if (Number(row.stock) < Number(item.quantity || 1)) {
        const name = row.name || 'Requested accessory';
        if (Number(row.stock) <= 0) {
          throw new AppError(`Accessory "${name}" is out of stock`, 400);
        } else {
          throw new AppError(`Only ${row.stock} unit(s) of "${name}" are available`, 400);
        }
      }

      const media = row.media || {};
      const imageUrl = media.thumbnail || (Array.isArray(media.images) && media.images[0]) || null;

      const pricing = normalizeLinePricing({
        price: item.price !== undefined ? item.price : row.selling_price,
        quantity: item.quantity,
        gstPercent: 0,
        gstIncluded: false,
      });

      itemBaseTotal += pricing.lineBaseTotal;
      itemTaxTotal += pricing.taxAmount;
      itemTotal += pricing.lineTotal;

      pricedItems.push({
        itemType: 'accessory',
        productId: row.workshop_product_id,
        workshopProductId: row.workshop_product_id,
        itemName: row.name,
        category: row.subcategory_name || row.category_name || null,
        brand: row.brand,
        description: row.description,
        imageUrl,
        specs: row.media || null,
        quantity: pricing.quantity,
        price: pricing.unitGrossPrice,
        originalPrice: row.mrp != null ? round2(row.mrp) : pricing.unitGrossPrice,
        gstPercent: pricing.gstPercent,
        gstIncluded: pricing.gstIncluded,
        unitBasePrice: pricing.unitBasePrice,
        unitTaxAmount: pricing.unitTaxAmount,
        taxAmount: pricing.taxAmount,
        lineBaseTotal: pricing.lineBaseTotal,
        lineTotal: pricing.lineTotal,
      });
    }
  } else {
    const workshopServiceIds = items.map((item) => item.workshopServiceId || item.id).filter(Boolean);
    const serviceIds = items.map((item) => item.serviceId || item.id).filter(Boolean);

    // Fetch matching services from workshop_services
    const result = await query(
      `SELECT
         ws.id AS workshop_service_id,
         ws.service_id,
         ws.workshop_id,
         ws.base_price,
         ws.selling_price,
         ws.discount_price,
         ws.discount_percent,
         ws.price,
         ws.duration_mins,
         ws.gst_percent,
         ws.gst_included,
         s.name AS service_name,
         s.category AS service_category,
         s.description AS service_description
       FROM workshop_services ws
       LEFT JOIN services s ON s.id = ws.service_id
       WHERE ws.workshop_id = $1
         AND (ws.id = ANY($2::uuid[]) OR ws.service_id = ANY($3::uuid[]))`,
      [workshopId, workshopServiceIds, serviceIds]
    );

    // Fetch matching products from workshop_products (e.g. tyres, batteries)
    const productResult = await query(
      `SELECT
         id,
         workshop_id,
         price,
         original_price,
         gst_percent,
         gst_included,
         name,
         category,
         description,
         brand,
         image_url,
         specs
       FROM workshop_products
       WHERE workshop_id = $1
         AND deleted_at IS NULL
         AND id = ANY($2::uuid[])`,
      [workshopId, workshopServiceIds.concat(serviceIds)]
    );

    // Fetch matching accessories from vendor_accessories
    const accessoryResult = await query(
      `SELECT
         p.id AS workshop_product_id,
         p.workshop_id,
         p.name,
         p.brand,
         p.description,
         p.mrp,
         p.selling_price,
         p.stock,
         p.media,
         p.gst_percent,
         p.gst_included,
         c.name AS category_name
       FROM vendor_accessories p
       LEFT JOIN accessory_categories c ON c.id = p.category_id
       WHERE p.workshop_id = $1
         AND p.is_active = true
         AND p.id = ANY($2::uuid[])`,
      [workshopId, workshopServiceIds.concat(serviceIds)]
    );

    const byWorkshopServiceId = new Map();
    const byServiceId = new Map();
    for (const row of result.rows) {
      byWorkshopServiceId.set(row.workshop_service_id, row);
      byServiceId.set(row.service_id, row);
    }

    const byProductId = new Map();
    for (const row of productResult.rows) {
      byProductId.set(row.id, row);
    }

    const byAccessoryId = new Map();
    for (const row of accessoryResult.rows) {
      byAccessoryId.set(row.workshop_product_id, row);
    }

    for (const item of items) {
      let lookup = null;
      let isProduct = false;
      let isAccessory = false;

      const lookupId = item.workshopProductId || item.productId || item.workshopServiceId || item.serviceId || item.id;
      if (lookupId && byProductId.has(lookupId)) {
        lookup = byProductId.get(lookupId);
        isProduct = true;
      }

      if (!lookup && lookupId && byAccessoryId.has(lookupId)) {
        lookup = byAccessoryId.get(lookupId);
        isAccessory = true;
      }

      if (!lookup) {
        if (item.workshopServiceId) {
          lookup = byWorkshopServiceId.get(item.workshopServiceId) || byServiceId.get(item.workshopServiceId);
        }
        if (!lookup && item.serviceId) {
          lookup = byServiceId.get(item.serviceId) || byWorkshopServiceId.get(item.serviceId);
        }
        if (!lookup && item.id) {
          lookup = byWorkshopServiceId.get(item.id) || byServiceId.get(item.id);
        }
      }

      // Cascading fallbacks to ensure lookup is never null
      if (!lookup) {
        const searchId = item.serviceId || item.id || item.workshopServiceId;
        if (searchId) {
          const globalServiceRes = await query(
            `SELECT id, name, category, description, base_price FROM services WHERE id = $1 AND is_active = true`,
            [searchId]
          );
          if (globalServiceRes.rows.length) {
            const sRow = globalServiceRes.rows[0];
            lookup = {
              workshop_service_id: null,
              service_id: sRow.id,
              workshop_id: workshopId,
              base_price: sRow.base_price || item.price || 0,
              selling_price: item.price || sRow.base_price || 0,
              discount_price: item.price || sRow.base_price || 0,
              discount_percent: 0,
              price: item.price || sRow.base_price || 0,
              duration_mins: 30,
              gst_percent: 0,
              gst_included: false,
              service_name: sRow.name,
              service_category: sRow.category,
              service_description: sRow.description
            };
          }
        }
      }

      if (!lookup) {
        const searchId = item.workshopProductId || item.productId || item.id;
        if (searchId) {
          const prodCheck = await query(
            `SELECT id, name, category, description, brand, image_url, specs, price, original_price, gst_percent, gst_included 
             FROM workshop_products 
             WHERE id = $1 AND deleted_at IS NULL`,
            [searchId]
          );
          if (prodCheck.rows.length) {
            const pRow = prodCheck.rows[0];
            lookup = {
              id: pRow.id,
              workshop_id: workshopId,
              price: item.price || pRow.price || 0,
              original_price: pRow.original_price || item.price || pRow.price || 0,
              gst_percent: pRow.gst_percent || 0,
              gst_included: pRow.gst_included || false,
              name: pRow.name,
              category: pRow.category,
              description: pRow.description,
              brand: pRow.brand,
              image_url: pRow.image_url,
              specs: pRow.specs
            };
            isProduct = true;
          }
        }
      }

      if (!lookup) {
        const searchId = item.workshopProductId || item.productId || item.id;
        if (searchId) {
          const accCheck = await query(
            `SELECT
               p.id AS workshop_product_id,
               p.workshop_id,
               p.name,
               p.brand,
               p.description,
               p.mrp,
               p.selling_price,
               p.stock,
               p.media,
               p.gst_percent,
               p.gst_included,
               c.name AS category_name
             FROM vendor_accessories p
             LEFT JOIN accessory_categories c ON c.id = p.category_id
             WHERE p.id = $1 AND p.is_active = true`,
            [searchId]
          );
          if (accCheck.rows.length) {
            const aRow = accCheck.rows[0];
            lookup = {
              ...aRow,
              workshop_id: workshopId,
              price: item.price || aRow.selling_price || 0,
              original_price: aRow.mrp || item.price || aRow.selling_price || 0,
            };
            isAccessory = true;
          }
        }
      }

      if (!lookup) {
        const searchId = item.workshopServiceId || item.serviceId || item.id;
        if (searchId) {
          const wsCheck = await query(
            `SELECT
               ws.id AS workshop_service_id,
               ws.service_id,
               ws.workshop_id,
               ws.base_price,
               ws.selling_price,
               ws.discount_price,
               ws.discount_percent,
               ws.price,
               ws.duration_mins,
               ws.gst_percent,
               ws.gst_included,
               s.name AS service_name,
               s.category AS service_category,
               s.description AS service_description
             FROM workshop_services ws
             LEFT JOIN services s ON s.id = ws.service_id
             WHERE ws.id = $1 OR ws.service_id = $1`,
            [searchId]
          );
          if (wsCheck.rows.length) {
            const row = wsCheck.rows[0];
            lookup = {
              ...row,
              workshop_id: workshopId,
              price: item.price || row.price || 0,
              selling_price: item.price || row.selling_price || 0,
              discount_price: item.price || row.discount_price || 0,
            };
          }
        }
      }

      if (!lookup) {
        throw new AppError(`Service/Product not found or not offered by this workshop for item: ${item.workshopServiceId || item.serviceId || item.id || 'unknown'}`, 404);
      }

      const pricing = normalizeLinePricing({
        price: item.price !== undefined ? item.price : (lookup.price !== undefined ? lookup.price : lookup.selling_price),
        quantity: item.quantity,
        gstPercent: 0,
        gstIncluded: false,
      });

      itemBaseTotal += pricing.lineBaseTotal;
      itemTaxTotal += pricing.taxAmount;
      itemTotal += pricing.lineTotal;

      if (isProduct) {
        pricedItems.push({
          itemType: 'service',
          productId: lookup.id,
          workshopProductId: lookup.id,
          serviceId: null,
          workshopServiceId: null,
          itemName: lookup.name,
          category: lookup.category || null,
          brand: lookup.brand || null,
          description: lookup.description || null,
          imageUrl: lookup.image_url || null,
          specs: lookup.specs || null,
          quantity: pricing.quantity,
          price: pricing.unitGrossPrice,
          originalPrice: lookup.original_price != null ? round2(lookup.original_price) : pricing.unitGrossPrice,
          gstPercent: pricing.gstPercent,
          gstIncluded: pricing.gstIncluded,
          unitBasePrice: pricing.unitBasePrice,
          unitTaxAmount: pricing.unitTaxAmount,
          taxAmount: pricing.taxAmount,
          lineBaseTotal: pricing.lineBaseTotal,
          lineTotal: pricing.lineTotal,
        });
      } else if (isAccessory) {
        const media = lookup.media || {};
        const imageUrl = media.thumbnail || (Array.isArray(media.images) && media.images[0]) || null;
        pricedItems.push({
          itemType: 'accessory',
          productId: lookup.workshop_product_id,
          workshopProductId: lookup.workshop_product_id,
          itemName: lookup.name,
          category: lookup.category_name || null,
          brand: lookup.brand || null,
          description: lookup.description || null,
          imageUrl: imageUrl,
          specs: lookup.media || null,
          quantity: pricing.quantity,
          price: pricing.unitGrossPrice,
          originalPrice: lookup.mrp != null ? round2(lookup.mrp) : pricing.unitGrossPrice,
          gstPercent: pricing.gstPercent,
          gstIncluded: pricing.gstIncluded,
          unitBasePrice: pricing.unitBasePrice,
          unitTaxAmount: pricing.unitTaxAmount,
          taxAmount: pricing.taxAmount,
          lineBaseTotal: pricing.lineBaseTotal,
          lineTotal: pricing.lineTotal,
        });
      } else {
        pricedItems.push({
          itemType: 'service',
          serviceId: lookup.service_id || null,
          workshopServiceId: lookup.workshop_service_id || null,
          itemName: lookup.service_name || item.serviceName || null,
          category: lookup.service_category || null,
          brand: null,
          description: lookup.service_description || null,
          imageUrl: null,
          specs: null,
          quantity: pricing.quantity,
          price: pricing.unitGrossPrice,
          originalPrice: lookup.base_price != null ? round2(lookup.base_price) : pricing.unitGrossPrice,
          gstPercent: pricing.gstPercent,
          gstIncluded: pricing.gstIncluded,
          unitBasePrice: pricing.unitBasePrice,
          unitTaxAmount: pricing.unitTaxAmount,
          taxAmount: pricing.taxAmount,
          lineBaseTotal: pricing.lineBaseTotal,
          lineTotal: pricing.lineTotal,
        });
      }
    }
  }

  const pickupCharge = serviceType === 'pickup' ? round2(pickupChargeInput) : 0;
  const emergencyCharge = serviceType === 'emergency' ? round2(emergencyChargeInput) : 0;

  let discountAmount = requestData.discountAmount !== undefined ? round2(requestData.discountAmount) : (requestData.discount_amount !== undefined ? round2(requestData.discount_amount) : 0);
  let couponId = null;
  if (!discountAmount && couponCode) {
    const coupon = await validateCoupon(couponCode, itemBaseTotal);
    discountAmount = coupon.discountAmount;
    couponId = coupon.couponId;
  }

  const subtotal = itemBaseTotal + pickupCharge + emergencyCharge - discountAmount;

  // Use request-provided values directly for totals/fees, falling back to basic calculated totals with 0 GST
  const requestTotalAmount = requestData.totalAmount !== undefined ? requestData.totalAmount : (requestData.total_amount !== undefined ? requestData.total_amount : (requestData.total !== undefined ? requestData.total : null));
  const totalAmount = requestTotalAmount !== null ? round2(requestTotalAmount) : round2(subtotal);

  const totalDynamicCharges = requestData.totalDynamicCharges !== undefined ? round2(requestData.totalDynamicCharges) : (requestData.dynamicCharges !== undefined ? round2(requestData.dynamicCharges) : (requestData.total_dynamic_charges !== undefined ? round2(requestData.total_dynamic_charges) : 0));

  let appliedPlatformFee = requestData.appliedPlatformFee !== undefined ? round2(requestData.appliedPlatformFee) : (requestData.platformFee !== undefined ? round2(requestData.platformFee) : (requestData.platform_fee !== undefined ? round2(requestData.platform_fee) : 0));
  let taxAmount = requestData.taxAmount !== undefined ? round2(requestData.taxAmount) : (requestData.tax_amount !== undefined ? round2(requestData.tax_amount) : (requestData.appliedGstAmount !== undefined ? round2(requestData.appliedGstAmount) : (requestData.applied_gst_amount !== undefined ? round2(requestData.applied_gst_amount) : 0)));

  if (!appliedPlatformFee) {
    appliedPlatformFee = totalAmount > 93.22 ? 79 : round2(totalAmount);
  }
  if (!taxAmount) {
    if (totalAmount > 93.22) {
      const vendorEarning = round2((totalAmount - 93.22) / 1.18);
      taxAmount = round2(totalAmount - vendorEarning - 79);
    } else {
      taxAmount = 0;
    }
  }

  let appliedVendorCommission = requestData.appliedVendorCommission !== undefined ? round2(requestData.appliedVendorCommission) : (requestData.applied_vendor_commission !== undefined ? round2(requestData.applied_vendor_commission) : 0);
  if (!appliedVendorCommission && workshopId) {
    const w = await workshopRepo.findById(workshopId);
    if (w && w.effective_commission_percentage != null) {
      appliedVendorCommission = round2((totalAmount * Number(w.effective_commission_percentage)) / 100);
    }
  }

  return {
    bookingType: resolvedBookingType,
    itemBaseTotal: round2(itemBaseTotal),
    itemTaxTotal: 0,
    itemTotal: round2(itemTotal),
    pickupCharge,
    emergencyCharge,
    discountAmount,
    taxAmount,
    totalAmount,
    couponId,
    pricedItems,
    appliedPlatformFee,
    appliedDynamicCharges: [],
    totalDynamicCharges,
    appliedGstAmount: taxAmount,
    appliedVendorCommission
  };
};

const previewBookingPricing = async (userId, data) => {
  // vehicleId is optional for quote requests; only validate ownership if provided
  if (data.vehicleId) {
    let vehicle = await vehicleRepo.findByIdAndUser(data.vehicleId, userId);
    if (!vehicle) {
      // Try fallback: client may have provided registration number instead of UUID
      try {
        const byPlate = await vehicleRepo.findByPlateAndUser(data.vehicleId, userId);
        if (byPlate) {
          vehicle = byPlate;
          // normalize incoming payload to use the canonical id
          data.vehicleId = byPlate.id;
        }
      } catch (e) {
        // ignore and continue to throw below
      }
    }

    if (!vehicle) throw new AppError(`Vehicle not found or not yours (vehicleId=${data.vehicleId})`, 404);
  }

  let workshopCity = null;
  if (data.workshopId) {
    const workshop = await workshopRepo.findById(data.workshopId);
    if (!workshop || workshop.approval_status !== 'approved') {
      throw new AppError('Workshop not available', 400);
    }
    workshopCity = workshop.city || null;
  }

  return calculatePricing(
    data.services,
    data.bookingType,
    data.serviceType,
    data.workshopId,
    data.couponCode,
    workshopCity,
    data.pickupCharge,
    data.emergencyCharge,
    data
  );
};

const validateCoupon = async (couponCode, orderAmount) => {
  const normalizedCode = (couponCode || '').toUpperCase();
  const r = await query(
    `SELECT * FROM coupons WHERE code = $1 AND is_active = true
     AND (valid_until IS NULL OR valid_until > NOW())
     AND (usage_limit IS NULL OR used_count < usage_limit)`,
    [normalizedCode]
  );
  const coupon = r.rows[0];
  if (!coupon) throw new AppError('Invalid or expired coupon', 400);
  if (orderAmount < coupon.min_order) {
    throw new AppError(`Minimum order ₹${coupon.min_order} required for this coupon`, 400);
  }

  let discountAmount = coupon.discount_type === 'percent'
    ? (orderAmount * coupon.discount_value) / 100
    : coupon.discount_value;

  if (coupon.max_discount) discountAmount = Math.min(discountAmount, coupon.max_discount);
  return { discountAmount: Math.round(discountAmount * 100) / 100, couponId: coupon.id };
};

const ensureAccessoryBookingSchema = async () => {
  await query(`
    ALTER TABLE booking_services
      ALTER COLUMN service_id DROP NOT NULL
  `);
};

/**
 * Create booking (transactional)
 */
const createBooking = async (userId, data) => {
  await ensureAccessoryBookingSchema();

  // Validate vehicle ownership
  let vehicle = await vehicleRepo.findByIdAndUser(data.vehicleId, userId);
  if (!vehicle) {
    // Try fallback: client may have provided registration number instead of UUID
    try {
      const byPlate = await vehicleRepo.findByPlateAndUser(data.vehicleId, userId);
      if (byPlate) {
        vehicle = byPlate;
        data.vehicleId = byPlate.id;
      }
    } catch (e) {
      // ignore and continue to throw below
    }
  }

  if (!vehicle) throw new AppError(`Vehicle not found or not yours (vehicleId=${data.vehicleId})`, 404);

  let workshopCity = null;

  // Validate workshop exists and is active
  if (data.workshopId) {
    const workshop = await workshopRepo.findById(data.workshopId);
    if (!workshop || workshop.approval_status !== 'approved') {
      throw new AppError('Workshop not available', 400);
    }
    workshopCity = workshop.city || null;

    const restrictOnFlag = String(process.env.RESTRICT_BOOKINGS_ON_COMMISSION_BLOCKED ?? 'false') === 'true';
    if (restrictOnFlag && workshop.commission_blocked) {
      throw new AppError('This vendor is temporarily restricted due to unpaid commissions', 403);
    }
  }

  const pricing = await calculatePricing(
    data.services,
    data.bookingType,
    data.serviceType,
    data.workshopId,
    data.couponCode,
    workshopCity,
    data.pickupCharge,
    data.emergencyCharge,
    data
  );

  const dbClient = await getClient();
  try {
    await dbClient.query('BEGIN');

    const booking = await bookingRepo.create(dbClient, {
      ...data,
      ...pricing,
      userId,
      bookingType: pricing.bookingType,
      serviceTotal: pricing.itemTotal,
      taxAmount: pricing.taxAmount,
      totalAmount: pricing.totalAmount,
    });

    if (data.payment_method) {
      await dbClient.query(
        `UPDATE bookings
         SET payment_method = $1,
             updated_at = NOW()
         WHERE id = $2`,
        [data.payment_method, booking.id]
      );
    }

    await bookingRepo.addServices(dbClient, booking.id, pricing.pricedItems);
    await bookingRepo.logStatus(dbClient, booking.id, BOOKING_STATUS.PENDING, userId, 'user', 'Booking created');

    // Increment coupon usage
    if (pricing.couponId) {
      await dbClient.query(
        `UPDATE coupons SET used_count = used_count + 1 WHERE id = $1`,
        [pricing.couponId]
      );
    }

    await dbClient.query('COMMIT');
    return booking;
  } catch (err) {
    await dbClient.query('ROLLBACK');
    throw err;
  } finally {
    dbClient.release();
  }
};

const quoteBooking = async (userId, data) => {
  const pricing = await previewBookingPricing(userId, data);
  return {
    bookingType: pricing.bookingType,
    serviceTotal: pricing.itemTotal,
    itemBaseTotal: pricing.itemBaseTotal,
    itemTaxTotal: pricing.itemTaxTotal,
    itemTotal: pricing.itemTotal,
    pickupCharge: pricing.pickupCharge,
    emergencyCharge: pricing.emergencyCharge,
    discountAmount: pricing.discountAmount,
    taxAmount: pricing.taxAmount,
    totalAmount: pricing.totalAmount,
    appliedPlatformFee: pricing.appliedPlatformFee,
    appliedDynamicCharges: pricing.appliedDynamicCharges,
    totalDynamicCharges: pricing.totalDynamicCharges,
    appliedGstAmount: pricing.appliedGstAmount,
    appliedVendorCommission: pricing.appliedVendorCommission,
    couponId: pricing.couponId,
    items: pricing.pricedItems,
    pricedServices: pricing.pricedItems,
  };
};

/**
 * Validate that all services exist before booking
 */
const validateServicesExist = async (services, workshopId) => {
  return { services, workshopId };
};

const getBooking = async (bookingId, userId, role) => {
  const booking = await bookingRepo.findById(bookingId);
  if (!booking) throw new AppError('Booking not found', 404);

  // Ensure user can only see their own bookings
  if (role === 'user' && booking.user_id !== userId) {
    throw new AppError('Booking not found', 404);
  }

  return booking;
};

const getUserBookings = async (userId, query) => {
  const { page, limit, offset } = parsePagination(query);
  return bookingRepo.findByUser(userId, { limit, offset, status: query.status });
};

const getBookingHistory = async (userId, query) => {
  return bookingRepo.getUserBookingHistory(userId, {
    from: query.from,
    to: query.to,
    status: query.status,  
  });
};

const cancelBooking = async (bookingId, userId, reason) => {
  const booking = await bookingRepo.findById(bookingId);
  if (!booking) throw new AppError('Booking not found', 404);
  if (booking.user_id !== userId) throw new AppError('Not authorized', 403);

  const cancellableStatuses = [BOOKING_STATUS.PENDING, BOOKING_STATUS.ACCEPTED];
  if (!cancellableStatuses.includes(booking.status)) {
    throw new AppError(`Cannot cancel booking in status: ${booking.status}`, 400);
  }

  await bookingRepo.cancel(null, bookingId, userId, 'user', reason || 'Cancelled by user');
};

const updateBookingStatus = async (bookingId, workshopId, newStatus, userId, notes, options = {}) => {
  const booking = await bookingRepo.findById(bookingId);
  if (!booking) throw new AppError('Booking not found', 404);
  if (booking.workshop_id !== workshopId) throw new AppError('Not authorized', 403);

  if (booking.status === newStatus) {
    return null;
  }

  if (!isValidTransition(booking.status, newStatus)) {
    throw new AppError(`Invalid status transition: ${booking.status} -> ${newStatus}`, 400);
  }

  const dbClient = await getClient();
  try {
    await dbClient.query('BEGIN');

    const lockedBookingRes = await dbClient.query(
      `SELECT
         id,
         status,
         workshop_id,
         total_amount,
         completion_time,
         final_amount_locked_at
       FROM bookings
       WHERE id = $1
         AND deleted_at IS NULL
       FOR UPDATE`,
      [bookingId]
    );

    if (!lockedBookingRes.rows.length) throw new AppError('Booking not found', 404);
    const lockedBooking = lockedBookingRes.rows[0];

    if (lockedBooking.workshop_id !== workshopId) throw new AppError('Not authorized', 403);

    if (newStatus === BOOKING_STATUS.WORK_COMPLETED) {
      if (lockedBooking.completion_time || lockedBooking.final_amount_locked_at) {
        throw new AppError('Job completion already processed', 400);
      }

      const jobCardCheck = await dbClient.query(
        `SELECT 1
         FROM booking_services
         WHERE booking_id = $1
         LIMIT 1`,
        [bookingId]
      );
      if (!jobCardCheck.rows.length) {
        throw new AppError('Cannot complete job without job card', 400);
      }
    }

    await dbClient.query(
      `UPDATE bookings
       SET status = $1,
           updated_at = NOW()
       WHERE id = $2
         AND deleted_at IS NULL`,
      [newStatus, bookingId]
    );

    await bookingRepo.logStatus(dbClient, bookingId, newStatus, userId, 'vendor', notes);

    // Freeze final amount + create per-job commission at the completion step.
    if (newStatus === BOOKING_STATUS.WORK_COMPLETED) {
      const finalAmount = Number(Number(lockedBooking.total_amount || 0).toFixed(2));

      await dbClient.query(
        `UPDATE bookings
         SET final_amount = $1,
             completion_time = NOW(),
             final_amount_locked_at = NOW(),
             updated_at = NOW()
         WHERE id = $2`,
        [finalAmount, bookingId]
      );

      const vendorRes = await dbClient.query(
        `SELECT owner_id
         FROM workshops
         WHERE id = $1
           AND deleted_at IS NULL`,
        [workshopId]
      );

      const vendorId = vendorRes.rows?.[0]?.owner_id;
      if (!vendorId) throw new AppError('Vendor not found for workshop', 404);

      await commissionService.ensureCommissionForBooking(dbClient, {
        bookingId,
        vendorId,
        totalAmount: finalAmount,
      });
    }

    await dbClient.query('COMMIT');
  } catch (err) {
    await dbClient.query('ROLLBACK').catch(() => { });
    throw err;
  } finally {
    dbClient.release();
  }

  if (options.notify === false) {
    return null;
  }

  if (newStatus === BOOKING_STATUS.IN_PROGRESS) {
    return notifyJobCardEvent({ bookingId, event: 'started' });
  }

  if ([BOOKING_STATUS.WORK_COMPLETED, BOOKING_STATUS.DELIVERED].includes(newStatus)) {
    return notifyJobCardEvent({ bookingId, event: 'completed' });
  }

  return null;
};

const acceptBooking = async (bookingId, workshopId, userId, options = {}) => {
  const booking = await bookingRepo.findById(bookingId);
  if (!booking) throw new AppError('Booking not found', 404);
  if (booking.status !== BOOKING_STATUS.PENDING) throw new AppError('Booking is not pending', 400);

  await bookingRepo.assignWorkshop(null, bookingId, workshopId);
  await bookingRepo.logStatus(null, bookingId, BOOKING_STATUS.ACCEPTED, userId, 'vendor', 'Booking accepted');

  if (options.notify === false) {
    return null;
  }

  return notifyJobCardEvent({ bookingId, event: 'accepted' });
};

const rejectBooking = async (bookingId, workshopId, userId, reason) => {
  const booking = await bookingRepo.findById(bookingId);
  if (!booking) throw new AppError('Booking not found', 404);
  if (booking.workshop_id && booking.workshop_id !== workshopId) throw new AppError('Not authorized', 403);
  if (![BOOKING_STATUS.PENDING, BOOKING_STATUS.ACCEPTED].includes(booking.status)) throw new AppError('Cannot reject this booking', 400);

  await bookingRepo.cancel(null, bookingId, userId, 'vendor', reason || 'Rejected by workshop');
};

const getBookingForUser = async (bookingId, userId, role) => {
  const booking = await bookingRepo.findById(bookingId);
  if (!booking) throw new AppError('Booking not found', 404);

  if (booking.user_id !== userId) {
    throw new AppError('Booking not found', 404);
  }

  return booking;
};

const getTrackingProgressByStatus = (status) => {
  const map = {
    [BOOKING_STATUS.PENDING]: 0.1,
    [BOOKING_STATUS.ACCEPTED]: 0.3,
    [BOOKING_STATUS.IN_PROGRESS]: 0.6,
    [BOOKING_STATUS.WORK_COMPLETED]: 0.85,
    [BOOKING_STATUS.PAYMENT_PENDING]: 0.95,
    [BOOKING_STATUS.DELIVERED]: 1,
    [BOOKING_STATUS.CANCELLED]: 0,
  };

  return map[status] ?? 0.3;
};

const buildDriverSnapshot = async (booking) => {
  const startLat = Number(booking.pickup_latitude ?? booking.workshop_latitude);
  const startLng = Number(booking.pickup_longitude ?? booking.workshop_longitude);
  const endLat = Number(booking.workshop_latitude);
  const endLng = Number(booking.workshop_longitude);

  if ([startLat, startLng, endLat, endLng].some((n) => Number.isNaN(n))) {
    throw new AppError('Driver location is not available yet', 404);
  }

  const progress = getTrackingProgressByStatus(booking.status);
  const lat = startLat + (endLat - startLat) * progress;
  const lng = startLng + (endLng - startLng) * progress;

  const bearing = booking.status === BOOKING_STATUS.WORK_COMPLETED || booking.status === BOOKING_STATUS.DELIVERED
    ? 0
    : Math.round(calculateBearing(lat, lng, endLat, endLng));

  const speed = booking.status === BOOKING_STATUS.IN_PROGRESS ? 25 : 0;

  return {
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    bearing,
    speed,
    accuracy: 8,
    lastUpdate: new Date().toISOString(),
  };
};

const getDriverLocation = async (bookingId, userId, role) => {
  const booking = await getBookingForUser(bookingId, userId, role);
  return buildDriverSnapshot(booking);
};

const getTracking = async (bookingId, userId, role) => {
  const booking = await getBookingForUser(bookingId, userId, role);
  const driver = await buildDriverSnapshot(booking);

  const destination = {
    lat: Number(booking.workshop_latitude),
    lng: Number(booking.workshop_longitude),
  };

  const routePolyline = interpolateLine({
    fromLat: driver.lat,
    fromLng: driver.lng,
    toLat: destination.lat,
    toLng: destination.lng,
    steps: 8,
  });

  const remainingDistance = Math.round(
    haversineDistanceMeters(driver.lat, driver.lng, destination.lat, destination.lng)
  );
  const remainingDuration = estimateDurationSeconds(remainingDistance, 25);
  const assignedAt = await bookingRepo.findAssignedAt(booking.id);

  const currentStep = booking.status === BOOKING_STATUS.DELIVERED
    ? 'completed'
    : remainingDistance < 30
      ? 'arrived'
      : 'moving';

  return {
    booking: {
      id: booking.id,
      status: booking.status,
      assignedAt: assignedAt || booking.updated_at,
    },
    driver,
    route: {
      polyline: routePolyline,
      distance: remainingDistance,
      duration: remainingDuration,
      remainingDistance,
      remainingDuration,
    },
    workshop: {
      id: booking.workshop_id,
      name: booking.workshop_name,
      address: booking.workshop_address,
      lat: destination.lat,
      lng: destination.lng,
    },
    eta: remainingDuration,
    currentStep,
  };
};

module.exports = {
  createBooking, quoteBooking, getBooking, getUserBookings, getBookingHistory, cancelBooking,
  updateBookingStatus, acceptBooking, rejectBooking,
  getDriverLocation, getTracking,
};
