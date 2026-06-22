'use strict';

const router = require('express').Router();
const Joi = require('joi');
const routeService = require('./route.service');
const ApiResponse = require('../../shared/utils/response.util');

const waypointSchema = Joi.object({
  lat: Joi.number().min(-90).max(90).required(),
  lng: Joi.number().min(-180).max(180).required(),
});

const optimizeSchema = Joi.object({
  fromLat: Joi.number().min(-90).max(90).required(),
  fromLng: Joi.number().min(-180).max(180).required(),
  toLat: Joi.number().min(-90).max(90).required(),
  toLng: Joi.number().min(-180).max(180).required(),
  waypoints: Joi.array().items(waypointSchema).max(20).default([]),
  preference: Joi.string().trim().max(50).optional(),
});

const parseAndValidateQuery = (query) => {
  const payload = {
    fromLat: Number(query.fromLat),
    fromLng: Number(query.fromLng),
    toLat: Number(query.toLat),
    toLng: Number(query.toLng),
    waypoints: [],
  };

  const { error, value } = optimizeSchema.validate(payload);
  if (error) return { error };
  return { value };
};

router.post('/optimize', async (req, res, next) => {
  try {
    const { error, value } = optimizeSchema.validate(req.body || {});
    if (error) return ApiResponse.error(res, error.details[0].message, 422);

    const data = await routeService.optimizeRoute(value);
    return ApiResponse.success(res, data);
  } catch (err) {
    next(err);
  }
});

router.get('/ola-route', async (req, res, next) => {
  try {
    const { error, value } = parseAndValidateQuery(req.query || {});
    if (error) return ApiResponse.error(res, error.details[0].message, 422);

    const data = await routeService.getOlaRoute(value);
    return ApiResponse.success(res, data);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
