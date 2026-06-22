'use strict';

const { query } = require('../../config/database');

const CACHE_TTL_MS = 5 * 60 * 1000;
let cache = {
  data: null,
  expiresAt: 0,
};

const normalizeCategoryKey = (value) => {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_');
};

const buildCatalog = (rows) => {
  const byKey = new Map();
  const byId = new Map();
  const aliasToKey = new Map();
  const sourceByKey = {};
  const productKeys = new Set();
  const serviceKeys = new Set();

  for (const row of rows) {
    const categoryKey = row.category_key;
    const category = byKey.get(categoryKey) || {
      id: row.id,
      categoryKey,
      label: row.label,
      icon: row.icon,
      color: row.color,
      type: row.type,
      description: row.description,
      suggestedBrands: row.suggested_brands || [],
      specFields: row.spec_fields || [],
      displayOrder: row.display_order || 0,
    };

    byKey.set(categoryKey, category);
    byId.set(row.id, category);

    if (category.type === 'product') productKeys.add(categoryKey);
    else serviceKeys.add(categoryKey);

    if (!sourceByKey[categoryKey]) sourceByKey[categoryKey] = [];

    const selfKey = normalizeCategoryKey(categoryKey);
    aliasToKey.set(selfKey, categoryKey);
    if (!sourceByKey[categoryKey].includes(selfKey)) {
      sourceByKey[categoryKey].push(selfKey);
    }

    const aliasKey = normalizeCategoryKey(row.alias_key);
    if (aliasKey) {
      aliasToKey.set(aliasKey, categoryKey);
      if (!sourceByKey[categoryKey].includes(aliasKey)) {
        sourceByKey[categoryKey].push(aliasKey);
      }
    }
  }

  const categories = Array.from(byKey.values()).sort((a, b) => {
    if (a.displayOrder !== b.displayOrder) return a.displayOrder - b.displayOrder;
    return a.categoryKey.localeCompare(b.categoryKey);
  });

  return {
    categories,
    byKey,
    byId,
    aliasToKey,
    sourceByKey,
    productKeys,
    serviceKeys,
  };
};

const fetchCategoryRows = async () => {
  const result = await query(
    `SELECT
       scc.id,
       scc.category_key,
       scc.label,
       scc.icon,
       scc.color,
       scc.type,
       scc.description,
       scc.suggested_brands,
       scc.spec_fields,
       scc.display_order,
       sca.alias_key
     FROM service_category_config scc
     LEFT JOIN service_category_aliases sca
       ON sca.category_id = scc.id
      AND sca.is_active = true
     WHERE scc.is_active = true
     ORDER BY scc.display_order ASC, scc.category_key ASC, sca.alias_key ASC`
  );

  if (!result.rows.length) {
    throw new Error('Category config missing. Seed service_category_config and service_category_aliases.');
  }

  return result.rows;
};

const getCategoryCatalog = async ({ forceRefresh = false } = {}) => {
  const now = Date.now();
  if (!forceRefresh && cache.data && cache.expiresAt > now) {
    return cache.data;
  }

  const rows = await fetchCategoryRows();
  const catalog = buildCatalog(rows);

  cache = {
    data: catalog,
    expiresAt: now + CACHE_TTL_MS,
  };

  return catalog;
};

module.exports = {
  normalizeCategoryKey,
  getCategoryCatalog,
};
