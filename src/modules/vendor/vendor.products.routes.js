'use strict';

const router = require('express').Router();
const { validate } = require('../../middleware/validate.middleware');
const { uploadSingle } = require('../../middleware/upload.middleware');
const ApiResponse = require('../../shared/utils/response.util');
const { query } = require('../../config/database');
const { parsePagination } = require('../../shared/utils/pagination.util');
const { getCategoryCatalog, normalizeCategoryKey } = require('../../shared/utils/category.util');
const workshopRepo = require('../workshop/workshop.repository');
const { formatCloudinaryUrl, uploadUrlToCloudinaryIfNeeded } = require('../../services/cloudinary.service');
const {
  requireVendor,
  getWorkshop,
  addProductSchema,
  updateProductSchema,
  AppError,
} = require('./vendor.common');

router.use(...requireVendor);

const resolveCategory = async (rawCategory) => {
  if (!rawCategory) return null;
  const catalog = await getCategoryCatalog();
  const normalized = normalizeCategoryKey(rawCategory);
  return catalog.aliasToKey?.get(normalized) || normalized || null;
};

router.post('/products', validate(addProductSchema), async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const {
      category,
      name,
      brand,
      description,
      imageUrl,
      specs,
      price,
      originalPrice,
      discountPct,
      inStock,
      vehicleTypes,
      gstPercent,
      gstIncluded,
    } = req.body;

    const normalizedCategory = await resolveCategory(category);
    if (!normalizedCategory) throw new AppError('Invalid product category', 422);

    const catCheck = await query(
      `SELECT type FROM service_category_config WHERE category_key = $1 AND is_active = true`,
      [normalizedCategory]
    );

    if (catCheck.rows.length && catCheck.rows[0].type !== 'product') {
      throw new AppError(
        `"${normalizedCategory}" is a service category. Use /services for services.`,
        400
      );
    }

    let finalDiscountPct = discountPct ?? null;
    if (!finalDiscountPct && originalPrice && originalPrice > price) {
      finalDiscountPct = Number(
        (((originalPrice - price) / originalPrice) * 100).toFixed(2)
      );
    }

    const result = await query(
      `INSERT INTO workshop_products
         (workshop_id, category, name, brand, description, image_url, specs,
          price, original_price, discount_pct, in_stock, vehicle_types,
          gst_percent, gst_included)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING id, workshop_id, category, name, brand, description, image_url, specs,
                 price, original_price, discount_pct, in_stock, vehicle_types,
                 gst_percent, gst_included, created_at`,
      [
        workshop.id,
        normalizedCategory,
        name,
        brand,
        description || null,
        imageUrl ? await uploadUrlToCloudinaryIfNeeded(imageUrl) : null,
        JSON.stringify(specs || {}),
        price,
        originalPrice || null,
        finalDiscountPct || 0,
        inStock !== false,
        vehicleTypes || [],
        gstPercent || 0,
        gstIncluded || false,
      ]
    );

    const product = { ...result.rows[0] };
    delete product.image_url;
    product.imageUrl = result.rows[0].image_url;
    return ApiResponse.created(
      res,
      { ...product, _kind: 'product' },
      `Product "${name}" added`
    );
  } catch (error) {
    next(error);
  }
});

router.get('/products', async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const rawCategory = req.query.category;
    const category = rawCategory ? await resolveCategory(rawCategory) : null;

    if (rawCategory && !category) throw new AppError('Invalid category filter', 422);

    const { page, limit, offset } = parsePagination(req.query);
    const params = [workshop.id];
    let categoryClause = '';

    if (category) {
      params.push(category);
      categoryClause = `AND category = $${params.length}`;
    }

    params.push(limit, offset);

    const rows = await query(
      `SELECT id, workshop_id, category, name, brand, description, image_url, specs,
              price, original_price, discount_pct, in_stock, vehicle_types,
              gst_percent, gst_included, created_at, updated_at, deleted_at
       FROM workshop_products
       WHERE workshop_id = $1 AND deleted_at IS NULL
       ${categoryClause}
       ORDER BY category, brand, name
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    const countResult = await query(
      `SELECT COUNT(*)::int AS total FROM workshop_products
       WHERE workshop_id = $1 AND deleted_at IS NULL ${categoryClause}`,
      params.slice(0, params.length - 2)
    );

    const mapped = rows.rows.map((row) => {
      const copy = { ...row };
      delete copy.image_url;
      return { ...copy, imageUrl: row.image_url, _kind: 'product' };
    });
    return ApiResponse.paginated(res, mapped, {
      total: countResult.rows[0].total,
      page,
      limit,
    });
  } catch (error) {
    if (error.statusCode === 404 && error.message.includes('Workshop not registered')) {
      return ApiResponse.paginated(res, [], { total: 0, page: 1, limit: 10 });
    }
    next(error);
  }
});

router.put('/products/:id', validate(updateProductSchema), async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);

    const existing = await query(
      `SELECT id FROM workshop_products WHERE id = $1 AND workshop_id = $2 AND deleted_at IS NULL`,
      [req.params.id, workshop.id]
    );

    if (!existing.rows.length) throw new AppError('Product not found', 404);

    const {
      name,
      brand,
      description,
      imageUrl,
      specs,
      price,
      originalPrice,
      discountPct,
      inStock,
      vehicleTypes,
      gstPercent,
      gstIncluded,
    } = req.body;

    const updates = [];
    const params = [];
    let idx = 1;

    const add = (col, val) => {
      if (val !== undefined) {
        updates.push(`${col} = $${idx++}`);
        params.push(val);
      }
    };

    add('name', name);
    add('brand', brand);
    add('description', description ?? null);
    add('image_url', imageUrl ? await uploadUrlToCloudinaryIfNeeded(imageUrl) : null);
    add('specs', specs ? JSON.stringify(specs) : undefined);
    add('price', price);
    add('original_price', originalPrice ?? null);
    add('in_stock', inStock);
    add('vehicle_types', vehicleTypes);
    add('gst_percent', gstPercent);
    add('gst_included', gstIncluded);

    if (discountPct !== undefined) {
      updates.push(`discount_pct = $${idx++}`);
      params.push(discountPct);
    } else if (price && originalPrice && originalPrice > price) {
      const discountPercent = Number(
        (((originalPrice - price) / originalPrice) * 100).toFixed(2)
      );
      updates.push(`discount_pct = $${idx++}`);
      params.push(discountPercent);
    }

    updates.push('updated_at = NOW()');

    if (updates.length === 1) {
      return ApiResponse.success(res, existing.rows[0], 'No changes');
    }

    params.push(req.params.id);
    const result = await query(
      `UPDATE workshop_products SET ${updates.join(', ')} WHERE id = $${idx}
       RETURNING id, workshop_id, category, name, brand, description, image_url, specs,
                 price, original_price, discount_pct, in_stock, vehicle_types,
                 gst_percent, gst_included, created_at`,
      params
    );

    const product = { ...result.rows[0] };
    delete product.image_url;
    product.imageUrl = result.rows[0].image_url;
    return ApiResponse.success(
      res,
      { ...product, _kind: 'product' },
      'Product updated'
    );
  } catch (error) {
    next(error);
  }
});

router.delete('/products/:id', async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const result = await query(
      `UPDATE workshop_products SET deleted_at = NOW()
       WHERE id = $1 AND workshop_id = $2 AND deleted_at IS NULL
       RETURNING id`,
      [req.params.id, workshop.id]
    );

    if (!result.rows.length) throw new AppError('Product not found', 404);
    return ApiResponse.success(res, null, 'Product removed');
  } catch (error) {
    next(error);
  }
});

router.post(
  '/products/:id/upload-image',
  ...uploadSingle('image', 'vendors/products'),
  async (req, res, next) => {
    try {
      const workshop = await getWorkshop(req.user.id);
      const fileUrl = req.file?.location || req.file?.path;

      if (!fileUrl) throw new AppError('No image file provided', 400);

      const result = await query(
        `UPDATE workshop_products SET image_url = $1, updated_at = NOW()
         WHERE id = $2 AND workshop_id = $3 AND deleted_at IS NULL
         RETURNING id, image_url`,
        [fileUrl, req.params.id, workshop.id]
      );

      if (!result.rows.length) throw new AppError('Product not found', 404);
      return ApiResponse.success(res, { imageUrl: fileUrl }, 'Image uploaded');
    } catch (error) {
      next(error);
    }
  }
);

module.exports = router;
