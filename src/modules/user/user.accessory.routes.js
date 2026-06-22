'use strict';

/**
 * USER ACCESSORIES
 * Base: /api/v1/accessories
 * Auth: JWT Bearer (user role) — cart & order routes only
 *
 * ── Browse (no auth required) ────────────────────────────────
 * GET /categories
 *     → All global categories (with subcategory_count, product_count)
 *     → Used for: Home screen category grid
 *
 * GET /categories/:categoryKey/subcategories
 *     → Subcategories of one category (with product_count)
 *     → Used for: Subcategory chips on product list screen
 *
 * GET /products
 *     → Products across all workshops (paginated)
*     → Query: categoryKey, subcategory, vehicleType, q, page, limit
 *     → Used for: Product listing screen grouped by workshop
 *
 * GET /products/:productId
 *     → Full product detail + variants + workshop info + more_from_workshop
 *     → Used for: Product detail screen (tap on a product card)
 *
 * GET /workshops/:workshopId/products
 *     → Products from one workshop in a subcategory
*     → Query: subcategory (required), page, limit
 *     → Used for: "More from this workshop" section on product detail
 *
 * ── Cart (auth required) ─────────────────────────────────────
 * GET    /cart
 *     → Full cart with item details, subtotal, workshop info
 *
 * POST   /cart
 *     → Body: { productId, workshopId, variantId?, quantity? }
*     → Add item to cart (cart can have items from multiple workshops)
 *
 * PUT    /cart/:itemId
 *     → Update quantity (send 0 to remove)
 *     → Body: { quantity }
 *
 * DELETE /cart/:itemId
 *     → Remove one item
 *
 * DELETE /cart
 *     → Clear entire cart
 *
 * ── Orders (auth required) ───────────────────────────────────
 * POST   /orders
*     → Place order from current cart for a specific workshop (COD supported)
*     → Body: { workshopId, deliveryMode, deliveryAddress?, paymentMode, notes? }
 *     → Deducts stock, clears cart, returns order
 *
 * GET    /orders
 *     → Paginated order history
 *     → Query: status, page, limit
 *
 * GET    /orders/:orderId
 *     → Order detail with all items
 *
 * POST   /orders/:orderId/cancel
 *     → Cancel order (only pending/confirmed)
 *     → Restores stock automatically
 */

const router = require('express').Router();
const { authenticate }  = require('../../middleware/auth.middleware');
const { validate }      = require('../../middleware/validate.middleware');
const ctrl              = require('./user.accessory.controller');
const v                 = require('./user.accessory.validation');

// ── Browse (public) ───────────────────────────────────────────
router.get('/categories',                              ctrl.listCategories);
router.get('/categories/:categoryKey/subcategories',   ctrl.listSubcategories);
router.get('/grouped', validate(v.groupedAccessoriesQuerySchema, 'query'), ctrl.listGroupedAccessories);
router.get('/products',   validate(v.listProductsQuerySchema, 'query'),      ctrl.listProducts);
router.get('/products/:productId',                     ctrl.getProduct);
router.get('/workshops/:workshopId/subcategories',            ctrl.getPublicSubcategories);
router.get('/workshops/:workshopId/products',
           validate(v.workshopProductsQuerySchema, 'query'),                 ctrl.listWorkshopProducts);

// ── Auth guard for cart & orders ──────────────────────────────
router.use(authenticate);
 
// ── Cart ─────────────────────────────────────────────────────                                   
router.get   ('/cart',          ctrl.getCart);
router.post  ('/cart',          validate(v.addToCartSchema),       ctrl.addToCart);
router.put   ('/cart/:itemId',  validate(v.updateCartItemSchema),  ctrl.updateCartItem);
router.delete('/cart/:itemId',                                     ctrl.removeCartItem);
router.delete('/cart',                                             ctrl.clearCart);

// ── Orders ───────────────────────────────────────────────────
router.post  ('/orders',                  validate(v.placeOrderSchema),       ctrl.placeOrder);
router.get   ('/orders',                  validate(v.listOrdersQuerySchema, 'query'), ctrl.listOrders);
router.get   ('/orders/:orderId',                                             ctrl.getOrder);
router.post  ('/orders/:orderId/cancel',                                      ctrl.cancelOrder);

module.exports = router;                                           