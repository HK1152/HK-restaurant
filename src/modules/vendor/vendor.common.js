"use strict";

const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/role.middleware');
const workshopRepo = require('../workshop/workshop.repository');
const Joi = require('joi');
const AppError = require('../../shared/errors/AppError');

const requireVendor = [authenticate, authorize('vendor')];

const getWorkshop = async (userId) => {
  const workshop = await workshopRepo.findByOwnerId(userId);
  if (!workshop) {
    throw new AppError('Workshop not registered. Please complete workshop registration first.', 404);
  }
  return workshop;
};

const workingHoursSchema = Joi.object({
  ownerName: Joi.string().max(150).optional(),
  workingHoursStartTime: Joi.string().pattern(/^([01]\d|2[0-3]):[0-5]\d$/).required(),
  workingHoursCloseTime: Joi.string().pattern(/^([01]\d|2[0-3]):[0-5]\d$/).required(),
  leaveDay: Joi.string().valid('sunday','monday','tuesday','wednesday','thursday','friday','saturday').allow(null,'').optional(),
});

const bankAccountSchema = Joi.object({
  bankAccountName: Joi.string().max(150).required(),
  bankAccountNo: Joi.string().max(50).required(),
  bankIfscCode: Joi.string().max(20).required(),
  bankName: Joi.string().max(100).required(),
});

const { BOOKING_STATUS } = require('../../shared/constants/bookingStatus');

const updateStatusSchema = Joi.object({
  status: Joi.string().valid(
    BOOKING_STATUS.IN_PROGRESS,
    BOOKING_STATUS.WORK_COMPLETED,
    BOOKING_STATUS.DELIVERED
  ).required(),
  notes: Joi.string().max(500),
});

const rejectBookingSchema = Joi.object({
  reason: Joi.string().max(500).required(),
});


const registerSchema = Joi.object({
  mobile: Joi.string().length(10).pattern(/^\d+$/).required(),
  ownerName: Joi.string().max(150).required(),
  email: Joi.string().email().max(255).optional().allow('', null),
  password: Joi.string().min(6).max(100).required(),

  name: Joi.string().max(200).required(),
  category: Joi.string().max(500).required(),
  description: Joi.string().max(1000).required(),

  address: Joi.string().required(),
  city: Joi.string().required(),
  state: Joi.string().required(),
  pincode: Joi.string().required(),

  latitude: Joi.number().required(),
  longitude: Joi.number().required(),

  vehicleTypes: Joi.array()
    .items(Joi.string())
    .min(1)
    .required(),

  supportsPickup: Joi.boolean().default(false),
  supportsEmergency: Joi.boolean().default(false),
  supportsTow: Joi.boolean().default(false),

  workshopType: Joi.string()
    .valid('local', 'authorize')
    .default('local'),

  workingHoursStartTime: Joi.string().pattern(/^([01]\d|2[0-3]):[0-5]\d$/).required(),
  workingHoursCloseTime: Joi.string().pattern(/^([01]\d|2[0-3]):[0-5]\d$/).required(),
  leaveDay: Joi.string().valid('sunday','monday','tuesday','wednesday','thursday','friday','saturday').allow(null,'').optional(),
});

const addServiceSchema = Joi.object({
  name: Joi.string().trim().required(),
  basePrice: Joi.number().min(0).allow(null, '').optional(),
  sellingPrice: Joi.number().min(0).allow(null, '').optional(),
  price: Joi.number().min(0).allow(null, '').optional(),
  discountPrice: Joi.number().min(0).allow(null, '').optional(),
  discountPercent: Joi.number().min(0).max(100).allow(null, '').optional(),
  durationMins: Joi.number().integer().min(0).allow(null, '').optional(),
  gstPercent: Joi.number().min(0).max(100).allow(null, '').optional(),
  gstIncluded: Joi.boolean().allow(null, '').optional(),
});

const updateServiceSchema = Joi.object({
  price: Joi.number().min(0).allow(null, '').optional(),
  basePrice: Joi.number().min(0).allow(null, '').optional(),
  sellingPrice: Joi.number().min(0).allow(null, '').optional(),
  discountPrice: Joi.number().min(0).allow(null, '').optional(),
  discountPercent: Joi.number().min(0).max(100).allow(null, '').optional(),
  durationMins: Joi.number().integer().min(0).allow(null, '').optional(),
  isAvailable: Joi.boolean().allow(null, '').optional(),
});

const addProductSchema = Joi.object({
  category: Joi.string().trim().required(),
  name: Joi.string().trim().required(),
  brand: Joi.string().trim().required(),
  description: Joi.string().max(1000).allow(null, '').optional(),
  imageUrl: Joi.string().uri().allow(null, '').optional(),
  specs: Joi.object().optional(),
  price: Joi.number().min(0).required(),
  originalPrice: Joi.number().min(0).allow(null, '').optional(),
  discountPct: Joi.number().min(0).max(100).allow(null, '').optional(),
  inStock: Joi.boolean().default(true),
  vehicleTypes: Joi.array().items(Joi.string()).optional(),
  gstPercent: Joi.number().min(0).max(100).optional(),
  gstIncluded: Joi.boolean().optional(),
});

const updateProductSchema = Joi.object({
  name: Joi.string().trim().optional(),
  brand: Joi.string().trim().optional(),
  description: Joi.string().max(1000).allow(null, '').optional(),
  imageUrl: Joi.string().uri().allow(null, '').optional(),
  specs: Joi.object().optional(),
  price: Joi.number().min(0).optional(),
  originalPrice: Joi.number().min(0).allow(null, '').optional(),
  discountPct: Joi.number().min(0).max(100).allow(null, '').optional(),
  inStock: Joi.boolean().optional(),
  vehicleTypes: Joi.array().items(Joi.string()).optional(),
  gstPercent: Joi.number().min(0).max(100).optional(),
  gstIncluded: Joi.boolean().optional(),
});

const resolveSellingPrice = ({ sellingPrice, price, discountPrice, discountPercent, basePrice }) => {
  const resolved = sellingPrice ?? price ?? discountPrice;
  if (resolved !== undefined && resolved !== null && resolved !== '') {
    return Number(resolved);
  }
  const base = basePrice ? Number(basePrice) : 0;
  const discPct = discountPercent ? Number(discountPercent) : 0;
  if (base > 0 && discPct > 0) {
    return Number((base - (base * discPct) / 100).toFixed(2));
  }
  return base;
};

module.exports = {
  requireVendor,
  getWorkshop,
  workingHoursSchema,
  registerSchema,
  bankAccountSchema,
  updateStatusSchema,
  rejectBookingSchema,
  addServiceSchema,
  updateServiceSchema,
  addProductSchema,
  updateProductSchema,
  resolveSellingPrice,
  AppError,
};

