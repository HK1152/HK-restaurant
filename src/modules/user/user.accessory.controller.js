'use strict';

const svc         = require('./user.accessory.service');
const ApiResponse = require('../../shared/utils/response.util');
const { getWorkshopProfile } = require('../workshop/workshop.profile');

// ─────────────────────────────────────────────────────────────
// BROWSE
// ─────────────────────────────────────────────────────────────

/** GET /categories */
const listCategories = async (req, res, next) => {
  try {
    const data = await svc.listCategories();
    return ApiResponse.success(res, data);
  } catch (err) { next(err); }
};

/** GET /categories/:categoryKey/subcategories */
const listSubcategories = async (req, res, next) => {
  try {
    const data = await svc.listSubcategories(req.params.categoryKey || req.params.categoryId);
    return ApiResponse.success(res, data);
  } catch (err) { next(err); }
};

/**
 * GET /products
 * Query: categoryKey, subcategory, vehicleType, q, page, limit
 */
const listProducts = async (req, res, next) => {
  try {
    const result = await svc.listProducts(req.query);
    return ApiResponse.paginated(res, result.rows, {
      total: result.total,
      page:  result.page,
      limit: result.limit,
    });
  } catch (err) { next(err); }
};

/** GET /products/:productId */
const getProduct = async (req, res, next) => {
  try {
    const data = await svc.getProduct(req.params.productId);
    return ApiResponse.success(res, data);
  } catch (err) { next(err); }
};

/**
 * GET /workshops/:workshopId/products
 * Query: categoryKey?, subcategory?, page, limit
 * Returns paginated products for a workshop, optionally filtered by category/subcategory
 */
const listWorkshopProducts = async (req, res, next) => {
  try {
    const data = await svc.getPublicAccessories(req.params.workshopId, req.query);
    return ApiResponse.success(res, data);
  } catch (err) { next(err); }
};

const listGroupedAccessories = async (req, res, next) => {
  try {
    const data = await svc.getGroupedAccessories(req.query);
    return ApiResponse.success(res, data);
  } catch (err) { next(err); }
};

const getPublicSubcategories = async (req, res, next) => {
  try {
    const workshopId = req.params.workshopId;
    const profile = await getWorkshopProfile(workshopId);
    const categories = await svc.getWorkshopSubcategories(workshopId);

    delete profile.servicesByCategory;
    delete profile.services;
    delete profile.brands_by_service;

    const formattedCategories = [];
    const subcategoriesByCategory = {};

    for (const cat of categories) {
      formattedCategories.push({ key: cat.category_slug, label: cat.category_name });
      const subLabels = ['All'];
      for (const sub of cat.subcategories) subLabels.push(sub.subcategory_name);
      subcategoriesByCategory[cat.category_slug] = subLabels;
    }

    profile.categories = formattedCategories;
    profile.subcategories_by_category = subcategoriesByCategory;

    return ApiResponse.success(res, profile);
  } catch (err) { next(err); }
};

// ─────────────────────────────────────────────────────────────
// CART
// ─────────────────────────────────────────────────────────────

/** GET /cart */
const getCart = async (req, res, next) => {
  try {
    const data = await svc.getCart(req.user.id);
    return ApiResponse.success(res, data);
  } catch (err) { next(err); }
};

/** POST /cart */
const addToCart = async (req, res, next) => {
  try {
    const item = await svc.addToCart(req.user.id, req.body);
    return ApiResponse.created(res, item, 'Added to cart');
  } catch (err) { next(err); }
};

/** PUT /cart/:itemId  — update quantity (0 = remove) */
const updateCartItem = async (req, res, next) => {
  try {
    const item = await svc.updateCartItem(req.user.id, req.params.itemId, req.body.quantity);
    return ApiResponse.success(res, item, item ? 'Cart updated' : 'Item removed');
  } catch (err) { next(err); }
};

/** DELETE /cart/:itemId */
const removeCartItem = async (req, res, next) => {
  try {
    await svc.removeCartItem(req.user.id, req.params.itemId);
    return ApiResponse.success(res, null, 'Item removed');
  } catch (err) { next(err); }
};

/** DELETE /cart */
const clearCart = async (req, res, next) => {
  try {
    await svc.clearCart(req.user.id);
    return ApiResponse.success(res, null, 'Cart cleared');
  } catch (err) { next(err); }
};

// ─────────────────────────────────────────────────────────────
// ORDERS
// ─────────────────────────────────────────────────────────────

/** POST /orders — place order from current cart */
const placeOrder = async (req, res, next) => {
  try {
    const order = await svc.placeOrder(req.user.id, req.body);
    return ApiResponse.created(res, order, 'Order placed');
  } catch (err) { next(err); }
};

/** GET /orders */
const listOrders = async (req, res, next) => {
  try {
    const result = await svc.listOrders(req.user.id, req.query);
    return ApiResponse.paginated(res, result.rows, {
      total: result.total,
      page:  result.page,
      limit: result.limit,
    });
  } catch (err) { next(err); }
};

/** GET /orders/:orderId */
const getOrder = async (req, res, next) => {
  try {
    const order = await svc.getOrder(req.user.id, req.params.orderId);
    return ApiResponse.success(res, order);
  } catch (err) { next(err); }
};

/** POST /orders/:orderId/cancel */
const cancelOrder = async (req, res, next) => {
  try {
    const order = await svc.cancelOrder(req.user.id, req.params.orderId);
    return ApiResponse.success(res, order, 'Order cancelled');
  } catch (err) { next(err); }
};

module.exports = {
  // browse
  listCategories,
  listSubcategories,
  listProducts,
  getProduct,
  listWorkshopProducts,
  listGroupedAccessories,
  getPublicSubcategories,
  // cart
  getCart,
  addToCart,
  updateCartItem,
  removeCartItem,
  clearCart,
  // orders
  placeOrder,
  listOrders,
  getOrder,
  cancelOrder,
};