'use strict';

const repo     = require('./vendor.accessory.repository');
const AppError = require('../../shared/errors/AppError');
const { parsePagination } = require('../../shared/utils/pagination.util');

// ── Every vendor call must have a workshop ───────────────────
const getWorkshopOrThrow = async (userId) => {
  const ws = await repo.getWorkshopByOwner(userId);
  if (!ws) throw new AppError('No workshop found for this vendor', 404);
  return ws;
};

// ── Price guard ──────────────────────────────────────────────
const validatePrice = (sellingPrice, mrp, label = '') => {
  if (Number(sellingPrice) > Number(mrp)) {
    throw new AppError(`selling_price cannot exceed mrp${label ? ` (${label})` : ''}`, 400);
  }
};

// ─────────────────────────────────────────────────────────────
// CATEGORIES  (global — vendor just fetches, no write)
// ─────────────────────────────────────────────────────────────

const getCategoryTree = async () => {
  return repo.getCategoryTree();
};

// ─────────────────────────────────────────────────────────────
// PRODUCTS
// ─────────────────────────────────────────────────────────────

const createProduct = async (userId, payload) => {
  const ws = await getWorkshopOrThrow(userId);
  validatePrice(payload.sellingPrice, payload.mrp, payload.name);
  // normalize gst fields
  if (payload.gstPercent != null) payload.gstPercent = Number(payload.gstPercent);
  payload.gstIncluded = !!payload.gstIncluded;
  return repo.createProduct(ws.id, payload);
};

const updateProduct = async (userId, productId, payload) => {
  const ws = await getWorkshopOrThrow(userId);
  if (payload.sellingPrice != null && payload.mrp != null) {
    validatePrice(payload.sellingPrice, payload.mrp, productId);
  }
  if (payload.gstPercent != null) payload.gstPercent = Number(payload.gstPercent);
  if (payload.gstIncluded !== undefined) payload.gstIncluded = !!payload.gstIncluded;
  const row = await repo.updateProduct(ws.id, productId, payload);
  if (!row) throw new AppError('Product not found', 404);
  return row;
};

const getProduct = async (userId, productId) => {
  const ws  = await getWorkshopOrThrow(userId);
  const row = await repo.getProductById(ws.id, productId);
  if (!row) throw new AppError('Product not found', 404);
  return row;
};

const listProducts = async (userId, query) => {
  const ws = await getWorkshopOrThrow(userId);
  const { page, limit, offset } = parsePagination(query);

  const result = await repo.listProducts(ws.id, {
    limit,
    offset,
    q:             query.q,
    categoryId:    query.categoryId,
    subcategoryId: query.subcategoryId,
    vehicleType:   query.vehicleType,
    lowStock:      query.lowStock === 'true',
  });

  return { ...result, page, limit };
};

const deleteProduct = async (userId, productId) => {
  const ws  = await getWorkshopOrThrow(userId);
  const row = await repo.deleteProduct(ws.id, productId);
  if (!row) throw new AppError('Product not found', 404);
};

const getPublicAccessories = async (workshopId, query) => {
  const rows = await repo.getPublicAccessories(workshopId, query.categoryId, query.subcategoryId);
  
  return rows.map(row => {
    const firstMedia = row.media && row.media.images && row.media.images[0] ? row.media.images[0] : null;
    const imageUrl = firstMedia ? firstMedia.url : (row.media && row.media[0] ? row.media[0].url : null);
    
    return {
      id: row.id,
      name: row.name,
      brand: row.brand,
      category: 'accessories',
      item_type: 'product',
      description: row.description,
      image_url: imageUrl,
      specs: {
        sku: row.sku,
        compatible_makes: row.compatible_makes || [],
        compatible_models: row.compatible_models || []
      },
      price: Number(row.selling_price),
      original_price: row.mrp ? Number(row.mrp) : null,
      discount_pct: row.mrp && row.mrp > row.selling_price 
        ? Math.round(((row.mrp - row.selling_price) / row.mrp) * 100) 
        : 0,
      in_stock: row.stock > 0,
      service_id: null,
      duration_mins: null,
      vehicle_types: row.vehicle_types || []
    };
  });
};

const getWorkshopSubcategories = async (workshopId) => {
  const rows = await repo.getWorkshopSubcategories(workshopId);

  const categories = [];
  const catMap = new Map();
  const subMap = new Map();

  for (const row of rows) {
    if (!catMap.has(row.category_id)) {
      const cat = {
        category_id: row.category_id,
        category_name: row.category_name,
        category_slug: row.category_slug,
        subcategories: []
      };
      catMap.set(row.category_id, cat);
      categories.push(cat);
    }
    const category = catMap.get(row.category_id);

    const subKey = `${row.category_id}-${row.subcategory_id}`;
    if (!subMap.has(subKey)) {
      const sub = {
        subcategory_id: row.subcategory_id,
        subcategory_name: row.subcategory_name,
        subcategory_slug: row.subcategory_slug,
        products: []
      };
      subMap.set(subKey, sub);
      category.subcategories.push(sub);
    }
    const subcategory = subMap.get(subKey);

    const firstMedia = row.media && row.media.images && row.media.images[0] ? row.media.images[0] : null;
    const imageUrl = firstMedia ? firstMedia.url : (row.media && row.media[0] ? row.media[0].url : null);

    subcategory.products.push({
      id: row.product_id,
      name: row.product_name,
      brand: row.brand,
      description: row.description,
      image_url: imageUrl,
      sku: row.sku,
      price: Number(row.selling_price),
      original_price: row.mrp ? Number(row.mrp) : null,
      discount_pct: row.mrp && row.mrp > row.selling_price 
        ? Math.round(((row.mrp - row.selling_price) / row.mrp) * 100) 
        : 0,
      in_stock: row.stock > 0
    });
  }

  return categories;
};

// ─────────────────────────────────────────────────────────────
// VARIANTS
// ─────────────────────────────────────────────────────────────

const upsertVariant = async (userId, productId, payload) => {
  await getWorkshopOrThrow(userId);
  validatePrice(payload.sellingPrice, payload.mrp, `variant of ${productId}`);
  return repo.upsertVariant(productId, payload);
};

const listVariants = async (userId, productId) => {
  await getWorkshopOrThrow(userId);
  return repo.listVariants(productId);
};

const deleteVariant = async (userId, variantId) => {
  const ws  = await getWorkshopOrThrow(userId);
  const row = await repo.deleteVariant(variantId, ws.id);
  if (!row) throw new AppError('Variant not found', 404);
};

module.exports = {
  getCategoryTree,
  createProduct,
  updateProduct,
  getProduct,
  listProducts,
  deleteProduct,
  upsertVariant,
  listVariants,
  deleteVariant,
  getPublicAccessories,
  getWorkshopSubcategories,
};