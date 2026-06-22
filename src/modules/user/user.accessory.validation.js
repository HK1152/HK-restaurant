'use strict';

const Joi         = require('joi');
const svc         = require('./user.accessory.service');
const ApiResponse = require('../../shared/utils/response.util');

// ─────────────────────────────────────────────────────────────
// VALIDATION SCHEMAS
// ─────────────────────────────────────────────────────────────

/** GET /products — query validation */
const listProductsQuerySchema = Joi.object({
  categoryKey:    Joi.string().trim().optional(),
  subcategory:    Joi.string().trim().optional(),
  categoryId:     Joi.string().trim().optional(),
  subcategoryId:  Joi.string().trim().optional(),
  vehicleType:    Joi.string().optional(),
  city:           Joi.string().trim().max(100).optional(),
  q:              Joi.string().trim().max(100).optional(),
  page:           Joi.number().integer().min(1).default(1),
  limit:          Joi.number().integer().min(1).max(100).default(20),
});

/** GET /workshops/:workshopId/products — query validation */
const workshopProductsQuerySchema = Joi.object({
  categoryKey:    Joi.string().trim().optional(),
  subcategory:    Joi.string().trim().optional(),
  categoryId:     Joi.string().trim().optional(),
  subcategoryId:  Joi.string().trim().optional(),
  page:           Joi.number().integer().min(1).default(1),
  limit:          Joi.number().integer().min(1).max(100).default(20),
});

/** GET /grouped — query validation */
const groupedAccessoriesQuerySchema = Joi.object({
  categoryKey:    Joi.string().trim().optional(),
  subcategory:    Joi.string().trim().optional(),
  categoryId:     Joi.string().trim().optional(),
  subcategoryId:  Joi.string().trim().optional(),
  vehicleType:    Joi.string().optional(),
  city:           Joi.string().trim().max(100).optional(),
  lat:            Joi.number().optional(),
  lng:            Joi.number().optional(),
  q:              Joi.string().trim().max(100).optional(),
});

/** POST /cart — body validation */
const addToCartSchema = Joi.object({
  productId:      Joi.string().uuid().required(),
  workshopId:     Joi.string().uuid().required(),
  variantId:      Joi.string().uuid().optional(),
  quantity:       Joi.number().integer().min(1).default(1),
});

/** PUT /cart/:itemId — body validation */
const updateCartItemSchema = Joi.object({
  quantity:       Joi.number().integer().min(0).required(),
});

/** POST /orders — body validation */
const placeOrderSchema = Joi.object({
  workshopId:     Joi.string().uuid().required(),
  deliveryMode:   Joi.string().valid('delivery', 'pickup').required(),
  deliveryAddress: Joi.string().optional(),
  items: Joi.array().items(Joi.object({
    productId: Joi.string().uuid().required(),
    variantId: Joi.string().uuid().optional().allow(null),
    quantity: Joi.number().integer().min(1).required(),
  })).optional(),
  paymentMode:    Joi.string().valid('cod', 'online').required(),
  notes:          Joi.string().max(500).optional(),
});

/** GET /orders — query validation */
const listOrdersQuerySchema = Joi.object({
  status:         Joi.string().optional(),
  page:           Joi.number().integer().min(1).default(1),
  limit:          Joi.number().integer().min(1).max(100).default(20),
});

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

/** GET /categories/:categoryId/subcategories */
const listSubcategories = async (req, res, next) => {
  try {
    const data = await svc.listSubcategories(req.params.categoryId);
    return ApiResponse.success(res, data);
  } catch (err) { next(err); }
};

/**
 * GET /products
 * Query: categoryId, subcategoryId, vehicleType, q, page, limit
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
 * Query: subcategoryId (required), page, limit
 * Used to show "other products from this workshop in this subcategory"
 */
const listWorkshopProducts = async (req, res, next) => {
  try {
    const data = await svc.listWorkshopProducts(
      req.params.workshopId,
      req.query.subcategoryId,
      req.query
    );
    return ApiResponse.success(res, data);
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
  listProductsQuerySchema,
  workshopProductsQuerySchema,
  groupedAccessoriesQuerySchema,
  addToCartSchema,
  updateCartItemSchema,
  placeOrderSchema,
  listOrdersQuerySchema,
};