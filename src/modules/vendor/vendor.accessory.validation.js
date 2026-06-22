'use strict';

const Joi = require('joi');

const VEHICLE_TYPES = ['2W', '4W', 'truck', 'bus', 'tractor', 'other'];

// ── Product ──────────────────────────────────────────────────
const productBase = {
  categoryId:        Joi.string().uuid(),
  subcategoryId:     Joi.string().uuid(),
  name:              Joi.string().min(2).max(200),
  brand:             Joi.string().max(100).allow('', null),
  sku:               Joi.string().max(100).allow('', null),
  description:       Joi.string().max(2000).allow('', null),

  vehicleTypes:      Joi.array().items(Joi.string().valid(...VEHICLE_TYPES)),
  compatibleMakes:   Joi.array().items(Joi.string().max(100)),
  compatibleModels:  Joi.array().items(Joi.string().max(100)),

  mrp:               Joi.number().positive(),
  sellingPrice:      Joi.number().positive(),
  gstPercent:        Joi.number().min(0).max(100).precision(2).optional(),
  gstIncluded:       Joi.boolean().optional(),

  stock:             Joi.number().integer().min(0),
  lowStockThreshold: Joi.number().integer().min(0),

  media: Joi.object({
    thumbnail: Joi.string().uri().allow(null, ''),
    images:    Joi.array().items(Joi.string().uri()).max(10),
  }),
};

const createProductSchema = Joi.object({
  ...productBase,
  name:         productBase.name.required(),
  mrp:          productBase.mrp.required(),
  sellingPrice: productBase.sellingPrice.required(),
  gstPercent:   productBase.gstPercent,
  gstIncluded:  productBase.gstIncluded,
});

const updateProductSchema = Joi.object({
  ...productBase,
  isActive: Joi.boolean(),
}).min(1);

// ── Variant ──────────────────────────────────────────────────
const variantSchema = Joi.object({
  id:           Joi.string().uuid(),         // present = update
  size:         Joi.string().max(50).allow('', null),
  color:        Joi.string().max(50).allow('', null),
  material:     Joi.string().max(50).allow('', null),
  sku:          Joi.string().max(100).allow('', null),
  mrp:          Joi.number().positive().required(),
  sellingPrice: Joi.number().positive().required(),
  stock:        Joi.number().integer().min(0),
  imageUrl:     Joi.string().uri().allow('', null),
  isActive:     Joi.boolean(),
});

// ── List query ───────────────────────────────────────────────
const listProductsQuerySchema = Joi.object({
  q:             Joi.string().max(100).allow(''),
  categoryId:    Joi.string().uuid(),
  subcategoryId: Joi.string().uuid(),
  vehicleType:   Joi.string().valid(...VEHICLE_TYPES),
  lowStock:      Joi.string().valid('true', 'false'),
  page:          Joi.number().integer().min(1),
  limit:         Joi.number().integer().min(1).max(100),
});

module.exports = {
  createProductSchema,
  updateProductSchema,
  variantSchema,
  listProductsQuerySchema,
};