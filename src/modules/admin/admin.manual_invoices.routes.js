'use strict';

const router = require('express').Router();
const { createManualInvoice, getNextInvoiceNumber, updateManualInvoice, getManualInvoice } = require('./admin.manual_invoices.controller');
const { downloadManualInvoicePdf } = require('./admin.manual_invoices.pdf');

/**
 * @route  POST /api/v1/admin/manual-invoices
 * @desc   Create and save a manual invoice to the database
 * @access Admin
 */
router.post('/manual-invoices', createManualInvoice);

/**
 * @route  GET /api/v1/admin/manual-invoices/next-number
 * @desc   Get the next sequential invoice number
 * @access Admin
 */
router.get('/manual-invoices/next-number', getNextInvoiceNumber);

/**
 * @route  GET /api/v1/admin/manual-invoices/:invoiceNo/pdf
 * @desc   Generate and download PDF for a manual invoice
 * @access Admin
 * NOTE: Must be registered BEFORE /:invoiceNo to avoid route conflict
 */
router.get('/manual-invoices/:invoiceNo/pdf', downloadManualInvoicePdf);

/**
 * @route  GET /api/v1/admin/manual-invoices/:invoiceNo
 * @desc   Get manual invoice details by invoice number
 * @access Admin
 */
router.get('/manual-invoices/:invoiceNo', getManualInvoice);

/**
 * @route  PUT /api/v1/admin/manual-invoices/:invoiceNo
 * @desc   Update an existing manual invoice in the database
 * @access Admin
 */
router.put('/manual-invoices/:invoiceNo', updateManualInvoice);

module.exports = router;
