'use strict';

const router = require('express').Router();

const authRoutes = require('./vendor.auth.routes');
const profileRoutes = require('./vendor.profile.routes');
const servicesRoutes = require('./vendor.services.routes');
const productsRoutes = require('./vendor.products.routes');
const bookingsRoutes = require('./vendor.bookings.routes');
const earningsRoutes = require('./vendor.earnings.routes');
const staffRoutes = require('./vendor.staff.routes');
const costsRoutes = require('./vendor.costs.routes');
const accessoryRoutes = require('./vendor.accessory.routes');
const jobCardRoutes = require('./vendor.jobcard.routes');
const financeRoutes = require('./vendor.finance.routes');
const commissionRoutes = require('./vendor.commissions.routes');
const analyticsRoutes = require('./vendor.analytics.routes');

router.use('/', authRoutes);
router.use('/', profileRoutes);
router.use('/', servicesRoutes);
router.use('/', productsRoutes);
router.use('/', bookingsRoutes);
router.use('/', earningsRoutes);
router.use('/', staffRoutes);
router.use('/', costsRoutes);

router.use('/accessories', accessoryRoutes);
router.use('/job-cards', jobCardRoutes);
router.use('/finance', financeRoutes);
router.use('/analytics', analyticsRoutes);
router.use('/', commissionRoutes);

module.exports = router;