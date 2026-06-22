'use strict';

const Joi = require('joi');

// Countries that require a state/province parameter
const COUNTRIES_NEEDING_STATE = ['US', 'AU', 'CA'];

/**
 * Schema for previewing a plate (public or protected) – no save.
 */
exports.previewPlateSchema = Joi.object({
  plate:   Joi.string().min(2).max(20).required(),
  country: Joi.string().length(2).uppercase().default('IN'),
  state:   Joi.string().length(2).uppercase().allow('', null).optional(),
}).custom((obj, helpers) => {
  if (COUNTRIES_NEEDING_STATE.includes(obj.country) && !obj.state) {
    return helpers.error('any.invalid', {
      message: `state is required for country ${obj.country}`,
    });
  }
  return obj;
});

/**
 * Schema for adding a vehicle by plate number. 
 */
exports.addVehicleByPlateSchema = Joi.object({
  plate:     Joi.string().min(2).max(20).required(),
  country:   Joi.string().length(2).uppercase().default('IN'),
  state:     Joi.string().length(2).uppercase().allow('', null).optional(),
  isPrimary: Joi.boolean().default(false),
}).custom((obj, helpers) => {
  if (COUNTRIES_NEEDING_STATE.includes(obj.country) && !obj.state) {
    return helpers.error('any.invalid', {
      message: `state is required for country ${obj.country}`,
    });
  }
  return obj;
});

exports.setPrimarySchema = Joi.object({
  isPrimary: Joi.boolean().optional(),
  is_primary: Joi.boolean().optional(),
});