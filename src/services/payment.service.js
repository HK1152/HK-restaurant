'use strict';

const crypto = require('crypto');
const logger = require('../config/logger');
const AppError = require('../shared/errors/AppError');

let razorpay;
const getRazorpay = () => {
  if (!razorpay) {
    const Razorpay = require('razorpay');
    razorpay = new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET,
    });
  }
  return razorpay;
};

/**
 * Create Razorpay order
 */
const createOrder = async ({ amount, currency = 'INR', bookingId, userId }) => {
  try {
    const client = getRazorpay();
    const order = await client.orders.create({
      amount: Math.round(amount * 100), // Convert to paise
      currency,
      receipt: `motnic_${bookingId.split('-')[0]}`,
      notes: { bookingId, userId },
    });

    logger.info(`Razorpay order created: ${order.id} for booking ${bookingId}`);
    return order;
  } catch (err) {
    logger.error('Razorpay order creation failed:', err.message);
    throw new AppError('Payment initiation failed', 502);
  }
};

/**
 * Verify Razorpay payment signature
 */
const verifyPaymentSignature = ({ orderId, paymentId, signature }) => {
  const expectedSignature = crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  return expectedSignature === signature;
};

/**
 * Verify Razorpay webhook signature
 */
const verifyWebhookSignature = (rawBody, receivedSignature) => {
  const expectedSignature = crypto
    .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody)
    .digest('hex');

  return expectedSignature === receivedSignature;
};

/**
 * Initiate refund
 */
const initiateRefund = async (paymentId, amount) => {
  try {
    const client = getRazorpay();
    const refund = await client.payments.refund(paymentId, {
      amount: Math.round(amount * 100),
    });
    return refund;
  } catch (err) {
    logger.error('Razorpay refund failed:', err.message);
    throw new AppError('Refund initiation failed', 502);
  }
};

/**
 * Create a Razorpay Linked Account (Route) for bank verification/registration.
 */
const createLinkedAccount = async (workshop, details) => {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    throw new AppError('Razorpay payment gateway credentials (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET) are not set in the environment variables.', 500);
  }

  // Check required workshop details (no fallback dummy values)
  const missing = [];
  if (!workshop.owner_email) missing.push('owner email');
  if (!workshop.owner_mobile) missing.push('owner mobile');
  if (!workshop.owner_name) missing.push('owner name');
  if (!workshop.address) missing.push('address');
  if (!workshop.city) missing.push('city');
  if (!workshop.state) missing.push('state');
  if (!workshop.pincode) missing.push('pincode');

  if (missing.length > 0) {
    throw new AppError(`Workshop profile is incomplete. The following fields are required to register your bank account: ${missing.join(', ')}. Please complete your profile first.`, 400);
  }

  try {
    const client = getRazorpay();
    const account = await client.accounts.create({
      email: workshop.owner_email,
      phone: workshop.owner_mobile,
      type: 'route',
      reference_id: workshop.id,
      legal_business_name: details.bankAccountName,
      business_type: 'individual',
      contact_name: workshop.owner_name,
      profile: {
        category: 'auto_repair',
        subcategory: 'car_repair_services',
        addresses: {
          registered: {
            street1: workshop.address,
            city: workshop.city,
            state: workshop.state,
            postal_code: workshop.pincode,
            country: 'IN'
          }
        }
      },
      funding_sources: [
        {
          type: 'bank_account',
          detail: {
            name: details.bankAccountName,
            ifsc_code: details.bankIfscCode,
            account_number: details.bankAccountNo
          }
        }
      ]
    });
    logger.info(`Razorpay linked account created: ${account.id} for workshop ${workshop.id}`);
    return account.id;
  } catch (err) {
    const errMsg = err.message || err.description || (err.error && err.error.description) || (typeof err === 'object' ? JSON.stringify(err) : String(err));
    logger.error(`[Razorpay] Account creation failed: ${errMsg}`);
    throw new AppError(`Razorpay linked account creation failed: ${errMsg}`, 400);
  }
};

module.exports = { createOrder, verifyPaymentSignature, verifyWebhookSignature, initiateRefund, createLinkedAccount };
