'use strict';

const Joi = require('joi');

exports.createBookingSchema = Joi.object({
  vehicleId: Joi.string().uuid().required(),
  workshopId: Joi.string().uuid(),
  bookingType: Joi.string().valid('service', 'accessory').default('service'),
  serviceType: Joi.string().valid('emergency', 'pickup', 'self').required(),
  services: Joi.array().items(Joi.object({
    // unified identifier for both services and products
    id: Joi.string().uuid().optional(),
    // `serviceId` refers to global `services.id`
    serviceId: Joi.string().uuid().optional(),
    // `workshopServiceId` refers to `workshop_services.id` (scoped price for selected workshop)
    workshopServiceId: Joi.string().uuid().optional(),
    // `productId` / `workshopProductId` refer to workshop_products for accessory bookings
    productId: Joi.string().uuid().optional(),
    workshopProductId: Joi.string().uuid().optional(),
    serviceName: Joi.string(),
    // Price is accepted for backward-compatibility, but server recomputes
    // final pricing from DB (to prevent tampering).
    price: Joi.number().positive().optional(),
    quantity: Joi.number().integer().min(1).default(1),
  }).or('id', 'serviceId', 'workshopServiceId', 'productId', 'workshopProductId')).min(1).required(),
  issueDescription: Joi.string().max(1000),
  issueImages: Joi.array().items(Joi.string().uri()).max(5),
  pickupAddress: Joi.string().max(500).when('serviceType', {
    is: Joi.valid('pickup', 'emergency'), then: Joi.required(),
  }),
  pickupLatitude: Joi.number().min(-90).max(90),
  pickupLongitude: Joi.number().min(-180).max(180),
  payment_method: Joi.string().valid('COD', 'Online').optional(),
  pickupCharge: Joi.number().min(0).optional(),
  emergencyCharge: Joi.number().min(0).optional(),
  scheduledAt: Joi.date().iso().min('now'),
  couponCode: Joi.string().max(30),
  notes: Joi.string().max(500),
  
  // Accept optional client-calculated pricing fields to prevent stripping
  totalAmount: Joi.number().optional(),
  total_amount: Joi.number().optional(),
  taxAmount: Joi.number().optional(),
  tax_amount: Joi.number().optional(),
  serviceTotal: Joi.number().optional(),
  service_total: Joi.number().optional(),
  itemTotal: Joi.number().optional(),
  item_total: Joi.number().optional(),
  platformFee: Joi.number().optional(),
  platform_fee: Joi.number().optional(),
  appliedPlatformFee: Joi.number().optional(),
  dynamicCharges: Joi.number().optional(),
  totalDynamicCharges: Joi.number().optional(),
  appliedGstAmount: Joi.number().optional(),
  appliedVendorCommission: Joi.number().optional(),
  discountAmount: Joi.number().optional(),
  discount_amount: Joi.number().optional(),
});

exports.quoteBookingSchema = Joi.object({
  workshopId: Joi.string().uuid(),
  bookingType: Joi.string().valid('service', 'accessory').default('service'),
  serviceType: Joi.string().valid('emergency', 'pickup', 'self').required(),
  services: Joi.array().items(Joi.object({
    id: Joi.string().uuid().optional(),
    serviceId: Joi.string().uuid().optional(),
    workshopServiceId: Joi.string().uuid().optional(),
    productId: Joi.string().uuid().optional(),
    workshopProductId: Joi.string().uuid().optional(),
    serviceName: Joi.string(),
    price: Joi.number().positive().optional(),
    quantity: Joi.number().integer().min(1).default(1),
  }).or('id', 'serviceId', 'workshopServiceId', 'productId', 'workshopProductId')).min(1).required(),
  issueDescription: Joi.string().max(1000),
  issueImages: Joi.array().items(Joi.string().uri()).max(5),
  pickupAddress: Joi.string().max(500).when('serviceType', {
    is: Joi.valid('pickup', 'emergency'), then: Joi.required(),
  }),
  pickupLatitude: Joi.number().min(-90).max(90),
  pickupLongitude: Joi.number().min(-180).max(180),
  payment_method: Joi.string().valid('COD', 'Online').optional(),
  pickupCharge: Joi.number().min(0).optional(),
  emergencyCharge: Joi.number().min(0).optional(),
  scheduledAt: Joi.date().iso().min('now'),
  couponCode: Joi.string().max(30),
  notes: Joi.string().max(500),
  
  // Accept optional client-calculated pricing fields to prevent stripping
  totalAmount: Joi.number().optional(),
  total_amount: Joi.number().optional(),
  taxAmount: Joi.number().optional(),
  tax_amount: Joi.number().optional(),
  serviceTotal: Joi.number().optional(),
  service_total: Joi.number().optional(),
  itemTotal: Joi.number().optional(),
  item_total: Joi.number().optional(),
  platformFee: Joi.number().optional(),
  platform_fee: Joi.number().optional(),
  appliedPlatformFee: Joi.number().optional(),
  dynamicCharges: Joi.number().optional(),
  totalDynamicCharges: Joi.number().optional(),
  appliedGstAmount: Joi.number().optional(),
  appliedVendorCommission: Joi.number().optional(),
  discountAmount: Joi.number().optional(),
  discount_amount: Joi.number().optional(),
});

exports.cancelBookingSchema = Joi.object({
  reason: Joi.string().max(500),
});

const { BOOKING_STATUS } = require('../../shared/constants/bookingStatus');

exports.updateStatusSchema = Joi.object({
  status: Joi.string().valid(
    BOOKING_STATUS.IN_PROGRESS,
    BOOKING_STATUS.WORK_COMPLETED,
    BOOKING_STATUS.DELIVERED
  ).required(),
  notes: Joi.string().max(500),
});

