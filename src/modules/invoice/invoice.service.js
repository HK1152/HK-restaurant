'use strict';

const { getClient } = require('../../config/database');
const invoiceRepo = require('./invoice.repository');

const generateInvoiceForPayment = async (paymentId) => {
  const dbClient = await getClient();
  try {
    await dbClient.query('BEGIN');
    const invoice = await invoiceRepo.createInvoiceFromCapturedPayment(dbClient, paymentId);
    await dbClient.query('COMMIT');
    return invoice;
  } catch (err) {
    await dbClient.query('ROLLBACK');
    throw err;
  } finally {
    dbClient.release();
  }
};

const listUserInvoices = async (userId, query) => {
  return invoiceRepo.listUserInvoices(userId, query);
};

const listVendorInvoices = async (workshopId, query) => {
  return invoiceRepo.listVendorInvoices(workshopId, query);
};

const getInvoiceDetails = async (invoiceId) => {
  return invoiceRepo.getInvoiceDetails(invoiceId);
};

const adminInvoiceReportRows = async (query) => {
  return invoiceRepo.listAdminInvoiceReportRows(query);
};

const vendorEarningsRows = async (workshopId, query) => {
  return invoiceRepo.listVendorEarningsRows(workshopId, query);
};

module.exports = {
  generateInvoiceForPayment,
  listUserInvoices,
  listVendorInvoices,
  getInvoiceDetails,
  adminInvoiceReportRows,
  vendorEarningsRows,
};

