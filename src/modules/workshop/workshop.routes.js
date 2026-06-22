//workshops.routes.js
'use strict';

const router = require('express').Router();
const { authenticate, optionalAuth } = require('../../middleware/auth.middleware');
const { nearbyLimiter } = require('../../middleware/rateLimit.middleware');
const workshopRepo = require('./workshop.repository');
const { query } = require('../../config/database');
const ApiResponse = require('../../shared/utils/response.util');
const { getCategoryCatalog, normalizeCategoryKey } = require('../../shared/utils/category.util');

const FIXED_USER_RADIUS_KM = 30;

// ─── HELPERS ──────────────────────────────────────────────────────────────────

const toNumber = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const toFiniteOrNull = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const normalizeVehicleType = (v) => {
  if (!v || typeof v !== 'string') return null;
  return v.trim().toLowerCase() || null;
};

const resolveCatalogKey = (raw, catalog) => {
  const key = normalizeCategoryKey(raw);
  return catalog.aliasToKey.get(key) || key;
};

const resolvePreferredVehicleType = async (req) => {
  const qv = normalizeVehicleType(req.query.vehicleType);
  if (qv) return qv;
  const userId = req.user?.id;
  if (!userId) return null;
  const r = await query(
    `SELECT vehicle_type FROM vehicles
     WHERE user_id = $1 AND deleted_at IS NULL
     ORDER BY is_primary DESC, created_at DESC LIMIT 1`,
    [userId]
  );
  return normalizeVehicleType(r.rows[0]?.vehicle_type);
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isValidUUID = (id) => UUID_REGEX.test(id);

// Derive open_now + timing directly from the workshop row in-memory
const computeOpenStatus = (row) => {
  if (!row) return { openNow: null, timing: null };

  const today = new Date().toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase();
  if (row.leave_day && String(row.leave_day).toLowerCase() === today) return { openNow: false, timing: 'Closed today' };

  const fmt = (t) => {
    if (!t) return '';
    const [h, m] = t.split(':').map(Number);
    const ampm = h >= 12 ? 'PM' : 'AM';
    return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${ampm}`;
  };

  const now = new Date();
  const [oh, om] = (row.working_hours_start_time || '09:00').split(':').map(Number);
  const [ch, cm] = (row.working_hours_close_time || '21:00').split(':').map(Number);
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const openNow = nowMins >= oh * 60 + om && nowMins < ch * 60 + cm;

  return { openNow, timing: `${fmt(row.working_hours_start_time)} – ${fmt(row.working_hours_close_time)}` };
};

// Helper to fetch accessories from vendor_accessories table
const fetchVendorAccessories = async (workshopId, categoryKey, brand, vehicleType) => {
  const params = [workshopId];
  const clauses = [];

  if (brand) {
    params.push(brand);
    clauses.push(`AND LOWER(va.brand) = LOWER($${params.length})`);
  }

  if (vehicleType) {
    params.push(vehicleType);
    clauses.push(`AND ($${params.length} = ANY(va.vehicle_types) OR CARDINALITY(va.vehicle_types) = 0)`);
  }

  const result = await query(
    `SELECT 
       va.id,
       va.category_id,
       va.subcategory_id,
       va.name,
       va.brand,
       va.sku,
       va.description,
       va.vehicle_types,
       va.compatible_makes,
       va.compatible_models,
       va.mrp AS original_price,
       va.selling_price AS price,
       va.stock,
       va.media,
       va.is_active,
       'accessories' AS category
     FROM vendor_accessories va
     WHERE va.workshop_id = $1
       AND va.is_active = true
       AND va.stock > 0
       ${clauses.join(' ')}
     ORDER BY va.category_id, va.brand, va.name`,
    params
  );

  return result.rows;
};

// ─── STATIC ROUTES FIRST ──────────────────────────────────────────────────────

// GET /api/v1/workshops/search
router.get('/search', nearbyLimiter, optionalAuth, async (req, res, next) => {
  try {
    const { lat, lng, serviceType } = req.query;
    const city = (typeof req.query.city === 'string' ? req.query.city.trim() : '').replace(/\s+/g, ' ');
    const hasLat = lat != null && String(lat).trim() !== '';
    const hasLng = lng != null && String(lng).trim() !== '';
    const parsedLat = hasLat ? parseFloat(lat) : null;
    const parsedLng = hasLng ? parseFloat(lng) : null;
    const preferredVehicleType = await resolvePreferredVehicleType(req);

    if ((hasLat && isNaN(parsedLat)) || (hasLng && isNaN(parsedLng)))
      return ApiResponse.error(res, 'Invalid latitude or longitude format', 400);
    if (hasLat !== hasLng)
      return ApiResponse.error(res, 'Both latitude and longitude are required together', 400);

    let workshops = [], source = 'all';
    if (hasLat) {
      workshops = await workshopRepo.findNearby({ lat: parsedLat, lng: parsedLng, radiusKm: FIXED_USER_RADIUS_KM, vehicleType: preferredVehicleType, serviceType });
      source = 'radius_only';
    } else if (city) {
      workshops = await workshopRepo.findByCity({ city, vehicleType: preferredVehicleType, serviceType });
      source = 'city_only';
    } else {
      workshops = await workshopRepo.findAll({ vehicleType: preferredVehicleType, serviceType });
    }

    return ApiResponse.success(res, {
      workshops, source, count: workshops.length,
      radiusKm: hasLat ? FIXED_USER_RADIUS_KM : null,
      city: city || null, preferredVehicleType,
      message: source === 'radius_only'
        ? `Found ${workshops.length} workshops within ${FIXED_USER_RADIUS_KM} km`
        : source === 'city_only' ? `Found ${workshops.length} workshops in ${city}`
          : `Found ${workshops.length} workshops`,
    });
  } catch (err) { console.error('❌ Workshop search error:', err); next(err); }
});

// GET /api/v1/workshops/nearby
router.get('/nearby', nearbyLimiter, optionalAuth, async (req, res, next) => {
  try {
    const { lat, lng, serviceType } = req.query;
    const city = (typeof req.query.city === 'string' ? req.query.city.trim() : '').replace(/\s+/g, ' ');
    const hasLat = lat != null && String(lat).trim() !== '';
    const hasLng = lng != null && String(lng).trim() !== '';
    const parsedLat = hasLat ? parseFloat(lat) : null;
    const parsedLng = hasLng ? parseFloat(lng) : null;
    const preferredVehicleType = await resolvePreferredVehicleType(req);

    if ((hasLat && isNaN(parsedLat)) || (hasLng && isNaN(parsedLng)))
      return ApiResponse.error(res, 'Invalid latitude or longitude format', 400);
    if (hasLat !== hasLng)
      return ApiResponse.error(res, 'Both latitude and longitude are required together', 400);

    let workshops = [], source = 'all';
    if (hasLat) {
      workshops = await workshopRepo.findNearby({ lat: parsedLat, lng: parsedLng, radiusKm: FIXED_USER_RADIUS_KM, vehicleType: preferredVehicleType, serviceType });
      source = 'radius_only';
    } else if (city) {
      workshops = await workshopRepo.findByCity({ city, vehicleType: preferredVehicleType, serviceType });
      source = 'city_only';
    } else {
      workshops = await workshopRepo.findAll({ vehicleType: preferredVehicleType, serviceType });
    }

    return ApiResponse.success(res, {
      workshops, count: workshops.length,
      radiusKm: hasLat ? FIXED_USER_RADIUS_KM : null,
      city: city || null, source, preferredVehicleType,
      message: source === 'radius_only'
        ? `Found ${workshops.length} workshops within ${FIXED_USER_RADIUS_KM} km`
        : source === 'city_only' ? `Found ${workshops.length} workshops in ${city}`
          : `Found ${workshops.length} workshops`,
    });
  } catch (err) { console.error('❌ Nearby error:', err); next(err); }
});

// GET /api/v1/workshops/nearby/service-highlights
router.get('/nearby/service-highlights', nearbyLimiter, optionalAuth, async (req, res, next) => {
  try {
    const { lat, lng, serviceCategory, minDiscount = 20, limit = 40 } = req.query;
    const city = typeof req.query.city === 'string' ? req.query.city.trim().replace(/\s+/g, ' ') : '';
    if (!lat || !lng) return ApiResponse.error(res, 'Latitude and longitude are required', 400);

    const parsedLat = parseFloat(lat);
    const parsedLng = parseFloat(lng);
    if (isNaN(parsedLat) || isNaN(parsedLng))
      return ApiResponse.error(res, 'Invalid latitude or longitude format', 400);

    const normalizedLimit = Math.min(Math.max(parseInt(limit, 10) || 40, 1), 100);
    const normalizedMinDisc = Math.min(Math.max(parseFloat(minDiscount) || 20, 0), 100);
    const preferredVehicleType = await resolvePreferredVehicleType(req);

    const rows = await workshopRepo.getNearbyServiceHighlights({
      lat: parsedLat, lng: parsedLng, radiusKm: FIXED_USER_RADIUS_KM,
      vehicleType: preferredVehicleType, serviceCategory, city,
      minDiscount: normalizedMinDisc, limit: normalizedLimit,
    });

    const serviceHighlights = rows.map((row) => {
      const discountPercentRaw = Number(row.discount_percent) || 0;
      const discountPercent = Math.max(0, discountPercentRaw);
      const popularityCount = Number(row.booking_count) || 0;
      const tags = [];
      if (popularityCount > 0) tags.push('popular');
      if (discountPercent >= normalizedMinDisc) tags.push('discount');
      return {
        workshopServiceId: row.workshop_service_id,
        serviceId: row.service_id,
        name: row.service_name,
        category: row.service_category,
        price: Number(row.price),
        basePrice: row.base_price !== null ? Number(row.base_price) : null,
        durationMins: row.duration_mins,
        popularityCount, discountPercent,
        isPriceIncreased: discountPercentRaw < 0,
        isHeavyDiscount: discountPercent >= normalizedMinDisc,
        tags,
        workshop: {
          id: row.workshop_id,
          name: row.workshop_name,
          address: row.workshop_address,
          city: row.workshop_city,
          state: row.workshop_state,
          ratingAvg: Number(row.workshop_rating_avg) || 0,
          totalReviews: Number(row.workshop_total_reviews) || 0,
          distance_meters: Math.round(Number(row.distance_meters) || 0),
        },
      };
    });

    if (!serviceHighlights.length) {
      return ApiResponse.success(res, {
        services: [],
        filters: { radiusKm: FIXED_USER_RADIUS_KM, vehicleType: preferredVehicleType, serviceCategory: serviceCategory || null, minDiscount: normalizedMinDisc },
        message: 'In your location not found workshop',
      });
    }

    const services = serviceHighlights
      .sort((a, b) => {
        const pd = (b.tags.includes('popular') ? 1 : 0) - (a.tags.includes('popular') ? 1 : 0);
        if (pd) return pd;
        const dd = (b.tags.includes('discount') ? 1 : 0) - (a.tags.includes('discount') ? 1 : 0);
        if (dd) return dd;
        return b.popularityCount - a.popularityCount || b.discountPercent - a.discountPercent;
      })
      .slice(0, normalizedLimit);

    return ApiResponse.success(res, {
      services,
      filters: { radiusKm: FIXED_USER_RADIUS_KM, vehicleType: preferredVehicleType, serviceCategory: serviceCategory || null, minDiscount: normalizedMinDisc },
      message: `Found highlights within ${FIXED_USER_RADIUS_KM} km`,
    });
  } catch (err) { next(err); }
});

// ─── PARAMETERIZED ROUTES LAST ────────────────────────────────────────────────

// GET /api/v1/workshops/:id/services  (legacy — kept for backward compat)
router.get('/:id/services', authenticate, async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidUUID(id)) return ApiResponse.error(res, 'Invalid workshop ID format', 400);
    const services = await workshopRepo.getServices(id);
    return ApiResponse.success(res, services);
  } catch (err) { console.error('❌ Get services error:', err); next(err); }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/v1/workshops/:id/products
//
// KEY DESIGN:
//   • "product" categories (Wheels, Batteries, Accessories):
//       → returns rows from workshop_products (brand, specs, image, price)
//   • "product" category Accessories (special case):
//       → returns rows from vendor_accessories table
//   • "service" categories (General, AC & Wiring, Washer, Dent & Paint):
//       → returns rows from workshop_services+services (name, price, duration)
//         shaped to look like products so the frontend renders them uniformly
//   • No ?category filter → returns EVERYTHING (all 7 categories)
//   • ?category=general  → returns only general services
//   • ?category=tyres_wheels → returns only tyre products
//   • ?category=accessories → returns only accessories from vendor_accessories
//
// Response: flat array, consistent shape across both product and service rows:
// {
//   id, name, brand, category, item_type: 'product'|'service',
//   image_url, specs, description,
//   price, original_price, discount_pct, in_stock,
//   // service-only fields (null for products):
//   service_id, duration_mins,
//   vehicle_types
// }
// ─────────────────────────────────────────────────────────────────────────────
router.get('/:id/products', optionalAuth, async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidUUID(id)) return ApiResponse.error(res, 'Invalid workshop ID format', 400);

    // Verify workshop is active and approved
    const wsCheck = await query(
      `SELECT id FROM workshops
       WHERE id = $1 AND is_active = true AND deleted_at IS NULL AND approval_status = 'approved'`,
      [id]
    );
    if (!wsCheck.rows.length) return ApiResponse.error(res, 'Workshop not found', 404);

    const { category, brand, vehicleType } = req.query;
    const categoryCatalog = await getCategoryCatalog();

    // Resolve which fixed category key was requested (if any)
    const requestedFixedKey = category
      ? resolveCatalogKey(category, categoryCatalog)
      : null;

    // Decide which sources to query
    const fetchProducts = !requestedFixedKey || categoryCatalog.productKeys.has(requestedFixedKey);
    const fetchServices = !requestedFixedKey || categoryCatalog.serviceKeys.has(requestedFixedKey);

    const items = [];

    // ── A. Physical products (workshop_products) ──────────────────────────────
    // Only queried for product-type categories (excluding accessories which uses vendor_accessories)
    if (fetchProducts && requestedFixedKey !== 'accessories') {
      const pParams = [id];
      const pClauses = [];

      if (requestedFixedKey && categoryCatalog.productKeys.has(requestedFixedKey)) {
        const sourceCats = categoryCatalog.sourceByKey[requestedFixedKey] || [requestedFixedKey];
        pParams.push(sourceCats);
        pClauses.push(`AND regexp_replace(lower(trim(category)), '[^a-z0-9]+', '_', 'g') = ANY($${pParams.length}::text[])`);
      } else if (!requestedFixedKey) {
        const allProductSourceCats = Array.from(categoryCatalog.productKeys).flatMap((key) => (
          categoryCatalog.sourceByKey[key] || [key]
        ));
        // Filter out accessories from workshop_products when fetching all
        const filteredSourceCats = allProductSourceCats.filter(cat =>
          resolveCatalogKey(cat, categoryCatalog) !== 'accessories'
        );
        if (filteredSourceCats.length > 0) {
          pParams.push(filteredSourceCats);
          pClauses.push(`AND regexp_replace(lower(trim(category)), '[^a-z0-9]+', '_', 'g') = ANY($${pParams.length}::text[])`);
        } else {
          // If only accessories would be fetched, skip workshop_products query
          pClauses.push(`AND 1=0`);
        }
      }

      if (brand) {
        pParams.push(brand);
        pClauses.push(`AND LOWER(brand) = LOWER($${pParams.length})`);
      }

      if (vehicleType) {
        pParams.push(vehicleType);
        pClauses.push(`AND ($${pParams.length} = ANY(vehicle_types) OR CARDINALITY(vehicle_types) = 0)`);
      }

      // Only run query if we have valid conditions
      if (!pClauses.includes(`AND 1=0`)) {
        const pResult = await query(
          `SELECT
             id, category, name, brand, description,
             image_url, specs, price, original_price,
             discount_pct, in_stock, vehicle_types
           FROM workshop_products
           WHERE workshop_id = $1
             AND deleted_at IS NULL
             AND in_stock = true
             ${pClauses.join(' ')}
           ORDER BY category, brand, name`,
          pParams
        );

        for (const row of pResult.rows) {
          const normalizedCategory = resolveCatalogKey(row.category, categoryCatalog);
          const singleTyrePrice = toNumber(row.price);
          const computedPrice = normalizedCategory === 'tyres_wheels'
            ? [
              { label: 'Single Tyre', quantity: 1, amount: singleTyrePrice },
              { label: 'Pair of 2 Tyre', quantity: 2, amount: Number((singleTyrePrice * 2).toFixed(2)) },
              { label: 'Pair of 3 Tyre', quantity: 3, amount: Number((singleTyrePrice * 3).toFixed(2)) },
              { label: 'Pair of 4 Tyre', quantity: 4, amount: Number((singleTyrePrice * 4).toFixed(2)) },
            ]
            : singleTyrePrice;
          const replacementOptions = normalizedCategory === 'batteries'
            ? (() => {
              const oldBatteryPrice = toNumber(row.specs?.old_battery_price);
              const withoutOldAmount = Number((singleTyrePrice + oldBatteryPrice).toFixed(2));
              const displayExtra = oldBatteryPrice > 0 ? `+₹${oldBatteryPrice}` : null;
              return [
                {
                  label: row.name,
                  type: 'with_old_battery',
                  description: 'With existing battery replacement',
                  amount: singleTyrePrice,
                  display_extra: null,
                  recommended: true,
                },
                {
                  label: 'Without Old Battery',
                  type: 'without_old_battery',
                  description: 'Replacement without your old battery',
                  amount: withoutOldAmount,
                  display_extra: displayExtra,
                  recommended: false,
                },
              ];
            })()
            : undefined;
          items.push({
            id: row.id,
            name: row.name,
            brand: row.brand,
            category: normalizedCategory,
            item_type: 'product',
            description: row.description || null,
            image_url: row.image_url || null,
            specs: row.specs || {},
            price: computedPrice,
            original_price: row.original_price ? toNumber(row.original_price) : null,
            discount_pct: toNumber(row.discount_pct),
            in_stock: row.in_stock,
            ...(replacementOptions ? { replacement_options: replacementOptions } : {}),
            // product-only fields
            service_id: null,
            duration_mins: null,
            vehicle_types: row.vehicle_types || [],
          });
        }
      }
    }

    // ── A1. Accessories from vendor_accessories table ─────────────────────────
    // Special case for accessories category
    const shouldFetchAccessories = requestedFixedKey === 'accessories' || !requestedFixedKey;

    if (shouldFetchAccessories) {
      // If specific category is accessories or no category filter
      if (!requestedFixedKey || requestedFixedKey === 'accessories') {
        const accessories = await fetchVendorAccessories(id, requestedFixedKey, brand, vehicleType);

        for (const row of accessories) {
          const firstMedia = row.media && row.media[0] ? row.media[0] : null;
          const imageUrl = firstMedia && firstMedia.url ? firstMedia.url : null;

          items.push({
            id: row.id,
            name: row.name,
            brand: row.brand,
            category: 'accessories',
            item_type: 'product',
            description: row.description || null,
            image_url: imageUrl,
            specs: {
              sku: row.sku,
              compatible_makes: row.compatible_makes || [],
              compatible_models: row.compatible_models || [],
            },
            price: toNumber(row.price),
            original_price: row.original_price ? toNumber(row.original_price) : null,
            discount_pct: row.original_price && row.original_price > row.price
              ? Math.round(((row.original_price - row.price) / row.original_price) * 100)
              : 0,
            in_stock: row.stock > 0,
            service_id: null,
            duration_mins: null,
            vehicle_types: row.vehicle_types || [],
          });
        }
      }
    }

    // ── B. Services shaped as items (workshop_services + services) ─────────────
    // For service-type categories: general, ac_wiring, washer, dent_paint
    if (fetchServices) {
      const sParams = [id];
      const sClauses = [];

      if (requestedFixedKey && categoryCatalog.serviceKeys.has(requestedFixedKey)) {
        const sourceCats = categoryCatalog.sourceByKey[requestedFixedKey] || [requestedFixedKey];
        sParams.push(sourceCats);
        sClauses.push(`AND regexp_replace(lower(trim(s.category)), '[^a-z0-9]+', '_', 'g') = ANY($${sParams.length}::text[])`);
      } else if (!requestedFixedKey) {
        const allServiceSourceCats = Array.from(categoryCatalog.serviceKeys).flatMap((key) => (
          categoryCatalog.sourceByKey[key] || [key]
        ));
        sParams.push(allServiceSourceCats);
        sClauses.push(`AND regexp_replace(lower(trim(s.category)), '[^a-z0-9]+', '_', 'g') = ANY($${sParams.length}::text[])`);
      }

      if (vehicleType) {
        sParams.push(vehicleType);
        sClauses.push(`AND ($${sParams.length} = ANY(COALESCE(s.vehicle_types, '{}'::text[])) OR CARDINALITY(COALESCE(s.vehicle_types, '{}'::text[])) = 0)`);
      }

      const sResult = await query(
        `SELECT
           ws.id                                                                   AS id,
           s.id                                                                    AS service_id,
           s.name,
           'Workshop'                                                              AS brand,
           regexp_replace(lower(trim(s.category)), '[^a-z0-9]+', '_', 'g')       AS raw_cat_key,
           s.description,
           ws.image_url,
           '{}'::jsonb                                                             AS specs,
           COALESCE(ws.selling_price, ws.price)                                   AS price,
           ws.base_price                                                           AS original_price,
           CASE
             WHEN ws.base_price IS NOT NULL AND ws.base_price > 0
               AND COALESCE(ws.selling_price, ws.price) < ws.base_price
             THEN ROUND(((ws.base_price - COALESCE(ws.selling_price, ws.price)) / ws.base_price) * 100, 2)
             ELSE COALESCE(ws.discount_percent, 0)
           END                                                                     AS discount_pct,
           ws.duration_mins,
           COALESCE(s.vehicle_types, '{}'::text[])                                AS vehicle_types
         FROM workshop_services ws
         JOIN services s ON s.id = ws.service_id AND s.is_active = true
         WHERE ws.workshop_id = $1
           AND ws.is_available = true
           ${sClauses.join(' ')}
         ORDER BY s.category, s.name`,
        sParams
      );

      for (const row of sResult.rows) {
        const fixedKey = resolveCatalogKey(row.raw_cat_key, categoryCatalog);
        items.push({
          id: row.id,
          name: row.name,
          brand: null,                  // services have no brand
          category: fixedKey,
          item_type: 'service',
          description: row.description || null,
          image_url: row.image_url || null,
          specs: {},
          price: toNumber(row.price),
          original_price: row.original_price ? toNumber(row.original_price) : null,
          discount_pct: toNumber(row.discount_pct),
          in_stock: true,
          // service-specific
          service_id: row.service_id,
          duration_mins: row.duration_mins ? toNumber(row.duration_mins) : null,
          vehicle_types: row.vehicle_types || [],
        });
      }
    }

    // Sort: products first (by category, brand, name), then services (by category, name)
    items.sort((a, b) => {
      const catDiff = a.category.localeCompare(b.category);
      if (catDiff) return catDiff;
      const typeDiff = a.item_type.localeCompare(b.item_type); // product < service
      if (typeDiff) return typeDiff;
      const brandDiff = (a.brand || '').localeCompare(b.brand || '');
      if (brandDiff) return brandDiff;
      return a.name.localeCompare(b.name);
    });

    return ApiResponse.success(res, items);
  } catch (err) { console.error('❌ Get workshop products error:', err); next(err); }
});

// ─── GET /api/v1/workshops/:id ────────────────────────────────────────────────
// Full workshop profile.
// Response: { id, name, image_url [], rating, review_count, address, lat, lng,
//             phone, open_now, timing, vehicle_types,
//             services[],           ← all 7 fixed category keys this workshop covers
//             brands_by_service{},  ← product brands per category key
//             servicesByCategory{}  ← full service list with pricing, grouped by key }
router.get('/:id', optionalAuth, async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidUUID(id)) return ApiResponse.error(res, 'Invalid workshop ID format', 400);

    // ── 1. Core workshop row ───────────────────────────────
    // ── 1. Core workshop row ───────────────────────────────
    const wsResult = await query(
      `SELECT
         w.id, w.name, w.address, w.city, w.state, w.pincode,
         w.latitude, w.longitude,
         w.vehicle_types, w.supports_pickup, w.supports_emergency, w.supports_tow,
         w.workshop_photo, w.owner_photo,
         w.rating_avg, w.total_reviews,
         w.working_hours_start_time, w.working_hours_close_time, w.leave_day,
         u.mobile AS owner_mobile
       FROM workshops w
       LEFT JOIN users u ON u.id = w.owner_id
       WHERE w.id = $1
         AND w.is_active = true AND w.deleted_at IS NULL AND w.approval_status = 'approved'`,
      [id]
    );
    if (!wsResult.rows.length) return ApiResponse.error(res, 'Workshop not found', 404);

    const w = wsResult.rows[0];

    // ── 2. Run extra queries in parallel ─────────────────────
    const [photosResult, svcResult, brandResult, accessoriesBrandResult] = await Promise.all([
      query(
        `SELECT photo_url FROM workshop_photos WHERE workshop_id = $1 ORDER BY display_order ASC`,
        [id]
      ).catch(() => ({ rows: [] })),
      query(
        `SELECT
           ws.id                AS workshop_service_id,
           s.id                 AS service_id,
           s.name, s.category,
           regexp_replace(lower(trim(s.category)), '[^a-z0-9]+', '_', 'g') AS raw_cat_key,
           s.description,
           ws.base_price,
           COALESCE(ws.selling_price, ws.price)                        AS selling_price,
           COALESCE(ws.discount_price, ws.selling_price, ws.price)     AS discount_price,
           ws.duration_mins,
           CASE
             WHEN ws.base_price IS NOT NULL AND ws.base_price > 0
               AND COALESCE(ws.selling_price, ws.price) < ws.base_price
             THEN ROUND(((ws.base_price - COALESCE(ws.selling_price, ws.price)) / ws.base_price) * 100, 2)
             ELSE COALESCE(ws.discount_percent, 0)
           END AS discount_percent
         FROM workshop_services ws
         JOIN services s ON s.id = ws.service_id AND s.is_active = true
         WHERE ws.workshop_id = $1 AND ws.is_available = true
         ORDER BY s.category, s.name`,
        [id]
      ),
      query(
        `SELECT
           regexp_replace(lower(trim(category)), '[^a-z0-9]+', '_', 'g') AS raw_category,
           array_agg(DISTINCT brand ORDER BY brand) AS brands
         FROM workshop_products
         WHERE workshop_id = $1 AND deleted_at IS NULL AND in_stock = true
         GROUP BY raw_category`,
        [id]
      ),
      query(
        `SELECT 
           array_agg(DISTINCT brand ORDER BY brand) AS brands
         FROM vendor_accessories
         WHERE workshop_id = $1 AND is_active = true AND stock > 0`,
        [id]
      )
    ]);

    // ── 3. image_url ──────────────────────────────────────────
    const image_url = [];
    if (w.workshop_photo) image_url.push(w.workshop_photo);
    for (const p of photosResult.rows) {
      if (p.photo_url && !image_url.includes(p.photo_url)) image_url.push(p.photo_url);
    }

    // ── 4. Open status ─────────────────────────────────────
    const { openNow, timing } = computeOpenStatus(w);

    // ── 5. All services with pricing, grouped by fixed category key ────────────
    const categoryCatalog = await getCategoryCatalog();
    const servicesByCategory = {};
    const serviceCategoryKeySet = new Set();
 
    for (const row of svcResult.rows) {
      const fixedKey = resolveCatalogKey(row.raw_cat_key, categoryCatalog);
      serviceCategoryKeySet.add(fixedKey);
      if (!servicesByCategory[fixedKey]) servicesByCategory[fixedKey] = [];
      const basePrice = toNumber(row.base_price);
      const sellingPrice = toNumber(row.selling_price);
      servicesByCategory[fixedKey].push({
        id: row.workshop_service_id,
        serviceId: row.service_id,
        name: row.name,
        description: row.description || null,
        basePrice: basePrice || null,
        sellingPrice,
        price: sellingPrice,
        discountPrice: toNumber(row.discount_price),
        discountPercent: toNumber(row.discount_percent),
        discountAmount: basePrice > sellingPrice ? Number((basePrice - sellingPrice).toFixed(2)) : 0,
        isDiscounted: basePrice > 0 && sellingPrice < basePrice,
        durationMins: row.duration_mins ? toNumber(row.duration_mins) : null,
      });
    }
 
    // ── 6. Product brands per category ─────────────────────
    const brandsByService = {};
    for (const row of brandResult.rows) {
      const normalizedCategory = resolveCatalogKey(row.raw_category, categoryCatalog);
      if (normalizedCategory !== 'accessories') {
        brandsByService[normalizedCategory] = row.brands;
      }
      serviceCategoryKeySet.add(normalizedCategory);
    }
 
    // Get brands from vendor_accessories for accessories category
    if (accessoriesBrandResult.rows[0]?.brands && accessoriesBrandResult.rows[0].brands.length > 0) {
      brandsByService['accessories'] = accessoriesBrandResult.rows[0].brands;
      serviceCategoryKeySet.add('accessories');
    }

    const SERVICE_DISPLAY_ORDER = categoryCatalog.categories.map((c) => c.categoryKey);
    const serviceKeys = Array.from(serviceCategoryKeySet).sort((a, b) => {
      const ai = SERVICE_DISPLAY_ORDER.indexOf(a);
      const bi = SERVICE_DISPLAY_ORDER.indexOf(b);
      if (ai === -1 && bi === -1) return a.localeCompare(b);
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    });

    const services = serviceKeys.map((key) => ({
      key,
      label: categoryCatalog.byKey.get(key)?.label || key,
    }));

    const normalizedBrandsByService = {};
    for (const key of serviceKeys) {
      const brands = Array.isArray(brandsByService[key]) ? brandsByService[key] : [];
      if (brands.length > 0) {
        const uniqueBrands = Array.from(new Set(brands.filter(Boolean)));
        normalizedBrandsByService[key] = ['All', ...uniqueBrands.filter((b) => b !== 'All')];
      } else {
        normalizedBrandsByService[key] = [];
      }
    }

    // ── 6. Response ────────────────────────────────────────
    return ApiResponse.success(res, {
      id: w.id,
      name: w.name,
      image_url,
      rating: toNumber(w.rating_avg),
      review_count: toNumber(w.total_reviews),
      address: w.address,
      city: w.city,
      state: w.state,
      pincode: w.pincode,
      lat: toFiniteOrNull(w.latitude),
      lng: toFiniteOrNull(w.longitude),
      phone: w.owner_mobile || null,
      open_now: openNow,
      timing,
      vehicle_types: w.vehicle_types || [],
      supports_pickup: w.supports_pickup,
      supports_emergency: w.supports_emergency,
      supports_tow: w.supports_tow,
      services,
      brands_by_service: normalizedBrandsByService,
    });
  } catch (err) { console.error('❌ Get workshop error:', err); next(err); }
});

module.exports = router;       