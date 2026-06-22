'use strict';

/**
 * VENDOR ACCESSORIES
 * Base: /api/v1/vendor/accessories
 *
 * GET    /categories                  → category tree for dropdowns
 *
 * GET    /products                    → list (?q, categoryId, subcategoryId, vehicleType, lowStock, page, limit)
 * POST   /products                    → create
 * GET    /products/:id                → get one (with variants)
 * PUT    /products/:id                → update
 * DELETE /products/:id                → soft delete
 *
 * GET    /products/:id/variants       → list variants
 * POST   /products/:id/variants       → create or update variant (send id in body = update)
 * DELETE /variants/:variantId         → soft delete variant
 */

const router       = require('express').Router();
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize }    = require('../../middleware/role.middleware');
const { validate }     = require('../../middleware/validate.middleware');
const { uploadSingle } = require('../../middleware/upload.middleware');
const ctrl             = require('./vendor.accessory.controller');
const v                = require('./vendor.accessory.validation');

// (Public browse endpoints are provided by the user/accessory module)

// ── Auth on all routes ───────────────────────────────────────
router.use(authenticate, authorize('vendor'));

// ── Categories ───────────────────────────────────────────────
router.get('/categories', ctrl.getCategories);

const parseAccessoryBody = (req, res, next) => {
  // Parse JSON string fields from form-data if present
  if (typeof req.body.media === 'string') {
    try { req.body.media = JSON.parse(req.body.media); } catch (e) {}
  }
  if (typeof req.body.vehicleTypes === 'string') {
    try { req.body.vehicleTypes = JSON.parse(req.body.vehicleTypes); } catch (e) {
      req.body.vehicleTypes = [req.body.vehicleTypes];
    }
  }
  if (typeof req.body.compatibleMakes === 'string') {
    try { req.body.compatibleMakes = JSON.parse(req.body.compatibleMakes); } catch (e) {
      req.body.compatibleMakes = [req.body.compatibleMakes];
    }
  }
  if (typeof req.body.compatibleModels === 'string') {
    try { req.body.compatibleModels = JSON.parse(req.body.compatibleModels); } catch (e) {
      req.body.compatibleModels = [req.body.compatibleModels];
    }
  }
  
  // Convert numeric string fields
  if (req.body.mrp !== undefined && req.body.mrp !== '') req.body.mrp = Number(req.body.mrp);
  if (req.body.sellingPrice !== undefined && req.body.sellingPrice !== '') req.body.sellingPrice = Number(req.body.sellingPrice);
  if (req.body.stock !== undefined && req.body.stock !== '') req.body.stock = Number(req.body.stock);
  if (req.body.lowStockThreshold !== undefined && req.body.lowStockThreshold !== '') req.body.lowStockThreshold = Number(req.body.lowStockThreshold);
  if (req.body.gstPercent !== undefined && req.body.gstPercent !== '') req.body.gstPercent = Number(req.body.gstPercent);
  
  if (req.body.gstIncluded !== undefined && req.body.gstIncluded !== '') {
    req.body.gstIncluded = req.body.gstIncluded === true || req.body.gstIncluded === 'true';
  }
  if (req.body.isActive !== undefined && req.body.isActive !== '') {
    req.body.isActive = req.body.isActive === true || req.body.isActive === 'true';
  }

  // If a single image file was uploaded, map it into media
  if (req.body.imageUrl) {
    if (!req.body.media) req.body.media = {};
    req.body.media.thumbnail = req.body.imageUrl;
    if (!Array.isArray(req.body.media.images)) {
      req.body.media.images = [req.body.imageUrl];
    } else if (!req.body.media.images.includes(req.body.imageUrl)) {
      req.body.media.images.push(req.body.imageUrl);
    }
  }

  next();
};

// ── Products ─────────────────────────────────────────────────
router.get   ('/products',     validate(v.listProductsQuerySchema, 'query'), ctrl.listProducts);
router.post  ('/products',     ...uploadSingle('image', 'workshop images'), parseAccessoryBody, validate(v.createProductSchema), ctrl.createProduct);
router.get   ('/products/:id',                                               ctrl.getProduct);
router.put   ('/products/:id', ...uploadSingle('image', 'workshop images'), parseAccessoryBody, validate(v.updateProductSchema), ctrl.updateProduct);
router.delete('/products/:id',                                               ctrl.deleteProduct);

// ── Variants ─────────────────────────────────────────────────
router.get   ('/products/:id/variants', ctrl.listVariants);
router.post  ('/products/:id/variants', validate(v.variantSchema), ctrl.upsertVariant);
router.delete('/variants/:variantId',   ctrl.deleteVariant);

module.exports = router;