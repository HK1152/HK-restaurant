'use strict';

const PDFDocument = require('pdfkit');
const { pool } = require('../../config/database');

// ─── Helpers ──────────────────────────────────────────────────

const formatDate = (dateString) => {
  try {
    const d = new Date(dateString);
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
  } catch {
    return dateString || 'N/A';
  }
};

const fmt = (n) => `Rs. ${Number(n || 0).toFixed(2)}`;

// ─── Colors ───────────────────────────────────────────────────
const AMBER      = '#ca8a04';   // tailwind yellow-600
const YELLOW_BG  = '#ffe303';   // items table header yellow
const WHITE      = '#ffffff';
const BLACK      = '#111827';
const GRAY_900   = '#111827';
const GRAY_800   = '#1f2937';
const GRAY_700   = '#374151';
const GRAY_600   = '#4b5563';
const GRAY_500   = '#6b7280';
const GRAY_400   = '#9ca3af';
const GRAY_50    = '#f9fafb';
const BORDER     = '#d1d5db';

// ─── PDF Page dimensions (A4 in points) ───────────────────────
const PW = 595;
const PH = 842;
const ML = 28;   // margin left
const MR = 28;   // margin right
const CW = PW - ML - MR; // content width = 539

// ─── Draw helpers ─────────────────────────────────────────────

/**
 * Horizontal rule
 */
const hr = (doc, y, color = BORDER, thickness = 0.5) => {
  doc.save().rect(ML, y, CW, thickness).fill(color).restore();
};

/**
 * Draw a filled rect
 */
const fillRect = (doc, x, y, w, h, color) => {
  doc.save().rect(x, y, w, h).fill(color).restore();
};

/**
 * Draw rect border only
 */
const strokeRect = (doc, x, y, w, h, color = BORDER, lw = 0.5) => {
  doc.save().lineWidth(lw).strokeColor(color).rect(x, y, w, h).stroke().restore();
};

/**
 * Text with color + font. Returns doc for chaining.
 */
const txt = (doc, text, x, y, opts = {}, color = GRAY_800, font = 'Helvetica', size = 8) => {
  doc.save().font(font).fontSize(size).fillColor(color).text(String(text ?? ''), x, y, opts).restore();
};

/**
 * Two-column label: value row
 */
const labelVal = (doc, label, value, x, y, colW, size = 7.5) => {
  const lw = colW * 0.42;
  txt(doc, label, x, y, { width: lw, lineBreak: false }, GRAY_500, 'Helvetica', size);
  txt(doc, value, x + lw, y, { width: colW - lw }, GRAY_800, 'Helvetica', size);
};

// ─── Build PDF buffer ─────────────────────────────────────────

const buildInvoicePdfBuffer = (inv) => {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: `Invoice ${inv.invoice_no || ''}` } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // ── Pre-compute data ──────────────────────────────────────
    const items      = inv.items || [];
    const hsnType    = inv.hsn_type || 'SAC';
    const cgstRate   = Number(inv.cgst_rate) || 0;
    const sgstRate   = Number(inv.sgst_rate) || 0;
    const taxPercent = cgstRate + sgstRate;

    const totalQuantity  = items.reduce((s, i) => s + (Number(i.quantity) || 0), 0);
    const sumItemAmounts = items.reduce((s, i) => {
      const qty = Number(i.quantity) || 0;
      const rate = Number(i.rate) || 0;
      return s + qty * rate * (1 + taxPercent / 100);
    }, 0);
    const discountAmount = Number(inv.discount_amount || 0);
    const grandTotalVal  = sumItemAmounts - discountAmount;

    const hsnGroups = {};
    items.forEach((item) => {
      const hsn = item.hsnCode || 'N/A';
      if (!hsnGroups[hsn]) hsnGroups[hsn] = { taxableAmount: 0, cgstAmount: 0, sgstAmount: 0, totalTax: 0 };
      const amt = Number(item.amount) || 0;
      hsnGroups[hsn].taxableAmount += amt;
      hsnGroups[hsn].cgstAmount   += amt * (cgstRate / 100);
      hsnGroups[hsn].sgstAmount   += amt * (sgstRate / 100);
      hsnGroups[hsn].totalTax     += amt * (taxPercent / 100);
    });
    const hsnRowsArr = Object.entries(hsnGroups).map(([hsn, v]) => ({ hsn, ...v }));
    const totalTaxable   = hsnRowsArr.reduce((s, r) => s + r.taxableAmount, 0);
    const totalCgst      = hsnRowsArr.reduce((s, r) => s + r.cgstAmount, 0);
    const totalSgst      = hsnRowsArr.reduce((s, r) => s + r.sgstAmount, 0);
    const totalTaxAmount = hsnRowsArr.reduce((s, r) => s + r.totalTax, 0);

    // ── Outer border ──────────────────────────────────────────
    strokeRect(doc, ML, 10, CW, PH - 20, BORDER, 0.8);

    // ═══════════════════════════════════════════════════════════
    // HEADER SECTION
    // ═══════════════════════════════════════════════════════════
    let y = 18;
    const headerH = 88;

    // Left: Company Info
    const halfW = CW / 2;

    txt(doc, 'MOTNIC PRIVATE LIMITED', ML + 6, y, { width: halfW - 12 }, AMBER, 'Helvetica-Bold', 16);
    y += 22;
    txt(doc, 'The Landmark, Kudasan, Gandhinagar, Gujarat 382421', ML + 6, y, { width: halfW - 12 }, GRAY_700, 'Helvetica', 7.5);
    y += 11;
    txt(doc, 'Phone: +91 7861981570', ML + 6, y, { width: halfW - 12 }, GRAY_700, 'Helvetica', 7.5);
    y += 11;
    txt(doc, 'GSTIN: 24AAUCM4028P1ZT', ML + 6, y, { width: halfW - 12 }, GRAY_700, 'Helvetica', 7.5);
    y += 11;
    txt(doc, 'PAN Number: AAUCM4028P', ML + 6, y, { width: halfW - 12 }, GRAY_700, 'Helvetica', 7.5);

    // Vertical divider between left & right in header
    const divX = ML + halfW;
    doc.save().lineWidth(0.5).strokeColor(BORDER).moveTo(divX, 14).lineTo(divX, 14 + headerH).stroke().restore();

    // Right: Invoice Info
    const rx = divX + 10;
    const rw = halfW - 20;
    let ry = 18;

    txt(doc, 'TAX INVOICE', rx, ry, { width: rw * 0.7 }, GRAY_600, 'Helvetica-Bold', 13);
    txt(doc, 'ORIGINAL FOR RECIPIENT', rx + rw * 0.68, ry + 3, { width: rw * 0.32 }, GRAY_400, 'Helvetica', 5.5);
    ry += 20;

    txt(doc, 'Invoice No:', rx, ry, { width: 55, lineBreak: false }, GRAY_700, 'Helvetica', 7.5);
    txt(doc, inv.invoice_no || '', rx + 55, ry, { width: rw - 55 }, GRAY_900, 'Helvetica-Bold', 7.5);
    ry += 12;

    txt(doc, 'Invoice Date:', rx, ry, { width: 60, lineBreak: false }, GRAY_700, 'Helvetica', 7.5);
    txt(doc, formatDate(inv.invoice_date), rx + 60, ry, { width: rw - 60 }, GRAY_800, 'Helvetica', 7.5);
    ry += 12;

    txt(doc, 'Email id:', rx, ry, { width: 45, lineBreak: false }, GRAY_700, 'Helvetica', 7.5);
    txt(doc, 'info@motnic.com', rx + 45, ry, { width: rw - 45 }, GRAY_800, 'Helvetica', 7.5);
    ry += 12;

    txt(doc, 'Website:', rx, ry, { width: 45, lineBreak: false }, GRAY_700, 'Helvetica', 7.5);
    txt(doc, 'www.motnic.com', rx + 45, ry, { width: rw - 45 }, GRAY_800, 'Helvetica', 7.5);

    // Header bottom border
    y = 18 + headerH;
    hr(doc, y);

    // ═══════════════════════════════════════════════════════════
    // BILL TO / SHIP TO
    // ═══════════════════════════════════════════════════════════
    y += 8;
    const sectionTop = y;

    // BILL TO
    txt(doc, 'BILL TO', ML + 6, y, { width: halfW - 12 }, GRAY_600, 'Helvetica-Bold', 7.5);
    y += 11;
    hr(doc, y, AMBER, 1);
    y += 6;

    txt(doc, inv.customer_name || 'N/A', ML + 6, y, { width: halfW - 12 }, GRAY_900, 'Helvetica-Bold', 8);
    y += 11;
    txt(doc, inv.customer_address || 'N/A', ML + 6, y, { width: halfW - 12 }, GRAY_700, 'Helvetica', 7.5);
    y += 11;
    txt(doc, `Pin: ${inv.customer_pin || 'N/A'}`, ML + 6, y, { width: halfW - 12 }, GRAY_700, 'Helvetica', 7.5);
    y += 11;

    labelVal(doc, 'Phone:', inv.customer_phone || 'N/A', ML + 6, y, halfW - 12, 7.5);
    y += 11;
    labelVal(doc, 'PAN Number:', inv.customer_pan || 'N/A', ML + 6, y, halfW - 12, 7.5);
    y += 11;
    labelVal(doc, 'GSTIN:', inv.customer_gstin || 'N/A', ML + 6, y, halfW - 12, 7.5);
    y += 11;
    labelVal(doc, 'Place of Supply:', inv.place_of_supply || 'N/A', ML + 6, y, halfW - 12, 7.5);

    const billEndY = y + 14;

    // SHIP TO (right column)
    let sy = sectionTop;

    // Vertical divider
    doc.save().lineWidth(0.5).strokeColor(BORDER).moveTo(divX, sectionTop - 4).lineTo(divX, billEndY).stroke().restore();

    txt(doc, 'SHIP TO', rx, sy, { width: rw }, GRAY_600, 'Helvetica-Bold', 7.5);
    sy += 11;
    hr(doc, sy, AMBER, 1);
    sy += 6;

    txt(doc, inv.shipping_name || inv.customer_name || 'N/A', rx, sy, { width: rw }, GRAY_900, 'Helvetica-Bold', 8);
    sy += 11;
    txt(doc, inv.shipping_address || inv.customer_address || 'N/A', rx, sy, { width: rw }, GRAY_700, 'Helvetica', 7.5);
    sy += 11;
    txt(doc, `Pin: ${inv.customer_pin || 'N/A'}`, rx, sy, { width: rw }, GRAY_700, 'Helvetica', 7.5);

    y = billEndY;
    hr(doc, y);

    // ═══════════════════════════════════════════════════════════
    // ITEMS TABLE
    // ═══════════════════════════════════════════════════════════
    y += 4;

    // Column widths (total = CW)
    const colW = {
      sno:    30,
      item:   165,
      hsn:    58,
      qty:    50,
      rate:   70,
      tax:    80,
      amount: CW - 30 - 165 - 58 - 50 - 70 - 80  // ~86
    };

    const COL_X = {
      sno:    ML,
      item:   ML + colW.sno,
      hsn:    ML + colW.sno + colW.item,
      qty:    ML + colW.sno + colW.item + colW.hsn,
      rate:   ML + colW.sno + colW.item + colW.hsn + colW.qty,
      tax:    ML + colW.sno + colW.item + colW.hsn + colW.qty + colW.rate,
      amount: ML + colW.sno + colW.item + colW.hsn + colW.qty + colW.rate + colW.tax,
    };

    const ROW_H = 18;

    // Header row
    fillRect(doc, ML, y, CW, ROW_H, YELLOW_BG);
    const thY = y + 5;
    doc.save().font('Helvetica-Bold').fontSize(7.5).fillColor(BLACK);
    doc.text('S. No.',   COL_X.sno    + 3, thY, { width: colW.sno  - 3, lineBreak: false });
    doc.text('Item',     COL_X.item   + 3, thY, { width: colW.item - 3, lineBreak: false });
    doc.text(hsnType,    COL_X.hsn    + 3, thY, { width: colW.hsn  - 3, lineBreak: false });
    doc.text('Quantity', COL_X.qty    + 3, thY, { width: colW.qty  - 3, lineBreak: false });
    doc.text('Rate',     COL_X.rate   + 3, thY, { width: colW.rate - 3, lineBreak: false });
    doc.text('Tax/Unit', COL_X.tax    + 3, thY, { width: colW.tax  - 3, lineBreak: false });
    doc.text('Amount',   COL_X.amount + 3, thY, { width: colW.amount - 3, align: 'right', lineBreak: false });
    doc.restore();

    // Column border lines in header
    [COL_X.item, COL_X.hsn, COL_X.qty, COL_X.rate, COL_X.tax, COL_X.amount].forEach((cx) => {
      doc.save().lineWidth(0.4).strokeColor(BORDER).moveTo(cx, y).lineTo(cx, y + ROW_H).stroke().restore();
    });
    y += ROW_H;

    // Item rows
    items.forEach((item, idx) => {
      const rate = Number(item.rate) || 0;
      const qty  = Number(item.quantity) || 0;
      const totalTax = qty * rate * (taxPercent / 100);
      const amount   = qty * rate * (1 + taxPercent / 100);

      const rowBg = idx % 2 === 1 ? GRAY_50 : WHITE;
      fillRect(doc, ML, y, CW, ROW_H, rowBg);

      const tdY = y + 5;
      doc.save().font('Helvetica').fontSize(7.5).fillColor(GRAY_800);
      doc.text(String(idx + 1),          COL_X.sno    + 3, tdY, { width: colW.sno  - 3, lineBreak: false });
      doc.text(item.itemName || '',       COL_X.item   + 3, tdY, { width: colW.item - 6, lineBreak: false });
      doc.text(item.hsnCode || '',        COL_X.hsn    + 3, tdY, { width: colW.hsn  - 3, lineBreak: false });
      doc.text(String(qty),              COL_X.qty    + 3, tdY, { width: colW.qty  - 3, lineBreak: false });
      doc.text(`Rs. ${rate.toFixed(2)}`, COL_X.rate   + 3, tdY, { width: colW.rate - 3, lineBreak: false });
      doc.text(`Rs. ${totalTax.toFixed(2)} (${taxPercent}%)`, COL_X.tax + 3, tdY, { width: colW.tax - 3, lineBreak: false });
      doc.text(`Rs. ${amount.toFixed(2)}`,  COL_X.amount + 3, tdY, { width: colW.amount - 5, align: 'right', lineBreak: false });
      doc.restore();

      [COL_X.item, COL_X.hsn, COL_X.qty, COL_X.rate, COL_X.tax, COL_X.amount].forEach((cx) => {
        doc.save().lineWidth(0.3).strokeColor(BORDER).moveTo(cx, y).lineTo(cx, y + ROW_H).stroke().restore();
      });
      hr(doc, y + ROW_H);
      y += ROW_H;
    });

    // Spacer row with Discount label (height 40)
    const spacerH = 40;
    fillRect(doc, ML, y, CW, spacerH, WHITE);
    txt(doc, 'Discount', COL_X.amount - 48, y + spacerH - 14, { width: 45, align: 'right', lineBreak: false }, GRAY_500, 'Helvetica', 7.5);
    txt(doc, `- Rs. ${discountAmount.toFixed(2)}`, COL_X.amount + 3, y + spacerH - 14, { width: colW.amount - 5, align: 'right', lineBreak: false }, GRAY_800, 'Helvetica', 7.5);
    [COL_X.item, COL_X.hsn, COL_X.qty, COL_X.rate, COL_X.tax, COL_X.amount].forEach((cx) => {
      doc.save().lineWidth(0.3).strokeColor(BORDER).moveTo(cx, y).lineTo(cx, y + spacerH).stroke().restore();
    });
    hr(doc, y + spacerH);
    y += spacerH;

    // TOTAL row
    fillRect(doc, ML, y, CW, ROW_H, GRAY_50);
    doc.save().font('Helvetica-Bold').fontSize(8).fillColor(GRAY_900);
    doc.text('TOTAL',                         COL_X.item   + 3, y + 5, { width: colW.item - 3, lineBreak: false });
    doc.text(`${totalQuantity} Units`,         COL_X.qty    + 3, y + 5, { width: colW.qty  - 3, lineBreak: false });
    doc.text(`Rs. ${totalTaxAmount.toFixed(2)}`, COL_X.tax + 3, y + 5, { width: colW.tax  - 3, lineBreak: false });
    doc.text(`Rs. ${grandTotalVal.toFixed(2)}`,  COL_X.amount + 3, y + 5, { width: colW.amount - 5, align: 'right', lineBreak: false });
    doc.restore();
    [COL_X.item, COL_X.hsn, COL_X.qty, COL_X.rate, COL_X.tax, COL_X.amount].forEach((cx) => {
      doc.save().lineWidth(0.3).strokeColor(BORDER).moveTo(cx, y).lineTo(cx, y + ROW_H).stroke().restore();
    });
    hr(doc, y + ROW_H);
    y += ROW_H + 4;

    // ═══════════════════════════════════════════════════════════
    // TAX TABLE (HSN-wise)
    // ═══════════════════════════════════════════════════════════
    const taxColW = {
      hsn:     CW * 0.15,
      taxable: CW * 0.17,
      cgstR:   CW * 0.10,
      cgstA:   CW * 0.14,
      sgstR:   CW * 0.10,
      sgstA:   CW * 0.14,
      total:   CW - CW * 0.15 - CW * 0.17 - CW * 0.10 - CW * 0.14 - CW * 0.10 - CW * 0.14,
    };
    const TAX_X = {
      hsn:     ML,
      taxable: ML + taxColW.hsn,
      cgstR:   ML + taxColW.hsn + taxColW.taxable,
      cgstA:   ML + taxColW.hsn + taxColW.taxable + taxColW.cgstR,
      sgstR:   ML + taxColW.hsn + taxColW.taxable + taxColW.cgstR + taxColW.cgstA,
      sgstA:   ML + taxColW.hsn + taxColW.taxable + taxColW.cgstR + taxColW.cgstA + taxColW.sgstR,
      total:   ML + taxColW.hsn + taxColW.taxable + taxColW.cgstR + taxColW.cgstA + taxColW.sgstR + taxColW.sgstA,
    };

    const TH = 14; // tax header row height

    // Row 1: CGST | SGST spanning headers
    fillRect(doc, ML, y, CW, TH, GRAY_50);
    // Draw sub-header texts for merged cells (span 2 rows)
    doc.save().font('Helvetica-Bold').fontSize(6.5).fillColor(GRAY_700);
    doc.text('Taxable Amount', TAX_X.taxable + 3, y + 4, { width: taxColW.taxable - 3, align: 'center', lineBreak: false });
    doc.text('CGST',           TAX_X.cgstR   + 3, y + 4, { width: taxColW.cgstR + taxColW.cgstA - 3, align: 'center', lineBreak: false });
    doc.text('SGST',           TAX_X.sgstR   + 3, y + 4, { width: taxColW.sgstR + taxColW.sgstA - 3, align: 'center', lineBreak: false });
    doc.restore();

    // Vertical lines
    Object.values(TAX_X).slice(1).forEach((cx) => {
      doc.save().lineWidth(0.3).strokeColor(BORDER).moveTo(cx, y).lineTo(cx, y + TH).stroke().restore();
    });
    hr(doc, y + TH);
    y += TH;

    // Row 2: sub-column labels
    fillRect(doc, ML, y, CW, TH, GRAY_50);
    doc.save().font('Helvetica-Bold').fontSize(6.5).fillColor(GRAY_700);
    doc.text(hsnType,         TAX_X.hsn     + 3, y + 4, { width: taxColW.hsn     - 3, lineBreak: false });
    doc.text('Rate',          TAX_X.cgstR   + 3, y + 4, { width: taxColW.cgstR   - 3, lineBreak: false });
    doc.text('Amount',        TAX_X.cgstA   + 3, y + 4, { width: taxColW.cgstA   - 3, align: 'right', lineBreak: false });
    doc.text('Rate',          TAX_X.sgstR   + 3, y + 4, { width: taxColW.sgstR   - 3, lineBreak: false });
    doc.text('Amount',        TAX_X.sgstA   + 3, y + 4, { width: taxColW.sgstA   - 3, align: 'right', lineBreak: false });
    doc.text('Total Tax Amt', TAX_X.total   + 3, y + 4, { width: taxColW.total   - 5, align: 'right', lineBreak: false });
    doc.restore();
    Object.values(TAX_X).slice(1).forEach((cx) => {
      doc.save().lineWidth(0.3).strokeColor(BORDER).moveTo(cx, y).lineTo(cx, y + TH).stroke().restore();
    });
    hr(doc, y + TH);
    y += TH;

    // Data rows
    hsnRowsArr.forEach((row) => {
      fillRect(doc, ML, y, CW, TH, WHITE);
      doc.save().font('Helvetica').fontSize(7).fillColor(GRAY_800);
      doc.text(row.hsn,                                  TAX_X.hsn     + 3, y + 4, { width: taxColW.hsn     - 3, lineBreak: false });
      doc.text(`Rs. ${row.taxableAmount.toFixed(2)}`,    TAX_X.taxable + 3, y + 4, { width: taxColW.taxable - 5, align: 'right', lineBreak: false });
      doc.text(`${cgstRate}%`,                           TAX_X.cgstR   + 3, y + 4, { width: taxColW.cgstR   - 3, lineBreak: false });
      doc.text(`Rs. ${row.cgstAmount.toFixed(2)}`,       TAX_X.cgstA   + 3, y + 4, { width: taxColW.cgstA   - 5, align: 'right', lineBreak: false });
      doc.text(`${sgstRate}%`,                           TAX_X.sgstR   + 3, y + 4, { width: taxColW.sgstR   - 3, lineBreak: false });
      doc.text(`Rs. ${row.sgstAmount.toFixed(2)}`,       TAX_X.sgstA   + 3, y + 4, { width: taxColW.sgstA   - 5, align: 'right', lineBreak: false });
      doc.text(`Rs. ${row.totalTax.toFixed(2)}`,         TAX_X.total   + 3, y + 4, { width: taxColW.total   - 5, align: 'right', lineBreak: false });
      doc.restore();
      Object.values(TAX_X).slice(1).forEach((cx) => {
        doc.save().lineWidth(0.3).strokeColor(BORDER).moveTo(cx, y).lineTo(cx, y + TH).stroke().restore();
      });
      hr(doc, y + TH);
      y += TH;
    });

    // Total row
    fillRect(doc, ML, y, CW, TH, GRAY_50);
    doc.save().font('Helvetica-Bold').fontSize(7).fillColor(GRAY_900);
    doc.text('Total',                             TAX_X.hsn     + 3, y + 4, { width: taxColW.hsn     - 3, lineBreak: false });
    doc.text(`Rs. ${totalTaxable.toFixed(2)}`,    TAX_X.taxable + 3, y + 4, { width: taxColW.taxable - 5, align: 'right', lineBreak: false });
    doc.text(`Rs. ${totalCgst.toFixed(2)}`,       TAX_X.cgstA   + 3, y + 4, { width: taxColW.cgstA   - 5, align: 'right', lineBreak: false });
    doc.text(`Rs. ${totalSgst.toFixed(2)}`,       TAX_X.sgstA   + 3, y + 4, { width: taxColW.sgstA   - 5, align: 'right', lineBreak: false });
    doc.text(`Rs. ${totalTaxAmount.toFixed(2)}`,  TAX_X.total   + 3, y + 4, { width: taxColW.total   - 5, align: 'right', lineBreak: false });
    doc.restore();
    Object.values(TAX_X).slice(1).forEach((cx) => {
      doc.save().lineWidth(0.3).strokeColor(BORDER).moveTo(cx, y).lineTo(cx, y + TH).stroke().restore();
    });
    hr(doc, y + TH);
    y += TH + 6;

    // ═══════════════════════════════════════════════════════════
    // REMARK
    // ═══════════════════════════════════════════════════════════
    txt(doc, 'Remark', ML + 6, y + 4, { width: 50, lineBreak: false }, GRAY_700, 'Helvetica-Bold', 8);
    txt(doc, inv.remark || '', ML + 60, y + 4, { width: CW - 66 }, GRAY_600, 'Helvetica', 7.5);
    y += 20;
    hr(doc, y);
    y += 8;

    // ═══════════════════════════════════════════════════════════
    // FOOTER: Terms | Bank Details | Signature
    // ═══════════════════════════════════════════════════════════
    const footerTop = y;
    const thirdW    = CW / 3;
    const FOOT_H    = 130;

    // ── Terms & Conditions ────────────────────────────────────
    txt(doc, 'Terms & Conditions', ML + 6, y, { width: thirdW - 12 }, GRAY_800, 'Helvetica-Bold', 8);
    y += 12;
    const terms = [
      'Customer will pay the GST',
      'Customer will pay the Delivery charges',
      'Pay due amount within 15 days',
    ];
    terms.forEach((term, i) => {
      txt(doc, `${i + 1}. ${term}`, ML + 6, y, { width: thirdW - 14 }, GRAY_600, 'Helvetica', 7);
      y += 11;
    });

    // ── Bank Details ──────────────────────────────────────────
    const bankX = ML + thirdW;
    doc.save().lineWidth(0.5).strokeColor(BORDER).moveTo(bankX, footerTop - 4).lineTo(bankX, footerTop + FOOT_H).stroke().restore();

    let by = footerTop;
    txt(doc, 'Bank Details', bankX + 8, by, { width: thirdW - 16 }, GRAY_800, 'Helvetica-Bold', 8);
    by += 12;

    const bankDetails = [
      ['Account holder:', 'MOTNIC PRIVATE LIMITED'],
      ['Account number:', '50200119044268'],
      ['Bank:',           'HDFC BANK'],
      ['Branch:',         'Raysan Branch'],
      ['IFSC code:',      'HDFC0005065'],
      ['UPI ID:',         '9909161243@hdfc'],
    ];
    bankDetails.forEach(([label, value]) => {
      const lw2 = thirdW * 0.44;
      txt(doc, label, bankX + 8, by, { width: lw2, lineBreak: false }, GRAY_600, 'Helvetica', 7);
      txt(doc, value, bankX + 8 + lw2, by, { width: thirdW - lw2 - 16 }, GRAY_800, 'Helvetica-Bold', 7);
      by += 11;
    });

    // ── Right Empty Column ────────────────────────────────────
    const sigX = ML + thirdW * 2;
    doc.save().lineWidth(0.5).strokeColor(BORDER).moveTo(sigX, footerTop - 4).lineTo(sigX, footerTop + FOOT_H).stroke().restore();

    y = footerTop + FOOT_H;
    hr(doc, y);
    y += 6;

    // ═══════════════════════════════════════════════════════════
    // SYSTEM GENERATED NOTE
    // ═══════════════════════════════════════════════════════════
    fillRect(doc, ML, y, CW, 18, GRAY_50);
    txt(
      doc,
      'This is a computer-generated invoice and does not require a physical signature.',
      ML, y + 5,
      { width: CW, align: 'center' },
      GRAY_500, 'Helvetica', 7
    );

    doc.end();
  });
};

// ─── Controller ───────────────────────────────────────────────

const downloadManualInvoicePdf = async (req, res) => {
  try {
    const { invoiceNo } = req.params;

    const query  = 'SELECT * FROM manual_invoices WHERE invoice_no = $1';
    const result = await pool.query(query, [invoiceNo]);

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Invoice not found' });
    }

    const invoiceData = result.rows[0];
    const pdfBuffer   = await buildInvoicePdfBuffer(invoiceData);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=Invoice_${invoiceNo}.pdf`);
    res.setHeader('Content-Length', pdfBuffer.length);
    res.send(pdfBuffer);
  } catch (error) {
    console.error('Error generating PDF:', error);
    res.status(500).json({ success: false, message: 'Failed to generate PDF', error: error.message });
  }
};

module.exports = { downloadManualInvoicePdf };
