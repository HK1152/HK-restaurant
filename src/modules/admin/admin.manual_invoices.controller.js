'use strict';

const { pool } = require('../../config/database');

const createManualInvoice = async (req, res) => {
  try {
    const {
      invoiceNo,
      invoiceDate,
      customerName,
      customerPhone,
      customerAddress,
      customerPin,
      customerPan,
      customerGstin,
      placeOfSupply,
      shippingName,
      shippingAddress,
      subtotalAmount,
      discountAmount,
      taxableAmount,
      cgstRate,
      cgstAmount,
      sgstRate,
      sgstAmount,
      grandTotal,
      items,
      hsnType,
      remark,
    } = req.body;

    if (!invoiceNo) {
      return res.status(400).json({ success: false, message: 'Invoice number is required' });
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'At least one item is required' });
    }

    let finalInvoiceNo = invoiceNo;

    // Check if the invoice number already exists
    const checkQuery = 'SELECT 1 FROM manual_invoices WHERE invoice_no = $1';
    const checkRes = await pool.query(checkQuery, [invoiceNo]);

    if (checkRes.rows.length > 0) {
      // If it exists, find the prefix (e.g. "SD" from "SD1")
      const prefixMatch = invoiceNo.match(/^([a-zA-Z\-_]+)/);
      const prefix = prefixMatch ? prefixMatch[1] : 'SD';

      // Fetch all invoices with this prefix to find the next sequential number
      const fetchAllQuery = 'SELECT invoice_no FROM manual_invoices WHERE invoice_no LIKE $1';
      const allRes = await pool.query(fetchAllQuery, [`${prefix}%`]);

      let maxNum = 0;
      for (const row of allRes.rows) {
        const numMatch = row.invoice_no.match(/(\d+)$/);
        if (numMatch) {
          const num = parseInt(numMatch[1], 10);
          if (num > maxNum) {
            maxNum = num;
          }
        }
      }
      finalInvoiceNo = `${prefix}${maxNum + 1}`;
    }

    const query = `
      INSERT INTO manual_invoices (
        invoice_no,
        invoice_date,
        customer_name,
        customer_phone,
        customer_address,
        customer_pin,
        customer_pan,
        customer_gstin,
        place_of_supply,
        shipping_name,
        shipping_address,
        subtotal_amount,
        discount_amount,
        taxable_amount,
        cgst_rate,
        cgst_amount,
        sgst_rate,
        sgst_amount,
        grand_total,
        items,
        hsn_type,
        remark
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
        $12, $13, $14, $15, $16, $17, $18, $19, $20::jsonb, $21, $22
      )
      RETURNING *;
    `;

    const values = [
      finalInvoiceNo,
      invoiceDate || new Date().toISOString().split('T')[0],
      customerName || null,
      customerPhone || null,
      customerAddress || null,
      customerPin || null,
      customerPan || null,
      customerGstin || null,
      placeOfSupply || null,
      shippingName || null,
      shippingAddress || null,
      subtotalAmount || 0,
      discountAmount || 0,
      taxableAmount || 0,
      cgstRate || 0,
      cgstAmount || 0,
      sgstRate || 0,
      sgstAmount || 0,
      grandTotal || 0,
      JSON.stringify(items),
      hsnType || 'SAC',
      remark || null,
    ];

    const result = await pool.query(query, values);

    return res.status(201).json({
      success: true,
      message: 'Invoice saved successfully',
      data: result.rows[0],
    });
  } catch (err) {
    console.error('Error saving manual invoice:', err);

    // Duplicate invoice number fallback check
    if (err.code === '23505') {
      return res.status(409).json({
        success: false,
        message: `Invoice number already exists. Please try again.`,
      });
    }

    return res.status(500).json({
      success: false,
      message: 'Failed to save invoice',
      error: err.message,
    });
  }
};

const getNextInvoiceNumber = async (req, res) => {
  try {
    const prefix = 'SD';
    const fetchAllQuery = 'SELECT invoice_no FROM manual_invoices WHERE invoice_no LIKE $1';
    const allRes = await pool.query(fetchAllQuery, [`${prefix}%`]);

    let maxNum = 0;
    for (const row of allRes.rows) {
      const numMatch = row.invoice_no.match(/(\d+)$/);
      if (numMatch) {
        const num = parseInt(numMatch[1], 10);
        if (num > maxNum) {
          maxNum = num;
        }
      }
    }
    const nextInvoiceNo = `${prefix}${maxNum + 1}`;

    return res.status(200).json({
      success: true,
      nextInvoiceNo,
    });
  } catch (err) {
    console.error('Error fetching next invoice number:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch next invoice number',
      error: err.message,
    });
  }
};

const updateManualInvoice = async (req, res) => {
  try {
    const { invoiceNo } = req.params;
    const {
      invoiceDate,
      customerName,
      customerPhone,
      customerAddress,
      customerPin,
      customerPan,
      customerGstin,
      placeOfSupply,
      shippingName,
      shippingAddress,
      subtotalAmount,
      discountAmount,
      taxableAmount,
      cgstRate,
      cgstAmount,
      sgstRate,
      sgstAmount,
      grandTotal,
      items,
      hsnType,
      remark,
    } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'At least one item is required' });
    }

    const query = `
      UPDATE manual_invoices SET
        invoice_date = $2,
        customer_name = $3,
        customer_phone = $4,
        customer_address = $5,
        customer_pin = $6,
        customer_pan = $7,
        customer_gstin = $8,
        place_of_supply = $9,
        shipping_name = $10,
        shipping_address = $11,
        subtotal_amount = $12,
        discount_amount = $13,
        taxable_amount = $14,
        cgst_rate = $15,
        cgst_amount = $16,
        sgst_rate = $17,
        sgst_amount = $18,
        grand_total = $19,
        items = $20::jsonb,
        hsn_type = $21,
        remark = $22,
        updated_at = CURRENT_TIMESTAMP
      WHERE invoice_no = $1
      RETURNING *;
    `;

    const values = [
      invoiceNo,
      invoiceDate || new Date().toISOString().split('T')[0],
      customerName || null,
      customerPhone || null,
      customerAddress || null,
      customerPin || null,
      customerPan || null,
      customerGstin || null,
      placeOfSupply || null,
      shippingName || null,
      shippingAddress || null,
      subtotalAmount || 0,
      discountAmount || 0,
      taxableAmount || 0,
      cgstRate || 0,
      cgstAmount || 0,
      sgstRate || 0,
      sgstAmount || 0,
      grandTotal || 0,
      JSON.stringify(items),
      hsnType || 'SAC',
      remark || null,
    ];

    const result = await pool.query(query, values);

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Invoice not found' });
    }

    return res.status(200).json({
      success: true,
      message: 'Invoice updated successfully',
      data: result.rows[0],
    });
  } catch (err) {
    console.error('Error updating manual invoice:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to update invoice',
      error: err.message,
    });
  }
};
const getManualInvoice = async (req, res) => {
  try {
    const { invoiceNo } = req.params;
    const query = 'SELECT * FROM manual_invoices WHERE invoice_no = $1';
    const result = await pool.query(query, [invoiceNo]);

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Invoice not found' });
    }

    return res.status(200).json({
      success: true,
      data: result.rows[0],
    });
  } catch (err) {
    console.error('Error fetching manual invoice:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch manual invoice',
      error: err.message,
    });
  }
};

module.exports = { createManualInvoice, getNextInvoiceNumber, updateManualInvoice, getManualInvoice };
