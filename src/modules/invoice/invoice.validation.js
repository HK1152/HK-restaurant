'use strict';

const Joi = require('joi');

const listSchema = Joi.object({
  from: Joi.date().iso().optional(),
  to: Joi.date().iso().optional(),
  page: Joi.number().integer().min(1).optional(),
  limit: Joi.number().integer().min(1).max(100).optional(),
});

const exportSchema = Joi.object({
  from: Joi.date().iso().optional(),
  to: Joi.date().iso().optional(),
  workshopId: Joi.string().uuid().optional(),
});

const vendorListSchema = Joi.object({
  from: Joi.date().iso().optional(),
  to: Joi.date().iso().optional(),
  page: Joi.number().integer().min(1).optional(),
  limit: Joi.number().integer().min(1).max(100).optional(),
  workshopId: Joi.string().uuid().optional(),
});

const invoiceIdParam = (req, res, next) => {
  const id = req.params.id;
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(id)) return next(new (require('../../shared/errors/AppError'))('Invalid invoice id', 400));
  next();
};

module.exports = {
  listSchema,
  exportSchema,
  vendorListSchema,
  invoiceIdParam,
};

