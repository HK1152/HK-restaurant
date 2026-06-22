'use strict';

const { query } = require('../../config/database');
const AppError = require('../../shared/errors/AppError');
const { getCategoryCatalog, normalizeCategoryKey } = require('../../shared/utils/category.util');

const toNumber = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const toFiniteOrNull = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const resolveCatalogKey = (raw, catalog) => {
  const key = normalizeCategoryKey(raw);
  return catalog.aliasToKey.get(key) || key;
};

const resolveOpenStatus = async (workshopId) => {
  try {
    const r = await query(
      `SELECT working_hours_start_time, working_hours_close_time, leave_day
       FROM workshops
       WHERE id = $1 AND deleted_at IS NULL`,
      [workshopId]
    );
    if (!r.rows.length) return { openNow: null, timing: null };

    const row = r.rows[0];
    const today = new Date().toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase();
    if (row.leave_day && String(row.leave_day).toLowerCase() === today) return { openNow: false, timing: 'Closed today' };

    const fmt = (t) => {
      if (!t) return '';
      const [h, m] = t.split(':').map(Number);
      const ampm = h >= 12 ? 'PM' : 'AM';
      return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${ampm}`;
    };

    const now      = new Date();
    const [oh, om] = (row.working_hours_start_time || '09:00').split(':').map(Number);
    const [ch, cm] = (row.working_hours_close_time || '21:00').split(':').map(Number);
    const nowMins   = now.getHours() * 60 + now.getMinutes();
    const openNow   = nowMins >= oh * 60 + om && nowMins < ch * 60 + cm;

    return { openNow, timing: `${fmt(row.working_hours_start_time)} – ${fmt(row.working_hours_close_time)}` };
  } catch {
    return { openNow: null, timing: null };
  }
};

const getWorkshopProfile = async (id) => {
  const wsResult = await query(
    `SELECT
       w.id, w.name, w.address, w.city, w.state, w.pincode,
       w.latitude, w.longitude,
       w.vehicle_types, w.supports_pickup, w.supports_emergency, w.supports_tow,
       w.workshop_photo, w.owner_photo,
       w.rating_avg, w.total_reviews,
       u.mobile AS owner_mobile
     FROM workshops w
     LEFT JOIN users u ON u.id = w.owner_id
     WHERE w.id = $1
       AND w.is_active = true AND w.deleted_at IS NULL AND w.approval_status = 'approved'`,
    [id]
  );
  if (!wsResult.rows.length) throw new AppError('Workshop not found', 404);

  const w = wsResult.rows[0];

  const photos = [];
  if (w.workshop_photo) photos.push(w.workshop_photo);
  try {
    const extra = await query(
      `SELECT photo_url FROM workshop_photos WHERE workshop_id = $1 ORDER BY display_order ASC`,
      [id]
    );
    for (const p of extra.rows) {
      if (p.photo_url && !photos.includes(p.photo_url)) photos.push(p.photo_url);
    }
  } catch { /* workshop_photos table optional */ }

  const { openNow, timing } = await resolveOpenStatus(id);

  const categoryCatalog = await getCategoryCatalog();

  const svcResult = await query(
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
  );

  const servicesByCategory = {};
  const serviceCategoryKeySet = new Set();

  for (const row of svcResult.rows) {
    const fixedKey = resolveCatalogKey(row.raw_cat_key, categoryCatalog);
    serviceCategoryKeySet.add(fixedKey);
    if (!servicesByCategory[fixedKey]) servicesByCategory[fixedKey] = [];
    const basePrice    = toNumber(row.base_price);
    const sellingPrice = toNumber(row.selling_price);
    servicesByCategory[fixedKey].push({
      id:              row.workshop_service_id,
      serviceId:       row.service_id,
      name:            row.name,
      description:     row.description || null,
      basePrice:       basePrice || null,
      sellingPrice,
      price:           sellingPrice,
      discountPrice:   toNumber(row.discount_price),
      discountPercent: toNumber(row.discount_percent),
      discountAmount:  basePrice > sellingPrice ? Number((basePrice - sellingPrice).toFixed(2)) : 0,
      isDiscounted:    basePrice > 0 && sellingPrice < basePrice,
      durationMins:    row.duration_mins ? toNumber(row.duration_mins) : null,
    });
  }

  const brandResult = await query(
    `SELECT
       regexp_replace(lower(trim(category)), '[^a-z0-9]+', '_', 'g') AS raw_category,
       array_agg(DISTINCT brand ORDER BY brand) AS brands
     FROM workshop_products
     WHERE workshop_id = $1 AND deleted_at IS NULL AND in_stock = true
     GROUP BY raw_category`,
    [id]
  );

  const brandsByService = {};
  for (const row of brandResult.rows) {
    const normalizedCategory = resolveCatalogKey(row.raw_category, categoryCatalog);
    if (normalizedCategory !== 'accessories') {
      brandsByService[normalizedCategory] = row.brands;
    }
    serviceCategoryKeySet.add(normalizedCategory);
  }

  const accessoriesBrandResult = await query(
    `SELECT 
       array_agg(DISTINCT brand ORDER BY brand) AS brands
     FROM vendor_accessories
     WHERE workshop_id = $1 AND is_active = true AND stock > 0`,
    [id]
  );
  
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

  return {
    id:           w.id,
    name:         w.name,
    photos,
    rating:       toNumber(w.rating_avg),
    review_count: toNumber(w.total_reviews),
    address:      w.address,
    city:         w.city,
    state:        w.state,
    pincode:      w.pincode,
    lat:          toFiniteOrNull(w.latitude),
    lng:          toFiniteOrNull(w.longitude),
    phone:        w.owner_mobile || null,
    open_now:     openNow,
    timing,
    vehicle_types:       w.vehicle_types    || [],
    supports_pickup:     w.supports_pickup,
    supports_emergency:  w.supports_emergency,
    supports_tow:        w.supports_tow,
    services,
    brands_by_service:   normalizedBrandsByService,
    servicesByCategory, // Added this but can be omitted in some views
  };
};

module.exports = {
  getWorkshopProfile,
};
