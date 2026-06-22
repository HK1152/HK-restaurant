'use strict';

const router = require('express').Router();
const { requireAdmin } = require('./admin.common');

// Public admin routes
router.use(require('./admin.auth.routes'));

// Protected admin routes (apply auth middleware to all subsequent routes)
router.use(...requireAdmin);

router.use(require('./admin.vendors.routes'));
router.use(require('./admin.costs.routes'));
router.use(require('./admin.users.routes'));
router.use(require('./admin.services.routes'));
router.use(require('./admin.coupons.routes'));
router.use(require('./admin.bookings.routes'));
router.use('/finance', require('./admin.finance.routes'));
router.use(require('./admin.analytics.routes'));
router.use(require('./admin.manual_invoices.routes'));

module.exports = router;