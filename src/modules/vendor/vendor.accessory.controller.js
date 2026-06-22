'use strict';

const svc         = require('./vendor.accessory.service');
const ApiResponse = require('../../shared/utils/response.util');
const { getWorkshopProfile } = require('../workshop/workshop.profile');

// ─────────────────────────────────────────────────────────────
// CATEGORIES
// ─────────────────────────────────────────────────────────────

const getCategories = async (req, res, next) => {
  try {
    const data = await svc.getCategoryTree();
    return ApiResponse.success(res, data);
  } catch (err) { next(err); }
};

// ─────────────────────────────────────────────────────────────
// PRODUCTS
// ─────────────────────────────────────────────────────────────

const listProducts = async (req, res, next) => {
  try {
    const result = await svc.listProducts(req.user.id, req.query);
    return ApiResponse.paginated(res, result.rows, {
      total: result.total,
      page:  result.page,
      limit: result.limit,
    });
  } catch (err) { next(err); }
};

const createProduct = async (req, res, next) => {
  try {
    const row = await svc.createProduct(req.user.id, req.body);
    return ApiResponse.created(res, row, 'Product created');
  } catch (err) { next(err); }
};

const getProduct = async (req, res, next) => {
  try {
    const row = await svc.getProduct(req.user.id, req.params.id);
    return ApiResponse.success(res, row);
  } catch (err) { next(err); }
};

const updateProduct = async (req, res, next) => {
  try {
    const row = await svc.updateProduct(req.user.id, req.params.id, req.body);
    return ApiResponse.success(res, row, 'Product updated');
  } catch (err) { next(err); }
};

const deleteProduct = async (req, res, next) => {
  try {
    await svc.deleteProduct(req.user.id, req.params.id);
    return ApiResponse.success(res, null, 'Product deleted');
  } catch (err) { next(err); }
};

// Public browse handlers are provided by the user accessory module.

// ─────────────────────────────────────────────────────────────
// VARIANTS
// ─────────────────────────────────────────────────────────────

const listVariants = async (req, res, next) => {
  try {
    const rows = await svc.listVariants(req.user.id, req.params.id);
    return ApiResponse.success(res, rows);
  } catch (err) { next(err); }
};

const upsertVariant = async (req, res, next) => {
  try {
    const row = await svc.upsertVariant(req.user.id, req.params.id, req.body);
    return ApiResponse.success(res, row, 'Variant saved');
  } catch (err) { next(err); }
};

const deleteVariant = async (req, res, next) => {
  try {
    await svc.deleteVariant(req.user.id, req.params.variantId);
    return ApiResponse.success(res, null, 'Variant deleted');
  } catch (err) { next(err); }
};

module.exports = {
  getCategories,
  listProducts,
  createProduct,
  getProduct,
  updateProduct,
  deleteProduct,
  listVariants,
  upsertVariant,
  deleteVariant,
};