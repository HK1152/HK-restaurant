'use strict';

const ApiResponse = require('../../shared/utils/response.util');
const { exportRowsToXlsxBuffer } = require('../../shared/utils/excel.util');
const { parsePagination } = require('../../shared/utils/pagination.util');
const workshopRepo = require('../workshop/workshop.repository');
const invoiceService = require('./invoice.service');
const AppError = require('../../shared/errors/AppError');

const userList = async (req, res, next) => {
  try {
    const { from, to } = req.query;
    const { page, limit } = parsePagination(req.query);
    const result = await invoiceService.listUserInvoices(req.user.id, {
      from,
      to,
      page,
      limit,
    });
    return ApiResponse.paginated(res, result.rows, {
      total: result.total,
      page,
      limit,
    });
  } catch (err) {
    next(err);
  }
};

const userGet = async (req, res, next) => {
  try {
    const invoice = await invoiceService.getInvoiceDetails(req.params.id);
    if (!invoice) throw new AppError('Invoice not found', 404);

    // Super admin can access everything; users can only access their own invoices.
    if (req.user.role !== 'super_admin' && invoice.user_id !== req.user.id) {
      throw new AppError('Invoice not found', 404);
    }

    return ApiResponse.success(res, invoice);
  } catch (err) {
    next(err);
  }
};

const vendorList = async (req, res, next) => {
  try {
    const { from, to } = req.query;
    const { page, limit } = parsePagination(req.query);

    let workshopId = req.query.workshopId;
    if (req.user.role === 'vendor') {
      const workshop = await workshopRepo.findByOwnerId(req.user.id);
      if (!workshop) throw new AppError('Workshop not registered', 404);
      workshopId = workshop.id;
    }

    if (!workshopId) throw new AppError('workshopId is required', 400);

    const result = await invoiceService.listVendorInvoices(workshopId, {
      from,
      to,
      page,
      limit,
    });

    return ApiResponse.paginated(res, result.rows, {
      total: result.total,
      page,
      limit,
    });
  } catch (err) {
    next(err);
  }
};

const adminExportExcel = async (req, res, next) => {
  try {
    const from = req.query.from || null;
    const to = req.query.to || null;

    const rows = await invoiceService.adminInvoiceReportRows({ from, to });

    const columns = [
      { header: 'Invoice No', key: 'invoice_no', width: 18 },
      { header: 'Booking No', key: 'booking_no', width: 18 },
      { header: 'User Name', key: 'user_name', width: 18 },
      { header: 'User Mobile', key: 'user_mobile', width: 16 },
      { header: 'Workshop', key: 'workshop_name', width: 24 },
      { header: 'Invoice Status', key: 'status', width: 14 },
      { header: 'Payment Method', key: 'payment_method', width: 14 },
      { header: 'Issued At', key: 'issued_at', width: 20 },
      { header: 'Paid At', key: 'paid_at', width: 20 },
      { header: 'Subtotal', key: 'subtotal_amount', width: 12 },
      { header: 'Discount', key: 'discount_amount', width: 12 },
      { header: 'Tax', key: 'tax_amount', width: 12 },
      { header: 'Total', key: 'total_amount', width: 12 },
      { header: 'Platform Fee', key: 'platform_fee_amount', width: 12 },
      { header: 'Vendor Net', key: 'vendor_net_amount', width: 12 },
      { header: 'Payment Status', key: 'payment_status', width: 14 },
      { header: 'Payment Amount', key: 'paid_amount', width: 14 },
      { header: 'Gateway Order Id', key: 'gateway_order_id', width: 22 },
      { header: 'Gateway Payment Id', key: 'gateway_payment_id', width: 22 },
    ];

    const buffer = await exportRowsToXlsxBuffer({
      sheetName: 'Admin - Invoices',
      columns,
      rows,
    });

    const fileName = `motnic_admin_invoices_${Date.now()}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(buffer);
  } catch (err) {
    next(err);
  }
};

const vendorEarningsExportExcel = async (req, res, next) => {
  try {
    const { from, to } = req.query;

    let workshopId = req.query.workshopId;
    if (req.user.role === 'vendor') {
      const workshop = await workshopRepo.findByOwnerId(req.user.id);
      if (!workshop) throw new AppError('Workshop not registered', 404);
      workshopId = workshop.id;
    }

    if (!workshopId) throw new AppError('workshopId is required', 400);

    const rows = await invoiceService.vendorEarningsRows(workshopId, { from: from || null, to: to || null });

    const columns = [
      { header: 'Invoice No', key: 'invoice_no', width: 18 },
      { header: 'Booking No', key: 'booking_no', width: 18 },
      { header: 'User Name', key: 'user_name', width: 18 },
      { header: 'User Mobile', key: 'user_mobile', width: 16 },
      { header: 'Invoice Status', key: 'status', width: 14 },
      { header: 'Payment Method', key: 'payment_method', width: 14 },
      { header: 'Paid At', key: 'paid_at', width: 20 },
      { header: 'Subtotal', key: 'subtotal_amount', width: 12 },
      { header: 'Discount', key: 'discount_amount', width: 12 },
      { header: 'Tax', key: 'tax_amount', width: 12 },
      { header: 'Total', key: 'total_amount', width: 12 },
      { header: 'Platform Fee', key: 'platform_fee_amount', width: 12 },
      { header: 'Vendor Net', key: 'vendor_net_amount', width: 12 },
      { header: 'Payment Status', key: 'payment_status', width: 14 },
      { header: 'Paid Amount', key: 'paid_amount', width: 14 },
      { header: 'Gateway Order Id', key: 'gateway_order_id', width: 22 },
      { header: 'Gateway Payment Id', key: 'gateway_payment_id', width: 22 },
    ];

    const buffer = await exportRowsToXlsxBuffer({
      sheetName: 'Vendor - Earnings',
      columns,
      rows,
    });

    const fileName = `motnic_vendor_earnings_${Date.now()}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(buffer);
  } catch (err) {
    next(err);
  }
};

const userExportExcel = async (req, res, next) => {
  try {
    const { from, to } = req.query;

    const { rows } = await invoiceService.listUserInvoices(req.user.id, {
      from: from || null,
      to: to || null,
      page: 1,
      limit: 10000,
    });

    const columns = [
      { header: 'Invoice No', key: 'invoice_no', width: 18 },
      { header: 'Booking No', key: 'booking_no', width: 18 },
      { header: 'Workshop', key: 'workshop_name', width: 24 },
      { header: 'Invoice Status', key: 'status', width: 14 },
      { header: 'Payment Method', key: 'payment_method', width: 14 },
      { header: 'Issued At', key: 'issued_at', width: 20 },
      { header: 'Paid At', key: 'paid_at', width: 20 },
      { header: 'Subtotal', key: 'subtotal_amount', width: 12 },
      { header: 'Discount', key: 'discount_amount', width: 12 },
      { header: 'Tax', key: 'tax_amount', width: 12 },
      { header: 'Total', key: 'total_amount', width: 12 },
      { header: 'Platform Fee', key: 'platform_fee_amount', width: 12 },
      { header: 'Vendor Net', key: 'vendor_net_amount', width: 12 },
      { header: 'Payment Status', key: 'payment_status', width: 14 },
      { header: 'Paid Amount', key: 'paid_amount', width: 14 },
    ];

    const buffer = await exportRowsToXlsxBuffer({
      sheetName: 'User - Invoice History',
      columns,
      rows,
    });

    const fileName = `motnic_user_invoices_${Date.now()}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(buffer);
  } catch (err) {
    next(err);
  }
};

module.exports = {
  userList,
  userGet,
  vendorList,
  adminExportExcel,
  vendorEarningsExportExcel,
  userExportExcel,
};

