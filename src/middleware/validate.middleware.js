'use strict';

const ApiResponse = require('../shared/utils/response.util');

/**
 * Joi validation middleware factory
 * @param {object} schema - Joi schema
 * @param {'body'|'query'|'params'} source - where to validate
 */
const validate = (schema, source = 'body') => {
  return (req, res, next) => {
    const { error, value } = schema.validate(req[source], {
      abortEarly: false,
      stripUnknown: true,
    });

    if (error) {
      const errors = error.details.map((d) => d.message.replace(/['"]/g, ''));
      return ApiResponse.error(res, 'Validation failed', 422, errors);
    }

    req[source] = value; // Replace with sanitized value
    next();
  };
};

module.exports = { validate };
