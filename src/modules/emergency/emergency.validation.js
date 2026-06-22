'use strict';

const Joi = require('joi');

exports.searchEmergencySchema = Joi.object({
  lat: Joi.number().min(-90).max(90).required(),
  lng: Joi.number().min(-180).max(180).required(),
});
