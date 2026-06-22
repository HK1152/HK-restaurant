'use strict';

const { query, getClient } = require('../../config/database');
const { uploadUrlToCloudinaryIfNeeded } = require('../../services/cloudinary.service');

// ─────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────
const toSlug = (str) =>
  String(str || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const getWorkshopByOwner = async (ownerId) => {
  const r = await query(
    `SELECT id FROM workshops WHERE owner_id = $1 AND deleted_at IS NULL LIMIT 1`,
    [ownerId]
  );
  return r.rows[0] || null;
};

// ─────────────────────────────────────────────────────────────
// GLOBAL CATEGORIES  (admin manages — vendor only reads)
// ─────────────────────────────────────────────────────────────

/**
 * Returns full tree for vendor dropdowns:
 * [ { id, name, slug, icon_url, subcategories: [ {id, name, slug} ] } ]
 */
const getCategoryTree = async () => {
  const [catsR, subsR] = await Promise.all([
    query(
      `SELECT id, name, slug, icon_url
       FROM accessory_categories
       WHERE is_active = true
       ORDER BY sort_order, name`
    ),
    query(
      `SELECT id, name, slug, category_id
       FROM accessory_subcategories
       WHERE is_active = true
       ORDER BY sort_order, name`
    ),
  ]);

  const subMap = {};
  for (const s of subsR.rows) {
    if (!subMap[s.category_id]) subMap[s.category_id] = [];
    subMap[s.category_id].push({ id: s.id, name: s.name, slug: s.slug });
  }

  return catsR.rows.map((c) => ({ ...c, subcategories: subMap[c.id] || [] }));
};

// ─────────────────────────────────────────────────────────────
// PRODUCTS
// ─────────────────────────────────────────────────────────────

const createProduct = async (workshopId, data) => {
  const slug = toSlug(data.name) + '-' + Date.now().toString(36); // unique slug

  const media = data.media || { images: [], thumbnail: null };
  if (media.thumbnail) {
    media.thumbnail = await uploadUrlToCloudinaryIfNeeded(media.thumbnail);
  }
  if (Array.isArray(media.images)) {
    media.images = await Promise.all(
      media.images.map(img => uploadUrlToCloudinaryIfNeeded(img))
    );
  }

  const r = await query(
    `INSERT INTO vendor_accessories (
       workshop_id, category_id, subcategory_id,
       name, slug, brand, sku, description,
       vehicle_types, compatible_makes, compatible_models,
       mrp, selling_price, stock, low_stock_threshold, media,
       gst_percent, gst_included
     ) VALUES (
       $1, $2, $3,
       $4, $5, $6, $7, $8,
       $9, $10, $11,
       $12, $13, $14, $15, $16,
       $17, $18
     ) RETURNING id, workshop_id, category_id, subcategory_id, name, slug, brand, sku, description, vehicle_types, compatible_makes, compatible_models, mrp, selling_price, stock, low_stock_threshold, media, gst_percent, gst_included, is_active, created_at, updated_at`,
    [
      workshopId,
      data.categoryId    || null,
      data.subcategoryId || null,
      data.name,
      slug,
      data.brand         || null,
      data.sku           || null,
      data.description   || null,
      data.vehicleTypes  || [],
      data.compatibleMakes  || [],
      data.compatibleModels || [],
      data.mrp,
      data.sellingPrice,
      data.stock             || 0,
      data.lowStockThreshold || 5,
      JSON.stringify(media),
      Number(data.gstPercent || 0),
      !!data.gstIncluded,
    ]
  );
  return r.rows[0];
};

const updateProduct = async (workshopId, productId, data) => {
  let media = data.media;
  if (media) {
    if (media.thumbnail) {
      media.thumbnail = await uploadUrlToCloudinaryIfNeeded(media.thumbnail);
    }
    if (Array.isArray(media.images)) {
      media.images = await Promise.all(
        media.images.map(img => uploadUrlToCloudinaryIfNeeded(img))
      );
    }
  }

  const r = await query(
    `UPDATE vendor_accessories SET
       category_id         = COALESCE($3,  category_id),
       subcategory_id      = COALESCE($4,  subcategory_id),
       name                = COALESCE($5,  name),
       brand               = COALESCE($6,  brand),
       sku                 = COALESCE($7,  sku),
       description         = COALESCE($8,  description),
       vehicle_types       = COALESCE($9,  vehicle_types),
       compatible_makes    = COALESCE($10, compatible_makes),
       compatible_models   = COALESCE($11, compatible_models),
       mrp                 = COALESCE($12, mrp),
       selling_price       = COALESCE($13, selling_price),
       stock               = COALESCE($14, stock),
       low_stock_threshold = COALESCE($15, low_stock_threshold),
       media               = COALESCE($16, media),
       gst_percent         = COALESCE($17, gst_percent),
       gst_included        = COALESCE($18, gst_included),
       is_active           = COALESCE($19, is_active),
       updated_at          = NOW()
     WHERE workshop_id = $1 AND id = $2
     RETURNING id, workshop_id, category_id, subcategory_id, name, slug, brand, sku, description, vehicle_types, compatible_makes, compatible_models, mrp, selling_price, stock, low_stock_threshold, media, gst_percent, gst_included, is_active, created_at, updated_at`,
    [
      workshopId, productId,
      data.categoryId, data.subcategoryId,
      data.name, data.brand, data.sku, data.description,
      data.vehicleTypes   || null,
      data.compatibleMakes  || null,
      data.compatibleModels || null,
      data.mrp, data.sellingPrice,
      data.stock, data.lowStockThreshold,
      media ? JSON.stringify(media) : null,
      Number(data.gstPercent ?? null),
      data.gstIncluded !== undefined ? !!data.gstIncluded : null,
      data.isActive,
    ]
  );
  return r.rows[0] || null;
};

const getProductById = async (workshopId, productId) => {
  const r = await query(
    `SELECT
       p.id, p.workshop_id, p.category_id, p.subcategory_id, p.name, p.slug, p.brand, p.sku, p.description,
       p.vehicle_types, p.compatible_makes, p.compatible_models,
       p.mrp, p.selling_price, p.stock, p.low_stock_threshold, p.media,
       p.gst_percent, p.gst_included,
       c.name  AS category_name,
       s.name  AS subcategory_name,
       COALESCE(
         json_agg(v ORDER BY v.created_at) FILTER (WHERE v.id IS NOT NULL),
         '[]'
       ) AS variants
     FROM vendor_accessories p
     LEFT JOIN accessory_categories    c ON c.id = p.category_id
     LEFT JOIN accessory_subcategories s ON s.id = p.subcategory_id
     LEFT JOIN vendor_accessory_variants v
       ON v.product_id = p.id AND v.is_active = true
     WHERE p.workshop_id = $1 AND p.id = $2
     GROUP BY p.id, c.name, s.name`,
     [workshopId, productId]
  );
  return r.rows[0] || null;
};

const listProducts = async (workshopId, { limit, offset, q, categoryId, subcategoryId, vehicleType, lowStock }) => {
  const params = [workshopId];
  const conditions = ['p.workshop_id = $1', 'p.is_active = true'];

  if (q) {
    params.push(`%${q}%`);
    conditions.push(`(p.name ILIKE $${params.length} OR p.brand ILIKE $${params.length} OR p.sku ILIKE $${params.length})`);
  }
  if (categoryId) {
    params.push(categoryId);
    conditions.push(`p.category_id = $${params.length}`);
  }
  if (subcategoryId) {
    params.push(subcategoryId);
    conditions.push(`p.subcategory_id = $${params.length}`);
  }
  if (vehicleType) {
    params.push(vehicleType);
    conditions.push(`$${params.length} = ANY(p.vehicle_types)`);
  }
  if (lowStock === true) {
    conditions.push(`p.stock <= p.low_stock_threshold`);
  }

  const WHERE = 'WHERE ' + conditions.join(' AND ');

  const countR = await query(
    `SELECT COUNT(*)::int AS total FROM vendor_accessories p ${WHERE}`,
    params
  );

  params.push(limit, offset);
  const rowsR = await query(
    `SELECT
         p.id, p.name, p.brand, p.sku,
         p.mrp, p.selling_price, p.stock, p.low_stock_threshold,
         p.vehicle_types, p.media,
         p.category_id, p.subcategory_id,
         p.gst_percent, p.gst_included,
       c.name AS category_name,
       s.name AS subcategory_name,
       COUNT(v.id)::int AS variant_count,
       p.created_at, p.updated_at
     FROM vendor_accessories p
     LEFT JOIN accessory_categories    c ON c.id = p.category_id
     LEFT JOIN accessory_subcategories s ON s.id = p.subcategory_id
     LEFT JOIN vendor_accessory_variants v ON v.product_id = p.id AND v.is_active = true
     ${WHERE}
     GROUP BY p.id, c.name, s.name
     ORDER BY p.updated_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return { rows: rowsR.rows, total: countR.rows[0].total };
};

const deleteProduct = async (workshopId, productId) => {
  const r = await query(
    `UPDATE vendor_accessories
     SET is_active = false, updated_at = NOW()
     WHERE workshop_id = $1 AND id = $2
     RETURNING id`,
    [workshopId, productId]
  );
  return r.rows[0] || null;
};

// ─────────────────────────────────────────────────────────────
// VARIANTS
// ─────────────────────────────────────────────────────────────

const upsertVariant = async (productId, data) => {
  // Build a readable label e.g. "Red / XL / Leather"
  const label = [data.color, data.size, data.material].filter(Boolean).join(' / ') || null;

  if (data.id) {
    const r = await query(
      `UPDATE vendor_accessory_variants SET
         size          = COALESCE($2, size),
         color         = COALESCE($3, color),
         material      = COALESCE($4, material),
         label         = COALESCE($5, label),
         sku           = COALESCE($6, sku),
         mrp           = COALESCE($7, mrp),
         selling_price = COALESCE($8, selling_price),
         stock         = COALESCE($9, stock),
         image_url     = COALESCE($10, image_url),
         is_active     = COALESCE($11, is_active),
         updated_at    = NOW()
      WHERE id = $1
      RETURNING id, product_id, size, color, material, label, sku, mrp, selling_price, stock, image_url, is_active, created_at, updated_at`,
      [
        data.id,
        data.size || null, data.color || null, data.material || null,
        label,
        data.sku  || null,
        data.mrp, data.sellingPrice, data.stock,
        data.imageUrl || null,
        data.isActive !== undefined ? data.isActive : null,
      ]
    );
    return r.rows[0];
  }

  const r = await query(
    `INSERT INTO vendor_accessory_variants
       (product_id, size, color, material, label, sku, mrp, selling_price, stock, image_url)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id, product_id, size, color, material, label, sku, mrp, selling_price, stock, image_url, is_active, created_at, updated_at`,
    [
      productId,
      data.size || null, data.color || null, data.material || null,
      label,
      data.sku || null,
      data.mrp, data.sellingPrice, data.stock || 0,
      data.imageUrl || null,
    ]
  );
  return r.rows[0];
};

const listVariants = async (productId) => {
  const r = await query(
    `SELECT id, product_id, size, color, material, label, sku, mrp, selling_price, stock, image_url, is_active, created_at, updated_at
     FROM vendor_accessory_variants
     WHERE product_id = $1 AND is_active = true
     ORDER BY created_at`,
    [productId]
  );
  return r.rows;
};

const getPublicAccessories = async (workshopId, categoryId, subcategoryId) => {
  const params = [workshopId];
  let conditions = 'p.workshop_id = $1 AND p.is_active = true AND p.stock > 0';

  if (categoryId) {
    params.push(categoryId);
    conditions += ` AND p.category_id = $${params.length}`;
  }
  let joinSubcat = '';
  if (subcategoryId) {
    const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (UUID_REGEX.test(subcategoryId)) {
      params.push(subcategoryId);
      conditions += ` AND p.subcategory_id = $${params.length}`;
    } else {
      params.push(subcategoryId);
      joinSubcat = 'LEFT JOIN accessory_subcategories sub ON sub.id = p.subcategory_id';
      conditions += ` AND LOWER(sub.name) = LOWER($${params.length})`;
    }
  }

  const r = await query(
    `SELECT
       p.id, p.name, p.brand, p.description,
       p.vehicle_types, p.mrp, p.selling_price, p.stock, p.media,
       c.slug AS category_slug,
       p.sku, p.compatible_makes, p.compatible_models
     FROM vendor_accessories p
     LEFT JOIN accessory_categories c ON c.id = p.category_id
     ${joinSubcat}
     WHERE ${conditions}
     ORDER BY p.brand, p.name`,
    params
  );
  return r.rows;
};

const getWorkshopSubcategories = async (workshopId) => {
  const r = await query(
    `SELECT 
       c.id AS category_id, c.name AS category_name, c.slug AS category_slug, c.sort_order AS c_sort,
       s.id AS subcategory_id, s.name AS subcategory_name, s.slug AS subcategory_slug, s.sort_order AS s_sort,
       p.id AS product_id, p.name AS product_name, p.brand, p.description,
       p.mrp, p.selling_price, p.stock, p.media, p.sku
     FROM vendor_accessories p
     JOIN accessory_subcategories s ON s.id = p.subcategory_id
     JOIN accessory_categories c ON c.id = p.category_id
     WHERE p.workshop_id = $1 AND p.is_active = true AND s.is_active = true
     ORDER BY c.sort_order, c.name, s.sort_order, s.name, p.brand, p.name`,
    [workshopId]
  );
  return r.rows;
};

const deleteVariant = async (variantId, workshopId) => {
  // Verify ownership via product → workshop before deleting
  const r = await query(
    `UPDATE vendor_accessory_variants v
     SET is_active = false, updated_at = NOW()
     FROM vendor_accessories p
     WHERE v.id = $1 AND v.product_id = p.id AND p.workshop_id = $2
     RETURNING v.id`,
    [variantId, workshopId]
  );
  return r.rows[0] || null;
};

module.exports = {
  getWorkshopByOwner,
  getCategoryTree,
  createProduct,
  updateProduct,
  getProductById,
  listProducts,
  deleteProduct,
  upsertVariant,
  listVariants,
  deleteVariant,
  getPublicAccessories,
  getWorkshopSubcategories,
};