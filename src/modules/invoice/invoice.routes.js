'use strict';

const router = require('express').Router();
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/role.middleware');
const v = require('./invoice.validation');
const validate = require('../../middleware/validate.middleware').validate;
const ctrl = require('./invoice.controller');

// User endpoints
router.get('/user', authenticate, authorize('user'), validate(v.listSchema, 'query'), ctrl.userList);
router.get('/user/export', authenticate, authorize('user'), validate(v.exportSchema, 'query'), ctrl.userExportExcel);
router.get('/user/:id', authenticate, authorize('user'), v.invoiceIdParam, ctrl.userGet);

// Vendor endpoints
router.get('/vendor', authenticate, authorize('vendor'), validate(v.vendorListSchema, 'query'), ctrl.vendorList);
router.get('/vendor/export/earnings', authenticate, authorize('vendor'), validate(v.exportSchema, 'query'), ctrl.vendorEarningsExportExcel);

// Admin exports (full report)
router.get('/admin/export/invoices', authenticate, authorize('admin', 'super_admin'), validate(v.exportSchema, 'query'), ctrl.adminExportExcel);

module.exports = router;

