'use strict';

const repo     = require('./user.accessory.repository');
const AppError = require('../../shared/errors/AppError');
const { parsePagination } = require('../../shared/utils/pagination.util');

// ─────────────────────────────────────────────────────────────
// BROWSE
// ─────────────────────────────────────────────────────────────

const listCategories = async () => {
  return repo.listCategories();
};

const listSubcategories = async (categoryKey) => {
  return repo.listSubcategories(categoryKey);
};

const listProducts = async (queryParams) => {
  const { page, limit, offset } = parsePagination(queryParams);
  const result = await repo.listProductsByCategory({
    categoryKey:   queryParams.categoryKey || queryParams.categoryId,
    subcategory:   queryParams.subcategory || queryParams.subcategoryId,
    vehicleType:   queryParams.vehicleType,
    city:          queryParams.city,
    q:             queryParams.q,
    limit,
    offset,
  });
  return {
    ...result,
    rows: result.rows.map((row) => ({
      ...row,
      image_url: getAccessoryImageUrl(row.media),
    })),
    page,
    limit,
  };
};

const getProduct = async (productId) => {
  const row = await repo.getProductDetail(productId);
  if (!row) throw new AppError('Product not found', 404);
  return {
    ...row,
    image_url: getAccessoryImageUrl(row.media),
  };
};

const getAccessoryImageUrl = (media) => {
  if (!media) return null;

  if (typeof media === 'string') return media;
  if (Array.isArray(media)) {
    const first = media[0];
    if (!first) return null;
    if (typeof first === 'string') return first;
    return first.url || first.image_url || first.imageUrl || first.thumbnail || null;
  }

  const firstImage = media.images && media.images[0] ? media.images[0] : null;
  if (firstImage) {
    if (typeof firstImage === 'string') return firstImage;
    return firstImage.url || firstImage.image_url || firstImage.imageUrl || firstImage.thumbnail || null;
  }

  return media.url || media.image_url || media.imageUrl || media.thumbnail || null;
};

const mapGroupedAccessoryItem = (row) => ({
  id: row.id,
  name: row.name,
  brand: row.brand,
  description: row.description,
  image_url: getAccessoryImageUrl(row.media),
  specs: {
    sku: row.sku,
    compatible_makes: row.compatible_makes || [],
    compatible_models: row.compatible_models || [],
  },
  price: Number(row.selling_price),
  original_price: row.mrp ? Number(row.mrp) : null,
  discount_pct: row.mrp && row.mrp > row.selling_price
    ? Math.round(((row.mrp - row.selling_price) / row.mrp) * 100)
    : 0,
  discount_amount: row.mrp && row.mrp > row.selling_price ? Number((row.mrp - row.selling_price).toFixed(2)) : 0,
  is_discounted: Boolean(row.mrp && row.mrp > row.selling_price),
  in_stock: row.stock > 0,
  vehicle_types: row.vehicle_types || [],
  workshop: {
    id: row.workshop_id,
    name: row.workshop_name,
    address: row.workshop_address,
    city: row.workshop_city,
    state: row.workshop_state,
    imageUrl: row.workshop_image_url,
    distance_meters: row.distance_meters != null ? Number(row.distance_meters) : null,
    rating: 0,
    totalReviews: 0,
  },
});

const listGroupedAccessories = async (queryParams) => {
  const rows = await repo.listAccessoriesForGrouping({
    categoryKey: queryParams.categoryKey || queryParams.categoryId,
    subcategory: queryParams.subcategory || queryParams.subcategoryId,
    vehicleType: queryParams.vehicleType,
    city: queryParams.city,
    lat: queryParams.lat,
    lng: queryParams.lng,
    q: queryParams.q,
  });

  const categories = await repo.listCategories();
  const grouped = new Map();

  for (const category of categories) {
    grouped.set(category.slug, {
      categoryKey: category.slug,
      label: category.name,
      items: [],
    });
  }

  const addedWorkshopsPerCategory = new Map();

  for (const row of rows) {
    const key = row.category_key || 'uncategorized';
    if (!grouped.has(key)) {
      grouped.set(key, {
        categoryKey: key,
        label: row.category_label || key,
        items: [],
      });
    }

    if (!addedWorkshopsPerCategory.has(key)) {
      addedWorkshopsPerCategory.set(key, new Set());
    }

    const workshopSet = addedWorkshopsPerCategory.get(key);
    if (!workshopSet.has(row.workshop_id)) {
      workshopSet.add(row.workshop_id);
      grouped.get(key).items.push(mapGroupedAccessoryItem(row));
    }
  }

  return Array.from(grouped.values());
};

const listWorkshopProducts = async (workshopId, queryParams) => {
  const { page, limit, offset } = parsePagination(queryParams);
  const result = await repo.listWorkshopProducts(workshopId, {
    categoryKey: queryParams.categoryKey || queryParams.categoryId,
    subcategory: queryParams.subcategory || queryParams.subcategoryId,
    vehicleType: queryParams.vehicleType,
    q: queryParams.q,
    limit,
    offset,
  });
  return {
    ...result,
    rows: result.rows.map((row) => ({
      ...row,
      image_url: getAccessoryImageUrl(row.media),
    })),
    page,
    limit,
  };
};

const getPublicAccessories = async (workshopId, query) => {
  const rows = await repo.getPublicAccessories(
    workshopId,
    query.categoryKey || query.categoryId,
    query.subcategory || query.subcategoryId
  );

  return rows.map(row => {
    const imageUrl = getAccessoryImageUrl(row.media);
    const distanceMeters = row.distance_meters != null ? Number(row.distance_meters) : null;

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
      vehicle_types: row.vehicle_types || [],
      distance_meters: distanceMeters,
    };
  });
};

const getGroupedAccessories = async (queryParams) => {
  const rows = await listGroupedAccessories(queryParams);

  return rows;
};

// ─────────────────────────────────────────────────────────────
// CART  (Zomato-style single-workshop lock)
// ─────────────────────────────────────────────────────────────

const getCart = async (userId) => {
  return repo.getCart(userId);
};

/**
 * Add to cart.
 * Cart can contain items from multiple workshops.
 * When placing an order, user selects which workshop to order from.
 */
const addToCart = async (userId, { productId, variantId, quantity, workshopId }) => {
  if (!productId || !workshopId) throw new AppError('productId and workshopId are required', 400);

  const qty = Number(quantity) || 1;
  if (qty < 1) throw new AppError('Quantity must be at least 1', 400);

  return repo.addToCart(userId, workshopId, productId, variantId || null, qty);
};

const updateCartItem = async (userId, cartItemId, quantity) => {
  const row = await repo.updateCartItem(userId, cartItemId, Number(quantity));
  // null return means item was deleted (qty was 0)
  return row;
};

const removeCartItem = async (userId, cartItemId) => {
  await repo.removeCartItem(userId, cartItemId);
};

const clearCart = async (userId) => {
  await repo.clearCart(userId);
};

// ─────────────────────────────────────────────────────────────
// ORDERS
// ─────────────────────────────────────────────────────────────

const placeOrder = async (userId, payload) => {
  if (!payload.workshopId) throw new AppError('workshopId is required to place order', 400);

  const options = {
    deliveryMode:    payload.deliveryMode || 'pickup',
    deliveryAddress: payload.deliveryAddress || null,
    paymentMode:     payload.paymentMode || 'cod',
    notes:           payload.notes || null,
  };

  // If client supplies explicit items, use them (server will validate & re-check stock/prices)
  if (payload.items && Array.isArray(payload.items) && payload.items.length) {
    return repo.placeOrderFromItems(userId, payload.workshopId, payload.items, options);
  }

  return repo.placeOrder(userId, payload.workshopId, options);
};

const getOrder = async (userId, orderId) => {
  const row = await repo.getOrderById(userId, orderId);
  if (!row) throw new AppError('Order not found', 404);
  return row;
};

const listOrders = async (userId, queryParams) => {
  const { page, limit, offset } = parsePagination(queryParams);
  const result = await repo.listOrders(userId, {
    limit, offset,
    status: queryParams.status,
  });
  return { ...result, page, limit };
};

const cancelOrder = async (userId, orderId) => {
  return repo.cancelOrder(userId, orderId);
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

module.exports = {
  // browse
  listCategories,
  listSubcategories,
  listProducts,
  getProduct,
  listWorkshopProducts,
  getPublicAccessories,
  getGroupedAccessories,
  getWorkshopSubcategories,
  // cart
  getCart,
  addToCart,
  updateCartItem,
  removeCartItem,
  clearCart,
  // orders
  placeOrder,
  getOrder,
  listOrders,
  cancelOrder,
};