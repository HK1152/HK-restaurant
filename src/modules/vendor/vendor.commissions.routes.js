"use strict";

/**
 * vendor.commissions.routes.js
 * Read-only vendor commission endpoints.
 * No business logic changes — only code cleanup and formatting.
 */

const router = require('express').Router();
const Joi = require('joi');
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/role.middleware');
const { validate } = require('../../middleware/validate.middleware');
const ApiResponse = require('../../shared/utils/response.util');
const commissionService = require('../commission/commission.service');
const { parsePagination } = require('../../shared/utils/pagination.util');

const requireVendor = [authenticate, authorize('vendor')];

const listSchema = Joi.object({
  status: Joi.string().valid('PAID', 'UNPAID').optional(),
  paymentType: Joi.string().valid('ONLINE', 'COD').optional(),
  from: Joi.date().iso().optional(),
  to: Joi.date().iso().optional(),
  page: Joi.number().integer().min(1).optional(),
  limit: Joi.number().integer().min(1).max(100).optional(),
});

router.get(
  '/commissions',
  ...requireVendor,
  validate(listSchema, 'query'),
  async (req, res, next) => {
    try {
      const { page, limit } = parsePagination(req.query);
      const result = await commissionService.listVendorCommissions(req.user.id, {
        status: req.query.status || null,
        paymentType: req.query.paymentType || null,
        from: req.query.from || null,
        to: req.query.to || null,
        page,
        limit,
      });

      return ApiResponse.paginated(res, result.rows, { total: result.total, page, limit });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;