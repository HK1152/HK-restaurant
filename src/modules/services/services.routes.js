//services.routes.js
'use strict';

const router = require('express').Router();
const { optionalAuth } = require('../../middleware/auth.middleware');
const { query } = require('../../config/database');
const ApiResponse = require('../../shared/utils/response.util');
const { getCategoryCatalog, normalizeCategoryKey } = require('../../shared/utils/category.util');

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

const resolveUserCoordinates = async (req) => {
  const lat = toFiniteOrNull(req.query.lat);
  const lng = toFiniteOrNull(req.query.lng);
  if (lat !== null && lng !== null) return { lat, lng };
  const userId = req.user?.id;
  if (!userId) return null;
  const r = await query(`SELECT latitude, longitude FROM users WHERE id = $1 LIMIT 1`, [userId]);
  const la = toFiniteOrNull(r.rows[0]?.latitude);
  const lo = toFiniteOrNull(r.rows[0]?.longitude);
  return la !== null && lo !== null ? { lat: la, lng: lo } : null;
};


router.get('/category-config', async (req, res, next) => {
  try {
    const categoryCatalog = await getCategoryCatalog();
    const rows = categoryCatalog.categories.map((c) => ({
      categoryKey: c.categoryKey,
      label: c.label,
      icon: c.icon,
      color: c.color,
      type: c.type,
      description: c.description,
      suggestedBrands: c.suggestedBrands,
      specFields: c.specFields,
      displayOrder: c.displayOrder,
    }));
    return ApiResponse.success(res, rows, 'Category config retrieved');
  } catch (err) {
    next(err);
  }
});
// ─── ROUTE: GET /api/v1/services/category ────────────────────────────────────


router.get('/category', optionalAuth, async (req, res, next) => {
  try {
    const categoryCatalog = await getCategoryCatalog();
    const categoryParam = typeof req.query.category === 'string'
      ? normalizeCategoryKey(req.query.category) : '';

    const fixedCategoryKey = categoryCatalog.aliasToKey.get(categoryParam) || categoryParam;

    if (!fixedCategoryKey || !categoryCatalog.byKey.has(fixedCategoryKey)) {
      return ApiResponse.error(res, 'Valid category is required', 422);
    }

    const cityFilter = typeof req.query.city === 'string'
      ? req.query.city.trim().replace(/\s+/g, ' ') : '';

    const preferredVehicleType = await resolvePreferredVehicleType(req);
    const userCoords = await resolveUserCoordinates(req);

    // All DB category strings that map to the requested fixed key
    const sourceCategories = categoryCatalog.sourceByKey[fixedCategoryKey] || [fixedCategoryKey];

    const params = [sourceCategories, preferredVehicleType];
    let cityClause = '';
    let distanceExpr = 'NULL::numeric';
    let orderBy = 'COALESCE(w.rating_avg, 0) DESC, w.name ASC';

    if (cityFilter) {
      params.push(cityFilter);
      cityClause = `AND LOWER(TRIM(w.city)) = LOWER($${params.length})`;
    }

    if (userCoords) {
      params.push(userCoords.lng, userCoords.lat);
      const lngIdx = params.length - 1;
      const latIdx = params.length;
      distanceExpr = `
        ST_Distance(
          w.location::geography,
          ST_SetSRID(ST_MakePoint($${lngIdx}::numeric, $${latIdx}::numeric), 4326)::geography
        )::numeric`;
      orderBy = 'distance_meters ASC NULLS LAST, COALESCE(w.rating_avg, 0) DESC';
    }

    let svcResult;
    let itemsType = 'service';

    if (fixedCategoryKey === 'accessories') {
      itemsType = 'accessory';
      const accessoriesSQL = `
        SELECT
          w.id                        AS workshop_id,
          w.name                      AS workshop_name,
          w.address                   AS workshop_address,
          w.city                      AS workshop_city,
          w.state                     AS workshop_state,
          w.pincode                   AS workshop_pincode,
          w.latitude,
          w.longitude,
          w.workshop_photo            AS workshop_image_url,
          w.vehicle_types             AS workshop_vehicle_types,
          w.supports_pickup,
          w.supports_emergency,
          w.supports_tow,
          COALESCE(w.rating_avg, 0)::numeric(10,2)   AS workshop_rating,
          COALESCE(w.total_reviews, 0)::int           AS workshop_total_reviews,
          ${distanceExpr}                             AS distance_meters,
          va.id                       AS accessory_id,
          va.name                     AS accessory_name,
          va.brand                    AS accessory_brand,
          va.description              AS accessory_description,
          va.media                    AS accessory_media,
          va.mrp                      AS accessory_mrp,
          va.selling_price            AS accessory_selling_price,
          va.stock                    AS accessory_stock,
          va.vehicle_types            AS accessory_vehicle_types,
          va.gst_percent              AS accessory_gst_percent,
          va.gst_included             AS accessory_gst_included
        FROM workshops w
        JOIN vendor_accessories va
          ON va.workshop_id = w.id AND va.is_active = true
        WHERE w.is_active = true
          AND w.deleted_at IS NULL
          AND w.approval_status = 'approved'
          AND $1::text[] IS NOT NULL
          AND (
            $2::text IS NULL
            OR $2::text = ANY(COALESCE(va.vehicle_types, '{}'::text[]))
            OR ($2::text IN ('car', 'suv', 'truck') AND '4W' = ANY(COALESCE(va.vehicle_types, '{}'::text[])))
            OR ($2::text IN ('bike', 'scooter') AND '2W' = ANY(COALESCE(va.vehicle_types, '{}'::text[])))
            OR CARDINALITY(COALESCE(va.vehicle_types, '{}'::text[])) = 0
          )
          AND (
            $2::text IS NULL
            OR $2::text = ANY(COALESCE(w.vehicle_types, '{}'::text[]))
            OR ($2::text IN ('car', 'suv', 'truck') AND '4W' = ANY(COALESCE(w.vehicle_types, '{}'::text[])))
            OR ($2::text IN ('bike', 'scooter') AND '2W' = ANY(COALESCE(w.vehicle_types, '{}'::text[])))
            OR CARDINALITY(COALESCE(w.vehicle_types, '{}'::text[])) = 0
          )
          ${cityClause}
        ORDER BY ${orderBy}, va.name ASC
      `;
      svcResult = await query(accessoriesSQL, params);
    } else if (categoryCatalog.productKeys.has(fixedCategoryKey)) {
      itemsType = 'product';
      const productsSQL = `
        SELECT
          w.id                        AS workshop_id,
          w.name                      AS workshop_name,
          w.address                   AS workshop_address,
          w.city                      AS workshop_city,
          w.state                     AS workshop_state,
          w.pincode                   AS workshop_pincode,
          w.latitude,
          w.longitude,
          w.workshop_photo            AS workshop_image_url,
          w.vehicle_types             AS workshop_vehicle_types,
          w.supports_pickup,
          w.supports_emergency,
          w.supports_tow,
          COALESCE(w.rating_avg, 0)::numeric(10,2)   AS workshop_rating,
          COALESCE(w.total_reviews, 0)::int           AS workshop_total_reviews,
          ${distanceExpr}                             AS distance_meters,
          wp.id                       AS product_id,
          wp.name                     AS product_name,
          wp.category                 AS product_category,
          wp.brand                    AS product_brand,
          wp.description              AS product_description,
          wp.image_url                AS product_image_url,
          wp.price                    AS product_price,
          wp.original_price           AS product_original_price,
          wp.discount_pct             AS product_discount_pct,
          wp.in_stock                 AS product_in_stock,
          wp.vehicle_types            AS product_vehicle_types,
          wp.gst_percent              AS product_gst_percent,
          wp.gst_included             AS product_gst_included
        FROM workshops w
        JOIN workshop_products wp
          ON wp.workshop_id = w.id AND wp.deleted_at IS NULL AND wp.in_stock = true
        WHERE w.is_active = true
          AND w.deleted_at IS NULL
          AND w.approval_status = 'approved'
          AND wp.category = ANY($1::text[])
          AND (
            $2::text IS NULL
            OR $2::text = ANY(COALESCE(wp.vehicle_types, '{}'::text[]))
            OR ($2::text IN ('car', 'suv', 'truck') AND '4W' = ANY(COALESCE(wp.vehicle_types, '{}'::text[])))
            OR ($2::text IN ('bike', 'scooter') AND '2W' = ANY(COALESCE(wp.vehicle_types, '{}'::text[])))
            OR CARDINALITY(COALESCE(wp.vehicle_types, '{}'::text[])) = 0
          )
          AND (
            $2::text IS NULL
            OR $2::text = ANY(COALESCE(w.vehicle_types, '{}'::text[]))
            OR ($2::text IN ('car', 'suv', 'truck') AND '4W' = ANY(COALESCE(w.vehicle_types, '{}'::text[])))
            OR ($2::text IN ('bike', 'scooter') AND '2W' = ANY(COALESCE(w.vehicle_types, '{}'::text[])))
            OR CARDINALITY(COALESCE(w.vehicle_types, '{}'::text[])) = 0
          )
          ${cityClause}
        ORDER BY ${orderBy}, wp.name ASC
      `;
      svcResult = await query(productsSQL, params);
    } else {
      const workshopServiceSQL = `
        SELECT
          w.id                        AS workshop_id,
          w.name                      AS workshop_name,
          w.address                   AS workshop_address,
          w.city                      AS workshop_city,
          w.state                     AS workshop_state,
          w.pincode                   AS workshop_pincode,
          w.latitude,
          w.longitude,
          w.workshop_photo            AS workshop_image_url,
          w.vehicle_types             AS workshop_vehicle_types,
          w.supports_pickup,
          w.supports_emergency,
          w.supports_tow,
          COALESCE(w.rating_avg, 0)::numeric(10,2)   AS workshop_rating,
          COALESCE(w.total_reviews, 0)::int           AS workshop_total_reviews,
          ${distanceExpr}                             AS distance_meters,
          ws.id                       AS workshop_service_id,
          s.id                        AS service_id,
          s.name                      AS service_name,
          regexp_replace(lower(trim(s.category)), '[^a-z0-9]+', '_', 'g') AS service_category_key,
          ws.base_price,
          COALESCE(ws.selling_price, ws.price)                          AS selling_price,
          COALESCE(ws.discount_price, ws.selling_price, ws.price)       AS discount_price,
          ws.duration_mins,
          ws.image_url,
          CASE
            WHEN ws.base_price IS NOT NULL AND ws.base_price > 0
              AND COALESCE(ws.selling_price, ws.price) < ws.base_price
            THEN ROUND(((ws.base_price - COALESCE(ws.selling_price, ws.price)) / ws.base_price) * 100, 2)
            ELSE COALESCE(ws.discount_percent, 0)
          END AS discount_percent
        FROM workshops w
        JOIN workshop_services ws
          ON ws.workshop_id = w.id AND ws.is_available = true
        JOIN services s
          ON s.id = ws.service_id AND s.is_active = true
        WHERE w.is_active = true
          AND w.deleted_at IS NULL
          AND w.approval_status = 'approved'
          AND regexp_replace(lower(trim(s.category)), '[^a-z0-9]+', '_', 'g') = ANY($1::text[])
          AND (
            $2::text IS NULL
            OR $2::text = ANY(COALESCE(s.vehicle_types, '{}'::text[]))
            OR ($2::text IN ('car', 'suv', 'truck') AND '4W' = ANY(COALESCE(s.vehicle_types, '{}'::text[])))
            OR ($2::text IN ('bike', 'scooter') AND '2W' = ANY(COALESCE(s.vehicle_types, '{}'::text[])))
            OR CARDINALITY(COALESCE(s.vehicle_types, '{}'::text[])) = 0
          )
          AND (
            $2::text IS NULL
            OR $2::text = ANY(COALESCE(w.vehicle_types, '{}'::text[]))
            OR ($2::text IN ('car', 'suv', 'truck') AND '4W' = ANY(COALESCE(w.vehicle_types, '{}'::text[])))
            OR ($2::text IN ('bike', 'scooter') AND '2W' = ANY(COALESCE(w.vehicle_types, '{}'::text[])))
            OR CARDINALITY(COALESCE(w.vehicle_types, '{}'::text[])) = 0
          )
          ${cityClause}
        ORDER BY ${orderBy}, s.name ASC
      `;
      svcResult = await query(workshopServiceSQL, params);
    }

    if (!svcResult.rows.length) {
      const fixedCat = categoryCatalog.byKey.get(fixedCategoryKey);
      return ApiResponse.success(res, {
        categoryKey: fixedCat.categoryKey,
        label: fixedCat.label,
        items: []
      });
    }

    // Collect unique workshop IDs (preserving ORDER BY rank from SQL)
    const workshopIds = [];
    const workshopIdSet = new Set();
    for (const row of svcResult.rows) {
      if (!workshopIdSet.has(row.workshop_id)) {
        workshopIdSet.add(row.workshop_id);
        workshopIds.push(row.workshop_id);
      }
    }

    // ── Step 2: Fetch product brands for these workshops in this category ──────
    let productBrandsMap = {}; // workshopId → { [categoryKey]: string[] }
    if (workshopIds.length > 0) {
      const brandResult = await query(
        `SELECT workshop_id, category, array_agg(DISTINCT brand ORDER BY brand) AS brands
         FROM workshop_products
         WHERE workshop_id = ANY($1::uuid[])
           AND deleted_at IS NULL
           AND in_stock = true
         GROUP BY workshop_id, category`,
        [workshopIds]
      );
      for (const row of brandResult.rows) {
        if (!productBrandsMap[row.workshop_id]) productBrandsMap[row.workshop_id] = {};
        productBrandsMap[row.workshop_id][row.category] = row.brands;
      }
    }

    // ── Step 3: Fetch all OTHER service category keys for each workshop ─────────
    let otherCategoriesMap = {}; // workshopId → string[]
    if (workshopIds.length > 0) {
      const otherCatResult = await query(
        `SELECT DISTINCT
           ws.workshop_id,
           regexp_replace(lower(trim(s.category)), '[^a-z0-9]+', '_', 'g') AS category_key
         FROM workshop_services ws
         JOIN services s ON s.id = ws.service_id AND s.is_active = true
         WHERE ws.workshop_id = ANY($1::uuid[])
           AND ws.is_available = true
         ORDER BY category_key`,
        [workshopIds]
      );
      for (const row of otherCatResult.rows) {
        if (!otherCategoriesMap[row.workshop_id]) otherCategoriesMap[row.workshop_id] = [];
        const fixedKey = categoryCatalog.aliasToKey.get(row.category_key) || row.category_key;
        if (!otherCategoriesMap[row.workshop_id].includes(fixedKey)) {
          otherCategoriesMap[row.workshop_id].push(fixedKey);
        }
      }
    }

    // ── Step 4: Build items array (matching /grouped response structure) ──────────
    const itemsByWorkshop = {};

    if (itemsType === 'accessory') {
      for (const row of svcResult.rows) {
        if (!itemsByWorkshop[row.workshop_id]) itemsByWorkshop[row.workshop_id] = [];
        const mrp = toNumber(row.accessory_mrp);
        const sellingPrice = toNumber(row.accessory_selling_price);
        const firstMedia = row.accessory_media && row.accessory_media.images && row.accessory_media.images[0] ? row.accessory_media.images[0] : null;
        const imageUrl = firstMedia ? firstMedia.url : (row.accessory_media && row.accessory_media[0] ? row.accessory_media[0].url : null);
        const discAmt = mrp > sellingPrice ? Number((mrp - sellingPrice).toFixed(2)) : 0;
        const discPct = mrp > 0 && sellingPrice < mrp ? Number((((mrp - sellingPrice) / mrp) * 100).toFixed(2)) : 0;

        itemsByWorkshop[row.workshop_id].push({
          id:              row.accessory_id,
          accessoryId:     row.accessory_id,
          name:            row.accessory_name,
          brand:           row.accessory_brand,
          description:     row.accessory_description,
          imageUrl:        imageUrl || null,
          basePrice:       mrp || null,
          sellingPrice,
          price:           sellingPrice,
          discountPercent: discPct,
          discountAmount:  discAmt,
          isDiscounted:    discAmt > 0,
          durationMins:    null,
          categoryKey:     'accessories',
        });
      }
    } else if (itemsType === 'product') {
      for (const row of svcResult.rows) {
        if (!itemsByWorkshop[row.workshop_id]) itemsByWorkshop[row.workshop_id] = [];
        const basePrice = toNumber(row.product_original_price);
        const sellingPrice = toNumber(row.product_price);
        const discAmt = basePrice > sellingPrice ? Number((basePrice - sellingPrice).toFixed(2)) : 0;
        const discPct = basePrice > 0 && sellingPrice < basePrice ? Number((((basePrice - sellingPrice) / basePrice) * 100).toFixed(2)) : toNumber(row.product_discount_pct);

        itemsByWorkshop[row.workshop_id].push({
          id:              row.product_id,
          productId:       row.product_id,
          name:            row.product_name,
          brand:           row.product_brand,
          description:     row.product_description,
          imageUrl:        row.product_image_url || null,
          basePrice:       basePrice || null,
          sellingPrice,
          price:           sellingPrice,
          discountPercent: discPct,
          discountAmount:  discAmt,
          isDiscounted:    discAmt > 0,
          durationMins:    null,
          categoryKey:     fixedCategoryKey,
        });
      }
    } else {
      for (const row of svcResult.rows) {
        if (!itemsByWorkshop[row.workshop_id]) itemsByWorkshop[row.workshop_id] = [];
        const basePrice = toNumber(row.base_price);
        const sellingPrice = toNumber(row.selling_price);
        itemsByWorkshop[row.workshop_id].push({
          id:              row.workshop_service_id,
          serviceId:       row.service_id,
          name:            row.service_name,
          imageUrl:        row.image_url || null,
          basePrice:       basePrice || null,
          sellingPrice,
          price:           sellingPrice,
          discountPercent: toNumber(row.discount_percent),
          discountAmount:  basePrice > sellingPrice ? Number((basePrice - sellingPrice).toFixed(2)) : 0,
          isDiscounted:    basePrice > 0 && sellingPrice < basePrice,
          durationMins:    row.duration_mins ? toNumber(row.duration_mins) : null,
          categoryKey:     row.service_category_key,
        });
      }
    }

    const workshopMetaMap = {};
    for (const row of svcResult.rows) {
      if (!workshopMetaMap[row.workshop_id]) {
        workshopMetaMap[row.workshop_id] = row;
      }
    }

    const items = [];
    for (const wid of workshopIds) {
      const meta = workshopMetaMap[wid];
      const wItems = itemsByWorkshop[wid] || [];
      if (wItems.length > 0) {
        const item = wItems[0];
        items.push({
         
          workshop: {
            id: meta.workshop_id,
            name: meta.workshop_name,
            address: meta.workshop_address,
            city: meta.workshop_city,
            state: meta.workshop_state,
            pincode: meta.workshop_pincode,
            lat: toFiniteOrNull(meta.latitude),
            lng: toFiniteOrNull(meta.longitude),
            imageUrl: meta.workshop_image_url || null,
            vehicleType: meta.workshop_vehicle_types || [],
            supportsPickup: meta.supports_pickup,
            supportsEmergency: meta.supports_emergency,
            supportsTow: meta.supports_tow,
            rating: toNumber(meta.workshop_rating),
            totalReviews: toNumber(meta.workshop_total_reviews),
            distance_meters: meta.distance_meters != null ? toNumber(meta.distance_meters) : null,
            brandsByService: productBrandsMap[wid] || {},
            allServiceKeys: otherCategoriesMap[wid] || [],
          },
        });
      }
    }

    const fixedCat = categoryCatalog.byKey.get(fixedCategoryKey);
    return ApiResponse.success(res, {
      categoryKey: fixedCat.categoryKey,
      label: fixedCat.label,
      items: items,
    });
  } catch (err) {
    next(err);
  }
});

// ─── ROUTE: GET p/ai/v1/services/grouped ─────────────────────────────────────
// Returns all 7 fixed categories, each with a flat list of (workshop + service) items.
// Used on the home screen for the category overview grid — unchanged from original.

router.get('/grouped', optionalAuth, async (req, res, next) => {
  try {
    const categoryCatalog = await getCategoryCatalog();
    const cityFilter = typeof req.query.city === 'string'
      ? req.query.city.trim().replace(/\s+/g, ' ') : '';
    const preferredVehicleType = await resolvePreferredVehicleType(req);
    const userCoords = await resolveUserCoordinates(req);

    const params = [preferredVehicleType];
    let cityClause = '';
    let distanceExpr = 'NULL::numeric';
    
    let servicesOrderBy = 's.category ASC, s.name ASC, COALESCE(ws.selling_price, ws.price) ASC';
    let productsOrderBy = 'wp.category ASC, wp.name ASC, wp.price ASC';
    let accessoriesOrderBy = 'va.name ASC, va.selling_price ASC';

    if (cityFilter) {
      params.push(cityFilter);
      cityClause = `AND LOWER(TRIM(w.city)) = LOWER($${params.length})`;
    }

    if (userCoords) {
      params.push(userCoords.lng, userCoords.lat);
      const lngIdx = params.length - 1;
      const latIdx = params.length;
      distanceExpr = `ST_Distance(w.location::geography, ST_SetSRID(ST_MakePoint($${lngIdx}::numeric, $${latIdx}::numeric), 4326)::geography)::numeric`;
      servicesOrderBy = `distance_meters ASC NULLS LAST, s.category ASC, s.name ASC, COALESCE(ws.selling_price, ws.price) ASC`;
      productsOrderBy = `distance_meters ASC NULLS LAST, wp.category ASC, wp.name ASC, wp.price ASC`;
      accessoriesOrderBy = `distance_meters ASC NULLS LAST, va.name ASC, va.selling_price ASC`;
    }

    const servicesSQL = `
      SELECT
        ws.id AS workshop_service_id,
        s.id AS service_id,
        s.name AS service_name,
        s.category,
        ws.base_price,
        COALESCE(ws.selling_price, ws.price) AS selling_price,
        COALESCE(ws.discount_price, ws.selling_price, ws.price) AS discount_price,
        ws.duration_mins,
        ws.image_url,
        w.id AS workshop_id,
        w.name AS workshop_name,
        w.address AS workshop_address,
        w.city AS workshop_city,
        w.state AS workshop_state,
        w.pincode AS workshop_pincode,
        w.latitude,
        w.longitude,
        w.workshop_photo AS workshop_image_url,
        w.vehicle_types AS workshop_vehicle_types,
        w.supports_pickup,
        w.supports_emergency,
        w.supports_tow,
        COALESCE(w.rating_avg, 0)::numeric(10,2) AS workshop_rating,
        COALESCE(w.total_reviews, 0)::int AS workshop_total_reviews,
        ${distanceExpr} AS distance_meters,
        CASE
          WHEN ws.base_price IS NOT NULL AND ws.base_price > 0
            AND COALESCE(ws.selling_price, ws.price) < ws.base_price
          THEN ROUND(((ws.base_price - COALESCE(ws.selling_price, ws.price)) / ws.base_price) * 100, 2)
          ELSE COALESCE(ws.discount_percent, 0)
        END AS discount_percent
      FROM services s
      JOIN workshop_services ws ON ws.service_id = s.id AND ws.is_available = true
      JOIN workshops w
        ON w.id = ws.workshop_id
        AND w.is_active = true AND w.deleted_at IS NULL AND w.approval_status = 'approved'
      WHERE s.is_active = true
        AND (
          $1::text IS NULL
          OR $1::text = ANY(COALESCE(s.vehicle_types, '{}'::text[]))
          OR ($1::text IN ('car', 'suv', 'truck') AND '4W' = ANY(COALESCE(s.vehicle_types, '{}'::text[])))
          OR ($1::text IN ('bike', 'scooter') AND '2W' = ANY(COALESCE(s.vehicle_types, '{}'::text[])))
          OR CARDINALITY(COALESCE(s.vehicle_types, '{}'::text[])) = 0
        )
        AND (
          $1::text IS NULL
          OR $1::text = ANY(COALESCE(w.vehicle_types, '{}'::text[]))
          OR ($1::text IN ('car', 'suv', 'truck') AND '4W' = ANY(COALESCE(w.vehicle_types, '{}'::text[])))
          OR ($1::text IN ('bike', 'scooter') AND '2W' = ANY(COALESCE(w.vehicle_types, '{}'::text[])))
          OR CARDINALITY(COALESCE(w.vehicle_types, '{}'::text[])) = 0
        )
        ${cityClause}
      ORDER BY ${servicesOrderBy}
    `;

    const productsSQL = `
      SELECT
        wp.id AS product_id,
        wp.name AS product_name,
        wp.category AS product_category,
        wp.brand AS product_brand,
        wp.description AS product_description,
        wp.image_url AS product_image_url,
        wp.price AS product_price,
        wp.original_price AS product_original_price,
        wp.discount_pct AS product_discount_pct,
        w.id AS workshop_id,
        w.name AS workshop_name,
        w.address AS workshop_address,
        w.city AS workshop_city,
        w.state AS workshop_state,
        w.pincode AS workshop_pincode,
        w.latitude,
        w.longitude,
        w.workshop_photo AS workshop_image_url,
        w.vehicle_types AS workshop_vehicle_types,
        w.supports_pickup,
        w.supports_emergency,
        w.supports_tow,
        COALESCE(w.rating_avg, 0)::numeric(10,2) AS workshop_rating,
        COALESCE(w.total_reviews, 0)::int AS workshop_total_reviews,
        ${distanceExpr} AS distance_meters
      FROM workshop_products wp
      JOIN workshops w
        ON w.id = wp.workshop_id
        AND w.is_active = true AND w.deleted_at IS NULL AND w.approval_status = 'approved'
      WHERE wp.deleted_at IS NULL AND wp.in_stock = true
        AND (
          $1::text IS NULL
          OR $1::text = ANY(COALESCE(wp.vehicle_types, '{}'::text[]))
          OR ($1::text IN ('car', 'suv', 'truck') AND '4W' = ANY(COALESCE(wp.vehicle_types, '{}'::text[])))
          OR ($1::text IN ('bike', 'scooter') AND '2W' = ANY(COALESCE(wp.vehicle_types, '{}'::text[])))
          OR CARDINALITY(COALESCE(wp.vehicle_types, '{}'::text[])) = 0
        )
        AND (
          $1::text IS NULL
          OR $1::text = ANY(COALESCE(w.vehicle_types, '{}'::text[]))
          OR ($1::text IN ('car', 'suv', 'truck') AND '4W' = ANY(COALESCE(w.vehicle_types, '{}'::text[])))
          OR ($1::text IN ('bike', 'scooter') AND '2W' = ANY(COALESCE(w.vehicle_types, '{}'::text[])))
          OR CARDINALITY(COALESCE(w.vehicle_types, '{}'::text[])) = 0
        )
        ${cityClause}
      ORDER BY ${productsOrderBy}
    `;

    const accessoriesSQL = `
      SELECT
        va.id AS accessory_id,
        va.name AS accessory_name,
        va.brand AS accessory_brand,
        va.description AS accessory_description,
        va.media AS accessory_media,
        va.mrp AS accessory_mrp,
        va.selling_price AS accessory_selling_price,
        w.id AS workshop_id,
        w.name AS workshop_name,
        w.address AS workshop_address,
        w.city AS workshop_city,
        w.state AS workshop_state,
        w.pincode AS workshop_pincode,
        w.latitude,
        w.longitude,
        w.workshop_photo AS workshop_image_url,
        w.vehicle_types AS workshop_vehicle_types,
        w.supports_pickup,
        w.supports_emergency,
        w.supports_tow,
        COALESCE(w.rating_avg, 0)::numeric(10,2) AS workshop_rating,
        COALESCE(w.total_reviews, 0)::int AS workshop_total_reviews,
        ${distanceExpr} AS distance_meters
      FROM vendor_accessories va
      JOIN workshops w
        ON w.id = va.workshop_id
        AND w.is_active = true AND w.deleted_at IS NULL AND w.approval_status = 'approved'
      WHERE va.is_active = true
        AND (
          $1::text IS NULL
          OR $1::text = ANY(COALESCE(va.vehicle_types, '{}'::text[]))
          OR ($1::text IN ('car', 'suv', 'truck') AND '4W' = ANY(COALESCE(va.vehicle_types, '{}'::text[])))
          OR ($1::text IN ('bike', 'scooter') AND '2W' = ANY(COALESCE(va.vehicle_types, '{}'::text[])))
          OR CARDINALITY(COALESCE(va.vehicle_types, '{}'::text[])) = 0
        )
        AND (
          $1::text IS NULL
          OR $1::text = ANY(COALESCE(w.vehicle_types, '{}'::text[]))
          OR ($1::text IN ('car', 'suv', 'truck') AND '4W' = ANY(COALESCE(w.vehicle_types, '{}'::text[])))
          OR ($1::text IN ('bike', 'scooter') AND '2W' = ANY(COALESCE(w.vehicle_types, '{}'::text[])))
          OR CARDINALITY(COALESCE(w.vehicle_types, '{}'::text[])) = 0
        )
        ${cityClause}
      ORDER BY ${accessoriesOrderBy}
    `;

    const [servicesResult, productsResult, accessoriesResult] = await Promise.all([
      query(servicesSQL, params),
      query(productsSQL, params),
      query(accessoriesSQL, params),
    ]);

    const grouped = new Map(categoryCatalog.categories.map((g) => [
      g.categoryKey,
      { categoryKey: g.categoryKey, label: g.label, items: [] }
    ]));

    const seenWorkshopsPerCategory = {};

    // 1. Process Services
    for (const row of servicesResult.rows) {
      const rawKey = normalizeCategoryKey(row.category);
      const key = categoryCatalog.aliasToKey.get(rawKey) || rawKey;
      const target = grouped.get(key);
      if (!target) continue;

      if (!seenWorkshopsPerCategory[key]) seenWorkshopsPerCategory[key] = new Set();
      if (seenWorkshopsPerCategory[key].has(row.workshop_id)) continue;
      seenWorkshopsPerCategory[key].add(row.workshop_id);

      const basePrice = toNumber(row.base_price);
      const sellingPrice = toNumber(row.selling_price);
      const discountPercent = Math.max(0, toNumber(row.discount_percent));
      const discountAmount = Math.max(0, basePrice - sellingPrice);

      target.items.push({
        id:           row.workshop_service_id,
        serviceId:    row.service_id,
        name:         row.service_name,
        imageUrl:     row.image_url || null,
        basePrice:    basePrice || null,
        sellingPrice,
        price:        sellingPrice,
        discountPrice: toNumber(row.discount_price),
        discountPercent,
        discountAmount,
        isDiscounted: discountAmount > 0,
        durationMins: row.duration_mins,
        categoryKey:  key,
        workshop: {
          id:           row.workshop_id,
          name:         row.workshop_name,
          address:      row.workshop_address,
          city:         row.workshop_city,
          state:        row.workshop_state,
          pincode:      row.workshop_pincode || null,
          lat:          toFiniteOrNull(row.latitude),
          lng:          toFiniteOrNull(row.longitude),
          imageUrl:     row.workshop_image_url || null,
          vehicleType:  row.workshop_vehicle_types || [],
          supportsPickup: row.supports_pickup || false,
          supportsEmergency: row.supports_emergency || false,
          supportsTow:  row.supports_tow || false,
          distance_meters:   row.distance_meters != null ? toNumber(row.distance_meters) : null,
          rating:       toNumber(row.workshop_rating),
          totalReviews: toNumber(row.workshop_total_reviews),
        },
      });
    }

    // 2. Process Products
    for (const row of productsResult.rows) {
      const rawKey = normalizeCategoryKey(row.product_category);
      const key = categoryCatalog.aliasToKey.get(rawKey) || rawKey;
      const target = grouped.get(key);
      if (!target) continue;

      if (!seenWorkshopsPerCategory[key]) seenWorkshopsPerCategory[key] = new Set();
      if (seenWorkshopsPerCategory[key].has(row.workshop_id)) continue;
      seenWorkshopsPerCategory[key].add(row.workshop_id);

      const basePrice = toNumber(row.product_original_price);
      const sellingPrice = toNumber(row.product_price);
      const discountPercent = Math.max(0, toNumber(row.product_discount_pct));
      const discountAmount = Math.max(0, basePrice - sellingPrice);

      target.items.push({
        id:              row.product_id,
        productId:       row.product_id,
        name:            row.product_name,
        brand:           row.product_brand,
        description:     row.product_description,
        imageUrl:        row.product_image_url || null,
        basePrice:       basePrice || null,
        sellingPrice,
        price:           sellingPrice,
        discountPercent,
        discountAmount,
        isDiscounted:    discountAmount > 0,
        durationMins:    null,
        categoryKey:     key,
        workshop: {
          id:           row.workshop_id,
          name:         row.workshop_name,
          address:      row.workshop_address,
          city:         row.workshop_city,
          state:        row.workshop_state,
          pincode:      row.workshop_pincode || null,
          lat:          toFiniteOrNull(row.latitude),
          lng:          toFiniteOrNull(row.longitude),
          imageUrl:     row.workshop_image_url || null,
          vehicleType:  row.workshop_vehicle_types || [],
          supportsPickup: row.supports_pickup || false,
          supportsEmergency: row.supports_emergency || false,
          supportsTow:  row.supports_tow || false,
          distance_meters:   row.distance_meters != null ? toNumber(row.distance_meters) : null,
          rating:       toNumber(row.workshop_rating),
          totalReviews: toNumber(row.workshop_total_reviews),
        },
      });
    }

    // 3. Process Accessories
    for (const row of accessoriesResult.rows) {
      const key = 'accessories';
      const target = grouped.get(key);
      if (!target) continue;

      if (!seenWorkshopsPerCategory[key]) seenWorkshopsPerCategory[key] = new Set();
      if (seenWorkshopsPerCategory[key].has(row.workshop_id)) continue;
      seenWorkshopsPerCategory[key].add(row.workshop_id);

      const mrp = toNumber(row.accessory_mrp);
      const sellingPrice = toNumber(row.accessory_selling_price);
      
      const firstMedia = row.accessory_media && row.accessory_media.images && row.accessory_media.images[0] ? row.accessory_media.images[0] : null;
      const imageUrl = firstMedia ? firstMedia.url : (row.accessory_media && row.accessory_media[0] ? row.accessory_media[0].url : null);
      
      const discountAmount = mrp > sellingPrice ? Number((mrp - sellingPrice).toFixed(2)) : 0;
      const discountPercent = mrp > 0 && sellingPrice < mrp ? Number((((mrp - sellingPrice) / mrp) * 100).toFixed(2)) : 0;

      target.items.push({
        id:              row.accessory_id,
        accessoryId:     row.accessory_id,
        name:            row.accessory_name,
        brand:           row.accessory_brand,
        description:     row.accessory_description,
        imageUrl:        imageUrl || null,
        basePrice:       mrp || null,
        sellingPrice,
        price:           sellingPrice,
        discountPercent,
        discountAmount,
        isDiscounted:    discountAmount > 0,
        durationMins:    null,
        categoryKey:     key,
        workshop: {
          id:           row.workshop_id,
          name:         row.workshop_name,
          address:      row.workshop_address,
          city:         row.workshop_city,
          state:        row.workshop_state,
          pincode:      row.workshop_pincode || null,
          lat:          toFiniteOrNull(row.latitude),
          lng:          toFiniteOrNull(row.longitude),
          imageUrl:     row.workshop_image_url || null,
          vehicleType:  row.workshop_vehicle_types || [],
          supportsPickup: row.supports_pickup || false,
          supportsEmergency: row.supports_emergency || false,
          supportsTow:  row.supports_tow || false,
          distance_meters:   row.distance_meters != null ? toNumber(row.distance_meters) : null,
          rating:       toNumber(row.workshop_rating),
          totalReviews: toNumber(row.workshop_total_reviews),
        },
      });
    }

    return ApiResponse.success(res, Array.from(grouped.values()));
  } catch (err) {
    next(err);
  }
});

module.exports = router;