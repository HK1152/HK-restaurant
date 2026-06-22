'use strict';

/**
 * payment.routes.js
 *
 * Public endpoints:
 *   POST /webhook          — Razorpay webhook (no auth, raw body)
 *
 * Customer (user) endpoints:
 *   POST /initiate         — start online payment for a completed job
 *   POST /create-order     — alias for /initiate
 *   POST /verify           — verify Razorpay signature + capture payment
 *
 * Vendor endpoints:
 *   POST /cod-confirm      — vendor confirms COD cash received from customer
 */

const router = require('express').Router();
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/role.middleware');
const { paymentLimiter } = require('../../middleware/rateLimit.middleware');
const paymentService = require('./payment.service');
const ApiResponse = require('../../shared/utils/response.util');
const Joi = require('joi');

// Razorpay webhook — raw body, no auth middleware
router.post('/webhook', async (req, res, next) => {
  try {
    const sig = req.headers['x-razorpay-signature'];
    await paymentService.handleWebhook(req.body, sig);
    res.status(200).json({ received: true });
  } catch (err) { next(err); }
});

const requireUser   = [authenticate, authorize('user', 'super_admin')];
const requireVendor = [authenticate, authorize('vendor', 'super_admin')];

const initiateSchema = Joi.object({
  bookingId: Joi.string().uuid().required(),
});

const verifySchema = Joi.object({
  bookingId:  Joi.string().uuid().required(),
  orderId:    Joi.string().required(),
  paymentId:  Joi.string().required(),
  signature:  Joi.string().required(),
});

const codConfirmSchema = Joi.object({
  bookingId:       Joi.string().uuid().required(),
  collectedAmount: Joi.number().positive().optional(),
  referenceNo:     Joi.string().max(120).optional(),
  notes:           Joi.string().max(500).optional(),
});

/**
 * POST /api/v1/payments/initiate
 * Customer initiates Razorpay order for a completed job.
 * Returns: { orderId, amount, currency, key }
 */
router.post('/initiate', ...requireUser, paymentLimiter, async (req, res, next) => {
  try {
    const { error, value } = initiateSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(422).json({ success: false, message: 'Invalid parameters', errors: error.details.map((d) => d.message) });
    }
    const data = await paymentService.initiatePayment(req.user.id, value);
    return ApiResponse.success(res, data, 'Payment initiated');
  } catch (err) { next(err); }
});

// Alias
router.post('/create-order', ...requireUser, paymentLimiter, async (req, res, next) => {
  try {
    const { error, value } = initiateSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(422).json({ success: false, message: 'Invalid parameters', errors: error.details.map((d) => d.message) });
    }
    const data = await paymentService.initiatePayment(req.user.id, value);
    return ApiResponse.success(res, data, 'Payment order created');
  } catch (err) { next(err); }
});

/**
 * POST /api/v1/payments/verify
 * Customer verifies Razorpay payment after checkout.
 * Returns: { verified, paymentId, invoiceId, paymentStatus }
 */
router.post('/verify', ...requireUser, paymentLimiter, async (req, res, next) => {
  try {
    const { error, value } = verifySchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(422).json({ success: false, message: 'Invalid parameters', errors: error.details.map((d) => d.message) });
    }
    const data = await paymentService.verifyPayment(req.user.id, value);
    return ApiResponse.success(res, data, 'Payment verified successfully');
  } catch (err) { next(err); }
});

/**
 * POST /api/v1/payments/cod-confirm
 * Vendor confirms COD cash was collected from customer.
 * Commission stays UNPAID — admin collects separately.
 * Returns: { payment, paymentType }
 */
router.post('/cod-confirm', ...requireVendor, paymentLimiter, async (req, res, next) => {
  try {
    const { error, value } = codConfirmSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(422).json({ success: false, message: 'Invalid parameters', errors: error.details.map((d) => d.message) });
    }
    const data = await paymentService.confirmCodPayment(req.user.id, value);
    return ApiResponse.success(res, data, 'COD confirmed');
  } catch (err) { next(err); }
});

module.exports = router;