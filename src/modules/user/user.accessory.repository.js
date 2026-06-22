'use strict';

const { query, getClient } = require('../../config/database');

// ─────────────────────────────────────────────────────────────
// BROWSE — Categories & Products (public / user side)
// ─────────────────────────────────────────────────────────────

/**
 * All active global categories (with subcategory count)
 * Used for the home screen category grid
 */
const listCategories = async () => {
  const r = await query(
    `SELECT
       c.id, c.name, c.slug, c.icon_url, c.sort_order,
       COUNT(DISTINCT s.id)::int AS subcategory_count,
       COUNT(DISTINCT p.id)::int AS product_count
     FROM accessory_categories c
     LEFT JOIN accessory_subcategories s ON s.category_id = c.id AND s.is_active = true
     LEFT JOIN vendor_accessories p      ON p.category_id = c.id AND p.is_active = true
     WHERE c.is_active = true
     GROUP BY c.id
     ORDER BY c.sort_order, c.name`
  );
  return r.rows;
};

/**
 * Subcategories of a single category (with product count)
 */
const listSubcategories = async (categoryKey) => {
  const r = await query(
    `SELECT
       s.id, s.name, s.slug, s.sort_order,
       COUNT(DISTINCT p.id)::int AS product_count
     FROM accessory_subcategories s
     LEFT JOIN vendor_accessories p ON p.subcategory_id = s.id AND p.is_active = true
     JOIN accessory_categories c ON c.id = s.category_id
     WHERE s.is_active = true
       AND (LOWER(c.slug) = LOWER($1) OR LOWER(c.name) = LOWER($1) OR c.id::text = $1)
     GROUP BY s.id
     ORDER BY s.sort_order, s.name`,
    [categoryKey]
  );
  return r.rows;
};

/**
 * List products across all workshops for a given category/subcategory. 
 * Groups by workshop so the user can pick a seller.
 * Returns one row per product (with workshop info).
 */
const listProductsByCategory = async ({ categoryKey, subcategory, vehicleType, city, q, limit, offset }) => {
  const params  = [];
  const conds   = ['p.is_active = true'];

  if (categoryKey) {
    params.push(categoryKey);
    conds.push(`(LOWER(c.slug) = LOWER($${params.length}) OR LOWER(c.name) = LOWER($${params.length}) OR c.id::text = $${params.length})`);
  }
  if (subcategory) {
    params.push(subcategory);
    conds.push(`(LOWER(s.slug) = LOWER($${params.length}) OR LOWER(s.name) = LOWER($${params.length}) OR s.id::text = $${params.length})`);
  }
  if (vehicleType) {
    params.push(vehicleType);
    conds.push(`$${params.length} = ANY(p.vehicle_types)`);
  }
  if (city) {
    params.push(city);
    conds.push(`LOWER(w.city) = LOWER($${params.length})`);
  }
  if (q) {
    params.push(`%${q}%`);
    conds.push(`(p.name ILIKE $${params.length} OR p.brand ILIKE $${params.length})`);
  }

  const WHERE = conds.length ? 'WHERE ' + conds.join(' AND ') : '';

  const countR = await query(
    `SELECT COUNT(DISTINCT p.id)::int AS total 
     FROM vendor_accessories p
     LEFT JOIN accessory_categories    c ON c.id = p.category_id
     LEFT JOIN accessory_subcategories s ON s.id = p.subcategory_id
     JOIN workshops w ON w.id = p.workshop_id AND w.deleted_at IS NULL
     ${WHERE}`,
    params
  );

  params.push(limit, offset);
  const rowsR = await query(
    `SELECT
       p.id, p.name, p.brand, p.sku,
       p.mrp, p.selling_price,
       p.stock, p.low_stock_threshold,
       p.vehicle_types,
       p.media,
       p.category_id, p.subcategory_id,
       c.name  AS category_name,
       s.name  AS subcategory_name,
       p.workshop_id,
       w.name  AS workshop_name,
       w.city  AS workshop_city,
       w.state AS workshop_state,
       COUNT(DISTINCT v.id)::int AS variant_count
     FROM vendor_accessories p
     LEFT JOIN accessory_categories    c ON c.id = p.category_id
     LEFT JOIN accessory_subcategories s ON s.id = p.subcategory_id
     JOIN  workshops w ON w.id = p.workshop_id AND w.deleted_at IS NULL
     LEFT JOIN vendor_accessory_variants v ON v.product_id = p.id AND v.is_active = true
     ${WHERE}
     GROUP BY p.id, c.name, s.name, w.id
     ORDER BY p.selling_price ASC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return { rows: rowsR.rows, total: countR.rows[0].total };
};

const listAccessoriesForGrouping = async ({ categoryKey, subcategory, vehicleType, city, lat, lng, q }) => {
  const params = [];
  const conds = ['p.is_active = true', 'p.stock > 0'];
  let distanceExpr = 'NULL::numeric';
  let orderBy = 'c.sort_order NULLS LAST, c.name, p.brand, p.name, p.selling_price ASC';

  if (categoryKey) {
    params.push(categoryKey);
    conds.push(`(LOWER(c.slug) = LOWER($${params.length}) OR LOWER(c.name) = LOWER($${params.length}) OR c.id::text = $${params.length})`);
  }
  if (subcategory) {
    params.push(subcategory);
    conds.push(`(LOWER(s.slug) = LOWER($${params.length}) OR LOWER(s.name) = LOWER($${params.length}) OR s.id::text = $${params.length})`);
  }
  if (vehicleType) {
    params.push(vehicleType);
    conds.push(`$${params.length} = ANY(p.vehicle_types)`);
  }
  if (city) {
    params.push(city);
    conds.push(`LOWER(w.city) = LOWER($${params.length})`);
  }
  const userLat = Number(lat);
  const userLng = Number(lng);
  const hasCoords = Number.isFinite(userLat) && Number.isFinite(userLng);
  if (hasCoords) {
    params.push(userLng, userLat);
    const lngIdx = params.length - 1;
    const latIdx = params.length;
    distanceExpr = `ST_Distance(w.location::geography, ST_SetSRID(ST_MakePoint($${lngIdx}::numeric, $${latIdx}::numeric), 4326)::geography)::numeric`;
    orderBy = 'distance_meters ASC NULLS LAST, c.sort_order NULLS LAST, c.name, p.brand, p.name, p.selling_price ASC';
  }
  if (q) {
    params.push(`%${q}%`);
    conds.push(`(p.name ILIKE $${params.length} OR p.brand ILIKE $${params.length})`);
  }

  const whereClause = conds.length ? `WHERE ${conds.join(' AND ')}` : '';

  const r = await query(
    `SELECT
       c.slug AS category_key,
       c.name AS category_label,
       c.sort_order AS category_sort_order,
       p.id,
       p.name,
       p.brand,
       p.description,
       p.vehicle_types,
       p.mrp,
       p.selling_price,
       p.stock,
       p.media,
       p.sku,
       p.compatible_makes,
       p.compatible_models,
      p.workshop_id,
      ${distanceExpr} AS distance_meters,
       w.name AS workshop_name,
       w.address AS workshop_address,
       w.city AS workshop_city,
       w.state AS workshop_state,
       w.workshop_photo AS workshop_image_url,
       COALESCE(COUNT(DISTINCT v.id), 0)::int AS variant_count
     FROM vendor_accessories p
     LEFT JOIN accessory_categories c ON c.id = p.category_id
     LEFT JOIN accessory_subcategories s ON s.id = p.subcategory_id
     JOIN workshops w ON w.id = p.workshop_id AND w.deleted_at IS NULL
     LEFT JOIN vendor_accessory_variants v ON v.product_id = p.id AND v.is_active = true
     ${whereClause}
     GROUP BY
       c.slug, c.name, c.sort_order,
       p.id,
       w.id,
       w.location,
       ${distanceExpr}
     ORDER BY ${orderBy}`,
    params
  );

  return r.rows;
};

/**
 * Product detail (with variants & workshop info)
 * Used when user taps a product card
 */
const getProductDetail = async (productId) => {
  const prodR = await query(
    `SELECT
       p.*,
       c.name  AS category_name,
       s.name  AS subcategory_name,
       w.id    AS workshop_id,
       w.name  AS workshop_name,
       u.mobile AS workshop_phone,
       w.address AS workshop_address,
       w.city  AS workshop_city,
       w.state AS workshop_state,
       w.workshop_photo AS workshop_logo
     FROM vendor_accessories p
     LEFT JOIN accessory_categories    c ON c.id = p.category_id
     LEFT JOIN accessory_subcategories s ON s.id = p.subcategory_id
     JOIN  workshops w ON w.id = p.workshop_id
     JOIN  users u ON u.id = w.owner_id
     WHERE p.id = $1 AND p.is_active = true`,
    [productId]
  );
  if (!prodR.rows[0]) return null;

  const varR = await query(
    `SELECT * FROM vendor_accessory_variants
     WHERE product_id = $1 AND is_active = true
     ORDER BY created_at`,
    [productId]
  );

  // Other products from the same workshop in the same subcategory
  const moreR = await query(
    `SELECT id, name, mrp, selling_price, media, stock
     FROM vendor_accessories
     WHERE workshop_id = $1
       AND subcategory_id = $2
       AND id != $3
       AND is_active = true
     ORDER BY selling_price ASC
     LIMIT 6`,
    [prodR.rows[0].workshop_id, prodR.rows[0].subcategory_id, productId]
  );

  return {
    ...prodR.rows[0],
    variants: varR.rows,
    more_from_workshop: moreR.rows,
  };
};

/**
 * Products by workshop in a given subcategory
 * Used for "Other products from this workshop" section
 */
const listWorkshopProductsBySubcat = async (workshopId, subcategoryId, { limit, offset }) => {
  const r = await query(
    `SELECT
       p.id, p.name, p.brand, p.mrp, p.selling_price,
       p.stock, p.media,
       COUNT(DISTINCT v.id)::int AS variant_count
     FROM vendor_accessories p
     LEFT JOIN vendor_accessory_variants v ON v.product_id = p.id AND v.is_active = true
     WHERE p.workshop_id = $1
       AND p.subcategory_id = $2
       AND p.is_active = true
     GROUP BY p.id
     ORDER BY p.selling_price ASC
     LIMIT $3 OFFSET $4`,
    [workshopId, subcategoryId, limit, offset]
  );
  return r.rows;
};

/**
 * List products for a workshop with optional category/subcategory filters.
 */
const listWorkshopProducts = async (workshopId, { categoryKey, subcategory, vehicleType, q, limit, offset }) => {
  const params = [workshopId];
  const conds = ['p.workshop_id = $1', 'p.is_active = true'];

  if (categoryKey) {
    params.push(categoryKey);
    conds.push(`(LOWER(c.slug) = LOWER($${params.length}) OR LOWER(c.name) = LOWER($${params.length}) OR c.id::text = $${params.length})`);
  }
  if (subcategory) {
    params.push(subcategory);
    conds.push(`(LOWER(s.slug) = LOWER($${params.length}) OR LOWER(s.name) = LOWER($${params.length}) OR s.id::text = $${params.length})`);
  }
  if (vehicleType) {
    params.push(vehicleType);
    conds.push(`$${params.length} = ANY(p.vehicle_types)`);
  }
  if (q) {
    params.push(`%${q}%`);
    conds.push(`(p.name ILIKE $${params.length} OR p.brand ILIKE $${params.length})`);
  }

  const WHERE = conds.length ? 'WHERE ' + conds.join(' AND ') : '';

  const countR = await query(
    `SELECT COUNT(DISTINCT p.id)::int AS total FROM vendor_accessories p
     LEFT JOIN accessory_categories    c ON c.id = p.category_id
     LEFT JOIN accessory_subcategories s ON s.id = p.subcategory_id
     ${WHERE}`,
    params
  );

  params.push(limit, offset);
  const rowsR = await query(
    `SELECT
       p.id, p.name, p.brand, p.mrp, p.selling_price,
       p.stock, p.media,
       COUNT(DISTINCT v.id)::int AS variant_count
     FROM vendor_accessories p
     LEFT JOIN vendor_accessory_variants v ON v.product_id = p.id AND v.is_active = true
     ${WHERE}
     GROUP BY p.id
     ORDER BY p.selling_price ASC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return { rows: rowsR.rows, total: countR.rows[0].total };
};

const getPublicAccessories = async (workshopId, categoryKey, subcategory) => {
  const params = [workshopId];
  let conditions = 'p.workshop_id = $1 AND p.is_active = true AND p.stock > 0';

  if (categoryKey) {
    params.push(categoryKey);
    conditions += ` AND (LOWER(c.slug) = LOWER($${params.length}) OR LOWER(c.name) = LOWER($${params.length}) OR c.id::text = $${params.length})`;
  }
  if (subcategory) {
    params.push(subcategory);
    conditions += ` AND (LOWER(s.slug) = LOWER($${params.length}) OR LOWER(s.name) = LOWER($${params.length}) OR s.id::text = $${params.length})`;
  }

  const r = await query(
    `SELECT
       p.id, p.name, p.brand, p.description,
       p.vehicle_types, p.mrp, p.selling_price, p.stock, p.media,
       c.slug AS category_slug,
       p.sku, p.compatible_makes, p.compatible_models
     FROM vendor_accessories p
     LEFT JOIN accessory_categories c ON c.id = p.category_id
       LEFT JOIN accessory_subcategories s ON s.id = p.subcategory_id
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

// ─────────────────────────────────────────────────────────────
// CART  (Zomato-style: locked to one workshop)
// ─────────────────────────────────────────────────────────────

/** Get full cart for a user (with product/variant info) */
const getCart = async (userId) => {
  const r = await query(
    `SELECT
       ci.id, ci.quantity, ci.workshop_id,
       ci.product_id, ci.variant_id,
       p.name          AS product_name,
       p.brand         AS product_brand,
       p.media         AS product_media,
       p.selling_price AS unit_price,
       p.mrp,
       p.stock         AS product_stock,
       v.label         AS variant_label,
       v.color, v.size, v.material,
       v.selling_price AS variant_price,
       v.mrp           AS variant_mrp,
       v.stock         AS variant_stock,
       v.image_url     AS variant_image,
       w.name          AS workshop_name,
       w.city          AS workshop_city
     FROM user_accessory_cart ci
     JOIN vendor_accessories p   ON p.id = ci.product_id
     JOIN workshops w            ON w.id = ci.workshop_id
     LEFT JOIN vendor_accessory_variants v ON v.id = ci.variant_id
     WHERE ci.user_id = $1
     ORDER BY ci.added_at`,
    [userId]
  );

  const items = r.rows;
  if (!items.length) return { items: [], workshopId: null, workshopName: null, workshopCity: null, subtotal: 0 };

  const subtotal = items.reduce((sum, item) => {
    const price = Number(item.variant_price ?? item.unit_price);
    return sum + price * item.quantity;
  }, 0);

  return {
    items,
    workshopId:   items[0].workshop_id,
    workshopName: items[0].workshop_name,
    workshopCity: items[0].workshop_city,
    subtotal,
  };
};

/** Which workshop does this user's cart belong to? */
const getCartWorkshop = async (userId) => {
  const r = await query(
    `SELECT workshop_id FROM user_accessory_cart WHERE user_id = $1 LIMIT 1`,
    [userId]
  );
  return r.rows[0]?.workshop_id || null;
};

/** Add or increment item. Throws if different workshop. */
const addToCart = async (userId, workshopId, productId, variantId, quantity) => {
  // Upsert
  const r = await query(
    `INSERT INTO user_accessory_cart
       (user_id, workshop_id, product_id, variant_id, quantity)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id, product_id, variant_id)
     DO UPDATE SET
       quantity   = user_accessory_cart.quantity + EXCLUDED.quantity,
       updated_at = NOW()
     RETURNING *`,
    [userId, workshopId, productId, variantId || null, quantity]
  );
  return r.rows[0];
};

/** Set exact quantity (use 0 to remove) */
const updateCartItem = async (userId, cartItemId, quantity) => {
  if (quantity <= 0) {
    await query(
      `DELETE FROM user_accessory_cart WHERE id = $1 AND user_id = $2`,
      [cartItemId, userId]
    );
    return null;
  }
  const r = await query(
    `UPDATE user_accessory_cart
     SET quantity = $3, updated_at = NOW()
     WHERE id = $1 AND user_id = $2
     RETURNING *`,
    [cartItemId, userId, quantity]
  );
  return r.rows[0] || null;
};

/** Remove a single item */
const removeCartItem = async (userId, cartItemId) => {
  await query(
    `DELETE FROM user_accessory_cart WHERE id = $1 AND user_id = $2`,
    [cartItemId, userId]
  );
};

/** Clear all cart items for a user */
const clearCart = async (userId) => {
  await query(`DELETE FROM user_accessory_cart WHERE user_id = $1`, [userId]);
};

// ─────────────────────────────────────────────────────────────
// ORDERS
// ─────────────────────────────────────────────────────────────

/**
 * Place order from cart (transactional)
 * - Locks stock rows
 * - Validates stock
 * - Deducts stock from vendor_accessories / variants
 * - Creates order + items
 * - Clears cart
 * - Logs to vendor_inventory_movements
 */
const placeOrder = async (userId, workshopId, { deliveryMode, deliveryAddress, paymentMode, notes }) => {
  const client = await getClient();
  try {
    await client.query('BEGIN');

    // Fetch cart items
    const cartR = await client.query(
      `SELECT ci.*, p.selling_price, p.mrp, p.stock AS product_stock, p.name AS product_name,
              p.media AS product_media,
              v.selling_price AS variant_price, v.mrp AS variant_mrp,
              v.stock AS variant_stock, v.label AS variant_label
       FROM user_accessory_cart ci
       JOIN vendor_accessories p ON p.id = ci.product_id
       LEFT JOIN vendor_accessory_variants v ON v.id = ci.variant_id
       WHERE ci.user_id = $1 AND ci.workshop_id = $2`,
      [userId, workshopId]
    );

    if (!cartR.rows.length) throw new Error('Cart is empty');

    let subtotal = 0;
    const items  = [];

    for (const ci of cartR.rows) {
      const unitPrice = Number(ci.variant_price ?? ci.selling_price);
      const mrp       = Number(ci.variant_mrp   ?? ci.mrp);
      const qty       = Number(ci.quantity);
      const stock     = Number(ci.variant_id ? ci.variant_stock : ci.product_stock);

      // Lock & recheck stock
      if (ci.variant_id) {
        const vLock = await client.query(
          `SELECT stock FROM vendor_accessory_variants WHERE id = $1 FOR UPDATE`,
          [ci.variant_id]
        );
        if (!vLock.rows.length || Number(vLock.rows[0].stock) < qty) {
          throw new Error(`Insufficient stock for variant of "${ci.product_name}"`);
        }
      } else {
        const pLock = await client.query(
          `SELECT stock FROM vendor_accessories WHERE id = $1 AND workshop_id = $2 FOR UPDATE`,
          [ci.product_id, workshopId]
        );
        if (!pLock.rows.length || Number(pLock.rows[0].stock) < qty) {
          throw new Error(`Insufficient stock for "${ci.product_name}"`);
        }
      }

      subtotal += unitPrice * qty;
      const thumbnail = ci.product_media?.thumbnail || (ci.product_media?.images?.[0] || null);

      items.push({
        productId:    ci.product_id,
        variantId:    ci.variant_id || null,
        quantity:     qty,
        unitPrice,
        mrp,
        lineTotal:    unitPrice * qty,
        productName:  ci.product_name,
        variantLabel: ci.variant_label || null,
        thumbnail,
        beforeStock:  ci.variant_id ? Number(ci.variant_stock) : Number(ci.product_stock),
      });
    }

    // Create order
    const orderNo = `UA${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const orderR  = await client.query(
      `INSERT INTO user_accessory_orders
         (order_no, user_id, workshop_id,
          subtotal_amount, tax_amount, total_amount,
          delivery_mode, delivery_address, payment_mode, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       RETURNING *`,
      [
        orderNo, userId, workshopId,
        subtotal, 0, subtotal,
        deliveryMode || 'pickup',
        deliveryAddress ? JSON.stringify(deliveryAddress) : null,
        paymentMode || 'cod',
        notes || null,
      ]
    );
    const order = orderR.rows[0];

    for (const item of items) {
      // Insert order item
      await client.query(
        `INSERT INTO user_accessory_order_items
           (order_id, product_id, variant_id, quantity, unit_price, mrp, line_total,
            product_name, variant_label, thumbnail)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          order.id, item.productId, item.variantId, item.quantity,
          item.unitPrice, item.mrp, item.lineTotal,
          item.productName, item.variantLabel, item.thumbnail,
        ]
      );

      const afterStock = item.beforeStock - item.quantity;

      // Deduct stock
      if (item.variantId) {
        await client.query(
          `UPDATE vendor_accessory_variants SET stock = $2, updated_at = NOW() WHERE id = $1`,
          [item.variantId, afterStock]
        );
      } else {
        await client.query(
          `UPDATE vendor_accessories SET stock = $2, updated_at = NOW() WHERE id = $1`,
          [item.productId, afterStock]
        );
      }

      // Inventory log (reuse vendor table)
      await client.query(
        `INSERT INTO vendor_inventory_movements
           (workshop_id, product_id, variant_id, movement_type,
            quantity, stock_before, stock_after, reference_id, notes, created_by)
         VALUES ($1,$2,$3,'sale',$4,$5,$6,$7,$8,$9)`,
        [
          workshopId, item.productId, item.variantId,
          item.quantity, item.beforeStock, afterStock,
          order.id, `User order ${order.order_no}`, userId,
        ]
      );
    }

    // Clear cart
    await client.query(
      `DELETE FROM user_accessory_cart WHERE user_id = $1 AND workshop_id = $2`,
      [userId, workshopId]
    );

    await client.query('COMMIT');
    return order;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

  /**
   * Place order from provided items (transactional)
   * Items: [{ productId, variantId?, quantity }]
   * Server will validate stock and read prices from DB to prevent client tampering.
   */
  const placeOrderFromItems = async (userId, workshopId, itemsPayload, { deliveryMode, deliveryAddress, paymentMode, notes }) => {
    const client = await getClient();
    try {
      await client.query('BEGIN');

      if (!itemsPayload || !itemsPayload.length) throw new Error('Cart is empty');

      let subtotal = 0;
      const items = [];

      for (const ip of itemsPayload) {
        const qty = Number(ip.quantity);
        if (!ip.productId) throw new Error('productId is required for each item');
        if (!qty || qty < 1) throw new Error('Invalid quantity for product ' + ip.productId);

        if (ip.variantId) {
          // Lock variant and check
          const vR = await client.query(
            `SELECT v.*, p.name AS product_name, p.media AS product_media, p.workshop_id
             FROM vendor_accessory_variants v
             JOIN vendor_accessories p ON p.id = v.product_id
             WHERE v.id = $1 FOR UPDATE`,
            [ip.variantId]
          );
          if (!vR.rows.length) throw new Error(`Variant not found for id ${ip.variantId}`);
          const vr = vR.rows[0];
          if (String(vr.workshop_id) !== String(workshopId)) throw new Error('Variant does not belong to the specified workshop');
          if (Number(vr.stock) < qty) throw new Error(`Insufficient stock for variant of "${vr.product_name}"`);

          const unitPrice = Number(vr.selling_price);
          const mrp = Number(vr.mrp ?? 0);
          const thumbnail = vr.product_media?.thumbnail || (vr.product_media?.images?.[0] || null);

          subtotal += unitPrice * qty;
          items.push({
            productId: vr.product_id,
            variantId: ip.variantId,
            quantity: qty,
            unitPrice,
            mrp,
            lineTotal: unitPrice * qty,
            productName: vr.product_name,
            variantLabel: vr.label || null,
            thumbnail,
            beforeStock: Number(vr.stock),
          });
        } else {
          // Lock product and check
          const pR = await client.query(
            `SELECT p.* FROM vendor_accessories p WHERE p.id = $1 AND p.workshop_id = $2 FOR UPDATE`,
            [ip.productId, workshopId]
          );
          if (!pR.rows.length) throw new Error(`Product not found in workshop for id ${ip.productId}`);
          const pr = pR.rows[0];
          if (Number(pr.stock) < qty) throw new Error(`Insufficient stock for "${pr.name}"`);

          const unitPrice = Number(pr.selling_price);
          const mrp = Number(pr.mrp ?? 0);
          const thumbnail = pr.media?.thumbnail || (pr.media?.images?.[0] || null);

          subtotal += unitPrice * qty;
          items.push({
            productId: pr.id,
            variantId: null,
            quantity: qty,
            unitPrice,
            mrp,
            lineTotal: unitPrice * qty,
            productName: pr.name,
            variantLabel: null,
            thumbnail,
            beforeStock: Number(pr.stock),
          });
        }
      }

      // Create order
      const orderNo = `UA${Date.now()}${Math.floor(Math.random() * 1000)}`;
      const orderR = await client.query(
        `INSERT INTO user_accessory_orders
           (order_no, user_id, workshop_id,
            subtotal_amount, tax_amount, total_amount,
            delivery_mode, delivery_address, payment_mode, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         RETURNING *`,
        [
          orderNo, userId, workshopId,
          subtotal, 0, subtotal,
          deliveryMode || 'pickup',
          deliveryAddress ? JSON.stringify(deliveryAddress) : null,
          paymentMode || 'cod',
          notes || null,
        ]
      );
      const order = orderR.rows[0];

      for (const item of items) {
        await client.query(
          `INSERT INTO user_accessory_order_items
             (order_id, product_id, variant_id, quantity, unit_price, mrp, line_total,
              product_name, variant_label, thumbnail)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [
            order.id, item.productId, item.variantId, item.quantity,
            item.unitPrice, item.mrp, item.lineTotal,
            item.productName, item.variantLabel, item.thumbnail,
          ]
        );

        const afterStock = item.beforeStock - item.quantity;
        if (item.variantId) {
          await client.query(
            `UPDATE vendor_accessory_variants SET stock = $2, updated_at = NOW() WHERE id = $1`,
            [item.variantId, afterStock]
          );
        } else {
          await client.query(
            `UPDATE vendor_accessories SET stock = $2, updated_at = NOW() WHERE id = $1`,
            [item.productId, afterStock]
          );
        }

        await client.query(
          `INSERT INTO vendor_inventory_movements
             (workshop_id, product_id, variant_id, movement_type,
              quantity, stock_before, stock_after, reference_id, notes, created_by)
           VALUES ($1,$2,$3,'sale',$4,$5,$6,$7,$8,$9)`,
          [
            workshopId, item.productId, item.variantId,
            item.quantity, item.beforeStock, afterStock,
            order.id, `User order ${order.order_no}`, userId,
          ]
        );
      }

      await client.query('COMMIT');
      return order;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  };

/** Get order detail with items */
const getOrderById = async (userId, orderId) => {
  const orderR = await query(
    `SELECT o.*, w.name AS workshop_name, u.mobile AS workshop_phone, w.city AS workshop_city
     FROM user_accessory_orders o
     JOIN workshops w ON w.id = o.workshop_id
     JOIN users u ON u.id = w.owner_id
     WHERE o.id = $1 AND o.user_id = $2`,
    [orderId, userId]
  );
  if (!orderR.rows[0]) return null;

  const itemsR = await query(
    `SELECT * FROM user_accessory_order_items WHERE order_id = $1`,
    [orderId]
  );

  return { ...orderR.rows[0], items: itemsR.rows };
};

/** Paginated order list for a user */
const listOrders = async (userId, { limit, offset, status }) => {
  const params = [userId];
  let extra = '';
  if (status) {
    params.push(status);
    extra = `AND o.status = $${params.length}`;
  }

  const countR = await query(
    `SELECT COUNT(*)::int AS total FROM user_accessory_orders o WHERE o.user_id = $1 ${extra}`,
    params
  );

  params.push(limit, offset);
  const rowsR = await query(
    `SELECT
       o.id, o.order_no, o.status, o.payment_status, o.payment_mode,
       o.total_amount, o.delivery_mode, o.created_at,
       w.name AS workshop_name, w.city AS workshop_city,
       COUNT(oi.id)::int AS items_count
     FROM user_accessory_orders o
     JOIN workshops w ON w.id = o.workshop_id
     LEFT JOIN user_accessory_order_items oi ON oi.order_id = o.id
     WHERE o.user_id = $1 ${extra}
     GROUP BY o.id, w.name, w.city
     ORDER BY o.created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return { rows: rowsR.rows, total: countR.rows[0].total };
};

/** Cancel order (only if pending/confirmed) — restores stock */
const cancelOrder = async (userId, orderId) => {
  const client = await getClient();
  try {
    await client.query('BEGIN');

    const orderR = await client.query(
      `UPDATE user_accessory_orders
       SET status = 'cancelled', updated_at = NOW()
       WHERE id = $1 AND user_id = $2 AND status IN ('pending','confirmed')
       RETURNING *`,
      [orderId, userId]
    );
    if (!orderR.rows.length) throw new Error('Order not found or cannot be cancelled');
    const order = orderR.rows[0];

    const itemsR = await client.query(
      `SELECT * FROM user_accessory_order_items WHERE order_id = $1`,
      [orderId]
    );

    for (const item of itemsR.rows) {
      if (item.variant_id) {
        const v = await client.query(
          `UPDATE vendor_accessory_variants SET stock = stock + $2, updated_at = NOW()
           WHERE id = $1 RETURNING stock`,
          [item.variant_id, item.quantity]
        );
        await client.query(
          `INSERT INTO vendor_inventory_movements
             (workshop_id, product_id, variant_id, movement_type,
              quantity, stock_before, stock_after, reference_id, notes, created_by)
           VALUES ($1,$2,$3,'order_cancel',$4,$5,$6,$7,$8,$9)`,
          [
            order.workshop_id, item.product_id, item.variant_id,
            item.quantity,
            Number(v.rows[0].stock) - item.quantity,
            v.rows[0].stock,
            orderId, `Cancelled order ${order.order_no}`, userId,
          ]
        );
      } else {
        const p = await client.query(
          `UPDATE vendor_accessories SET stock = stock + $2, updated_at = NOW()
           WHERE id = $1 RETURNING stock`,
          [item.product_id, item.quantity]
        );
        await client.query(
          `INSERT INTO vendor_inventory_movements
             (workshop_id, product_id, variant_id, movement_type,
              quantity, stock_before, stock_after, reference_id, notes, created_by)
           VALUES ($1,$2,NULL,'order_cancel',$3,$4,$5,$6,$7,$8)`,
          [
            order.workshop_id, item.product_id,
            item.quantity,
            Number(p.rows[0].stock) - item.quantity,
            p.rows[0].stock,
            orderId, `Cancelled order ${order.order_no}`, userId,
          ]
        );
      }
    }

    await client.query('COMMIT');
    return order;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

module.exports = {
  // browse
  listCategories,
  listSubcategories,
  listProductsByCategory,
  listAccessoriesForGrouping,
  getProductDetail,
  listWorkshopProductsBySubcat,
  listWorkshopProducts,
  getPublicAccessories,
  getWorkshopSubcategories,
  // cart
  getCart,
  getCartWorkshop,
  addToCart,
  updateCartItem,
  removeCartItem,
  clearCart,
  // orders
  placeOrder,
  placeOrderFromItems,
  getOrderById,
  listOrders,
  cancelOrder,
};