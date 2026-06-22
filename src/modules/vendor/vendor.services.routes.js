// vendor.services.routes.js
'use strict';

const router = require('express').Router();
const { validate } = require('../../middleware/validate.middleware');
const { uploadSingle } = require('../../middleware/upload.middleware');
const ApiResponse = require('../../shared/utils/response.util');
const { query } = require('../../config/database');
const workshopRepo = require('../workshop/workshop.repository');
const { formatCloudinaryUrl, uploadUrlToCloudinaryIfNeeded } = require('../../services/cloudinary.service');
const {
  requireVendor,
  getWorkshop,
  addServiceSchema,
  updateServiceSchema,
  resolveSellingPrice,
  AppError,
} = require('./vendor.common');

router.use(...requireVendor);

// ── Category config ──────────────────────────────────────────
// Categories that route to workshop_products table
const PRODUCT_CATEGORY_KEYS = ['tyres_wheels', 'batteries', 'accessories'];
// Categories that route to workshop_services table
// general, ac_wiring, washer, dent_paint → workshop_services

const isProductCategory = (categoryKey) => PRODUCT_CATEGORY_KEYS.includes(categoryKey);

// ── Available Services ──────────────────────────────────────
router.get('/available-services', async (req, res, next) => {
  try {
    const availableServices = await query(
      `SELECT id, name, category, description, base_price, vehicle_types
       FROM services
       WHERE is_active = true
       ORDER BY name`
    );
    return ApiResponse.success(res, availableServices.rows, 'Available services retrieved');
  } catch (error) {
    next(error);
  }
});

// ── Service Categories ──────────────────────────────────────
router.get('/services/categories', async (req, res, next) => {
  try {
    const result = await query(
      `SELECT
         id, category_key, label, icon, color, type,
         description, suggested_brands, spec_fields,
         display_order, is_active
       FROM public.service_category_config
       WHERE is_active = true
         AND category_key != 'accessories'
       ORDER BY display_order NULLS LAST, label`
    );
    return ApiResponse.success(res, result.rows, 'Categories retrieved');
  } catch (error) {
    next(error);
  }
});

router.get('/services/categories/search', async (req, res, next) => {
  try {
    const searchQuery = req.query.q || '';
    const searchTerm = `%${searchQuery.toLowerCase()}%`;
    const result = await query(
      `SELECT id, category_key, label, icon, color, type, description, suggested_brands, spec_fields, display_order, is_active, created_at, updated_at
       FROM public.service_category_config
       WHERE is_active = true
         AND type = 'service'
         AND (LOWER(label) LIKE $1 OR LOWER(category_key) LIKE $1 OR LOWER(description) LIKE $1)
       ORDER BY display_order NULLS LAST, label`,
      [searchTerm]
    );
    return ApiResponse.success(res, result.rows, 'Search results');
  } catch (error) {
    next(error);
  }
});

// ── Add Service or Product ──────────────────────────────────
// Routing logic:
//   category IN (tyres_wheels, batteries) → workshop_products
//   category IN (general, ac_wiring, washer, dent_paint, ...) → workshop_services
router.post('/services', ...uploadSingle('image', 'workshop images'), async (req, res, next) => {
  try {
    const logger = require('../../config/logger');
    logger.info('[POST /services] req.body: ' + JSON.stringify(req.body));
    if (req.file) {
      const fileLog = { ...req.file };
      delete fileLog.buffer;
      logger.info('[POST /services] req.file: ' + JSON.stringify(fileLog));
    } else {
      logger.info('[POST /services] req.file: undefined');
    }
    const workshop = await getWorkshop(req.user.id);
    const categoryKey = req.body.category || 'general';

    if (isProductCategory(categoryKey)) {
      // ── Save to workshop_products ──────────────────────────
      const {
        name,
        brand,
        description,
        imageUrl,
        image_url,
        vehicleTypes,
        vehicle_types,
        specs,
        price,
        originalPrice,
        discountPct,
        gstPercent,
        gstIncluded,
        inStock,
      } = req.body;

      if (!name || !String(name).trim()) {
        throw new AppError('Product name is required.', 400);
      }

      const effectiveBrand = brand ? String(brand).trim() : null;
      const effectivePrice = price ? Number(price) : null;
      if (!effectivePrice || effectivePrice <= 0) {
        throw new AppError('Valid price is required.', 400);
      }

      let parsedSpecs = '{}';
      if (specs) {
        if (typeof specs === 'string') {
          try {
            parsedSpecs = JSON.stringify(JSON.parse(specs));
          } catch (e) {
            parsedSpecs = '{}';
          }
        } else {
          parsedSpecs = JSON.stringify(specs);
        }
      }

      let calculatedDiscountPct = discountPct ? Number(discountPct) : null;
      if (calculatedDiscountPct === null) {
        if (originalPrice && Number(originalPrice) > Number(price)) {
          calculatedDiscountPct = Number(
            (((Number(originalPrice) - Number(price)) / Number(originalPrice)) * 100).toFixed(2)
          );
        } else {
          calculatedDiscountPct = 0;
        }
      }

      const rawVehicles = vehicleTypes || vehicle_types || req.body['vehicleTypes[]'] || req.body['vehicle_types[]'];
      const vehiclesArr = Array.isArray(rawVehicles)
        ? rawVehicles
        : (rawVehicles ? [rawVehicles] : []);

      const activeInStock = inStock !== undefined ? (inStock === true || inStock === 'true') : true;

      const result = await query(
        `INSERT INTO public.workshop_products
           (workshop_id, category, name, brand, description, image_url,
            specs, price, original_price, discount_pct, in_stock,
            vehicle_types, gst_percent, gst_included)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::text[],$13,$14)
         RETURNING *`,
        [
          workshop.id,
          categoryKey,
          String(name).trim(),
          effectiveBrand,
          description ? String(description).trim() : null,
          (imageUrl || image_url) ? await uploadUrlToCloudinaryIfNeeded(String(imageUrl || image_url).trim()) : null,
          parsedSpecs,
          effectivePrice,
          originalPrice ? Number(originalPrice) : null,
          calculatedDiscountPct,
          activeInStock,
          vehiclesArr,
          gstPercent ? Number(gstPercent) : 0,
          gstIncluded === true || gstIncluded === 'true',
        ]
      );

      const product = { ...result.rows[0] };
      delete product.image_url;
      product.imageUrl = result.rows[0].image_url;
      return ApiResponse.created(res, { ...product, _kind: 'product' }, `Product "${result.rows[0].name}" added`);

    } else {
      // ── Save to workshop_services ──────────────────────────
      const {
        name,
        serviceName,
        serviceId,
        vendorDescription,
        description,
        imageUrl,
        image_url,
        basePrice,
        sellingPrice,
        price,
        discountPrice,
        discountPercent,
        durationMins,
        gstPercent,
        gstIncluded,
      } = req.body;

      const normalizedName = String(serviceName || name || '').trim();
      if (!normalizedName) {
        throw new AppError('Service name is required.', 400);
      }

      // Resolve or create service record
      const slugBase = normalizedName
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/[^a-z0-9-]/g, '')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');

      let serviceCheck = await query(
        `SELECT id, name, category
         FROM services
         WHERE is_active = true AND LOWER(name) = LOWER($1)
         LIMIT 1`,
        [normalizedName]
      );

      if (!serviceCheck.rows.length) {
        const created = await query(
          `INSERT INTO services (name, slug, category, description, vehicle_types, base_price, is_active)
           VALUES ($1, $2, $3, $4, $5::text[], $6, true)
           RETURNING id, name, category`,
          [
            normalizedName,
            `${slugBase}-${Date.now().toString(36)}`,
            categoryKey,
            null,
            [],
            null,
          ]
        );
        serviceCheck = created;
      }

      const resolvedService = serviceCheck.rows[0];

      const effectiveBasePrice = basePrice ? Number(basePrice) : null;
      const finalSellingPrice = resolveSellingPrice({
        sellingPrice,
        price,
        discountPrice,
        discountPercent,
        basePrice,
      });

      if (!finalSellingPrice || finalSellingPrice <= 0) {
        throw new AppError('Valid selling price is required.', 400);
      }

      const discountAmount =
        effectiveBasePrice && effectiveBasePrice > finalSellingPrice
          ? Number((effectiveBasePrice - finalSellingPrice).toFixed(2))
          : 0;
      const discountPct =
        effectiveBasePrice && effectiveBasePrice > finalSellingPrice
          ? Number((((effectiveBasePrice - finalSellingPrice) / effectiveBasePrice) * 100).toFixed(2))
          : 0;

      // Insert directly into workshop_services with all fields
      const result = await query(
        `INSERT INTO public.workshop_services
           (workshop_id, service_id, category, name, vendor_description,
            base_price, selling_price, discount_price, discount_percent,
            duration_mins, gst_percent, gst_included, is_available, image_url, price)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         RETURNING *`,
        [
          workshop.id,
          resolvedService.id,
          categoryKey,                                          // ← store the actual category
          normalizedName,
          (vendorDescription || description) ? String(vendorDescription || description).trim() : null,
          effectiveBasePrice,
          finalSellingPrice,
          finalSellingPrice,
          discountPct,
          durationMins ? Number(durationMins) : null,
          gstPercent ? Number(gstPercent) : 0,
          gstIncluded === true || gstIncluded === 'true',
          true,
          (imageUrl || image_url) ? await uploadUrlToCloudinaryIfNeeded(String(imageUrl || image_url).trim()) : null,
          finalSellingPrice,
        ]
      );

      const ws = { ...result.rows[0] };
      delete ws.image_url;
      return ApiResponse.created(
        res,
        {
          ...ws,
          imageUrl: result.rows[0].image_url,
          _kind: 'service',
          serviceName: resolvedService.name,
          basePrice: effectiveBasePrice,
          sellingPrice: finalSellingPrice,
          price: finalSellingPrice,
          discountAmount,
          discountPercent: discountPct,
          isDiscounted: discountAmount > 0,
        },
        `Service "${resolvedService.name}" added`
      );
    }
  } catch (error) {
    const logger = require('../../config/logger');
    logger.error('[POST /services] error: ' + error.message, { stack: error.stack });
    if (error.code === '23505') {
      return next(new AppError('A service with this name already exists in your workshop', 409));
    }
    next(error);
  }
});

// ── Get Workshop Services ───────────────────────────────────
router.get('/services', async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const services = await workshopRepo.getServices(workshop.id);

    const mapped = services.map((svc) => {
      const copy = { ...svc };
      delete copy.image_url;
      const baseP = Number(svc.base_price || svc.basePrice) || null;
      const sellP = Number(svc.selling_price || svc.sellingPrice || svc.price) || null;
      const discAmt = baseP && sellP && baseP > sellP ? Number((baseP - sellP).toFixed(2)) : 0;
      const discPct =
        baseP && sellP && baseP > sellP
          ? Number((((baseP - sellP) / baseP) * 100).toFixed(2))
          : Number(svc.discount_percent || svc.discountPercent) || 0;
 
      return {
        ...copy,
        imageUrl: svc.image_url,
        _kind: 'service',
        // Ensure category is always present — fallback to 'general'
        category: svc.category || 'general',
        basePrice: baseP,
        sellingPrice: sellP,
        price: sellP,
        discountAmount: discAmt,
        discountPercent: discPct,
        isDiscounted: discAmt > 0,
      };
    });

    return ApiResponse.success(res, mapped);
  } catch (error) {
    if (error.statusCode === 404 && error.message.includes('Workshop not registered')) {
      return ApiResponse.success(res, []);
    }
    next(error);
  }
});

// ── Update Service ─────────────────────────────────────────
router.put('/services/:id', ...uploadSingle('image', 'workshop images'), async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const serviceId = req.params.id;
    const {
      name,
      serviceName,
      vendorDescription,
      description,
      imageUrl,
      image_url,
      basePrice,
      sellingPrice,
      price,
      discountPrice,
      discountPercent,
      durationMins,
      gstPercent,
      gstIncluded,
      category,
    } = req.body;

    // Check if it's a product update
    const existingProduct = await query(
      `SELECT * FROM public.workshop_products WHERE id = $1 AND workshop_id = $2 AND deleted_at IS NULL`,
      [serviceId, workshop.id]
    );

    if (existingProduct.rows.length > 0) {
      const existing = existingProduct.rows[0];
      // Update workshop_products
      const {
        name: pName,
        brand,
        description: pDesc,
        imageUrl: pImgUrl,
        image_url: pImgUrl2,
        vehicleTypes,
        vehicle_types,
        specs,
        originalPrice,
        discountPct,
        inStock,
        gstPercent: pGst,
        gstIncluded: pGstIncl,
        price: pPrice,
      } = req.body;

      const activePrice = pPrice !== undefined && pPrice !== null && pPrice !== '' ? Number(pPrice) : Number(existing.price);
      const activeOriginalPrice = originalPrice !== undefined ? (originalPrice ? Number(originalPrice) : null) : (existing.original_price ? Number(existing.original_price) : null);
      
      let calculatedDiscountPct = discountPct !== undefined && discountPct !== null && discountPct !== '' ? Number(discountPct) : null;
      if (calculatedDiscountPct === null) {
        if (activeOriginalPrice && activeOriginalPrice > activePrice) {
          calculatedDiscountPct = Number((((activeOriginalPrice - activePrice) / activeOriginalPrice) * 100).toFixed(2));
        } else {
          calculatedDiscountPct = 0;
        }
      }

      let parsedSpecs = null;
      if (specs !== undefined && specs !== null && specs !== '') {
        if (typeof specs === 'string') {
          try {
            parsedSpecs = JSON.stringify(JSON.parse(specs));
          } catch (e) {
            parsedSpecs = '{}';
          }
        } else {
          parsedSpecs = JSON.stringify(specs);
        }
      }

      const rawVehicles = vehicleTypes || vehicle_types || req.body['vehicleTypes[]'] || req.body['vehicle_types[]'];
      const parsedVehicles = rawVehicles !== undefined
        ? (Array.isArray(rawVehicles) ? rawVehicles : (rawVehicles ? [rawVehicles] : []))
        : null;

      const result = await query(
        `UPDATE public.workshop_products SET
           name = COALESCE($3, name),
           brand = COALESCE($4, brand),
           description = COALESCE($5, description),
           image_url = COALESCE($6, image_url),
           specs = COALESCE($7::jsonb, specs),
           price = COALESCE($8, price),
           original_price = COALESCE($9, original_price),
           discount_pct = COALESCE($10, discount_pct),
           in_stock = COALESCE($11, in_stock),
           vehicle_types = COALESCE($12::text[], vehicle_types),
           gst_percent = COALESCE($13, gst_percent),
           gst_included = COALESCE($14, gst_included),
           updated_at = NOW()
         WHERE id = $1 AND workshop_id = $2 AND deleted_at IS NULL
         RETURNING *`,
        [
          serviceId,
          workshop.id,
          pName ? String(pName).trim() : null,
          brand ? String(brand).trim() : null,
          pDesc ? String(pDesc).trim() : null,
          (pImgUrl || pImgUrl2) ? await uploadUrlToCloudinaryIfNeeded(String(pImgUrl || pImgUrl2).trim()) : null,
          parsedSpecs,
          pPrice ? Number(pPrice) : null,
          activeOriginalPrice,
          calculatedDiscountPct,
          inStock !== undefined ? (inStock === true || inStock === 'true') : null,
          parsedVehicles,
          pGst !== undefined ? Number(pGst) : null,
          pGstIncl !== undefined ? (pGstIncl === true || pGstIncl === 'true') : null,
        ]
      );
      if (!result.rows.length) throw new AppError('Product not found', 404);
      const product = { ...result.rows[0] };
      delete product.image_url;
      product.imageUrl = result.rows[0].image_url;
      return ApiResponse.success(res, { ...product, _kind: 'product' }, 'Product updated');
    }

    // Update workshop_services
    const finalSellingPrice = resolveSellingPrice({
      sellingPrice,
      price,
      discountPrice,
      discountPercent,
      basePrice,
    });

    const effectiveBasePrice = basePrice ? Number(basePrice) : null;
    const discountPct =
      effectiveBasePrice && finalSellingPrice && effectiveBasePrice > finalSellingPrice
        ? Number((((effectiveBasePrice - finalSellingPrice) / effectiveBasePrice) * 100).toFixed(2))
        : discountPercent ? Number(discountPercent) : null;

    const result = await query(
      `UPDATE public.workshop_services SET
         name            = COALESCE($3, name),
         category        = COALESCE($4, category),
         vendor_description = COALESCE($5, vendor_description),
         image_url       = COALESCE($6, image_url),
         base_price      = COALESCE($7, base_price),
         selling_price   = COALESCE($8, selling_price),
         discount_price  = COALESCE($9, discount_price),
         discount_percent = COALESCE($10, discount_percent),
         duration_mins   = COALESCE($11, duration_mins),
         gst_percent     = COALESCE($12, gst_percent),
         gst_included    = COALESCE($13, gst_included),
         price           = COALESCE($8, price)
       WHERE id = $1 AND workshop_id = $2 AND deleted_at IS NULL
       RETURNING *`,
      [
        serviceId,
        workshop.id,
        (serviceName || name) ? String(serviceName || name).trim() : null,
        category || null,
        (vendorDescription || description) ? String(vendorDescription || description).trim() : null,
        (imageUrl || image_url) ? await uploadUrlToCloudinaryIfNeeded(String(imageUrl || image_url).trim()) : null,
        effectiveBasePrice,
        finalSellingPrice || null,
        finalSellingPrice || null,
        discountPct,
        durationMins !== undefined ? Number(durationMins) : null,
        gstPercent !== undefined ? Number(gstPercent) : null,
        gstIncluded !== undefined ? Boolean(gstIncluded) : null,
      ]
    );

    if (!result.rows.length) throw new AppError('Service not found', 404);
    const ws = { ...result.rows[0] };
    delete ws.image_url;
    ws.imageUrl = result.rows[0].image_url;
    return ApiResponse.success(res, { ...ws, _kind: 'service' }, 'Service updated');
  } catch (error) {
    next(error);
  }
});

// ── Delete Service ──────────────────────────────────────────
router.delete('/services/:id', async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);

    // Try workshop_services first
    const svcResult = await query(
      `UPDATE workshop_services SET deleted_at = NOW()
       WHERE id = $1 AND workshop_id = $2 AND deleted_at IS NULL
       RETURNING id, service_id`,
      [req.params.id, workshop.id]
    );
    if (svcResult.rows.length) {
      const { service_id } = svcResult.rows[0];
      if (service_id) {
        // Check if any other workshop is actively using this service
        const otherActive = await query(
          `SELECT COUNT(*)::int AS count 
           FROM workshop_services 
           WHERE service_id = $1 AND deleted_at IS NULL`,
          [service_id]
        );
        if (otherActive.rows[0].count === 0) {
          // Deactivate the master service if no other workshop is actively using it
          await query(
            `UPDATE services SET is_active = false WHERE id = $1`,
            [service_id]
          );
        }
      }
      return ApiResponse.success(res, null, 'Service removed');
    }

    // Try workshop_products
    const prodResult = await query(
      `UPDATE workshop_products SET deleted_at = NOW()
       WHERE id = $1 AND workshop_id = $2 AND deleted_at IS NULL
       RETURNING id`,
      [req.params.id, workshop.id]
    );
    if (prodResult.rows.length) {
      return ApiResponse.success(res, null, 'Product removed');
    }

    throw new AppError('Item not found', 404);
  } catch (error) {
    next(error);
  }
});

module.exports = router;