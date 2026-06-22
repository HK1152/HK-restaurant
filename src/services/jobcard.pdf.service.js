'use strict';

/**
 * jobcard.pdf.service.js
 *
 * Generates a PDF job card when work is completed.
 * The PDF is uploaded to S3/cloud storage and the URL is used
 * for the WhatsApp document attachment.
 *
 * Uses PDFKit (lightweight, no heavy dependencies).
 * Install: npm install pdfkit
 *
 * For S3 upload: npm install @aws-sdk/client-s3
 * Set env vars: AWS_S3_BUCKET, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION
 * Or swap _uploadToCloud() for your storage provider.
 */

const path = require('path');
const { query } = require('../config/database');

// ─── Lazy-require PDFKit so server doesn't crash if not installed ─

let PDFDocument;
const _getPDF = () => {
  if (!PDFDocument) {
    try { PDFDocument = require('pdfkit'); }
    catch (e) { throw new Error('pdfkit not installed. Run: npm install pdfkit'); }
  }
  return PDFDocument;
};

// ─── Cloud upload (swap for your provider) ───────────────────

const { uploadToCloudinary, formatCloudinaryUrl } = require('./cloudinary.service');

/**
 * Upload buffer to Cloudinary and return public URL.
 */
const _uploadToCloud = async (buffer, filename) => {
  try {
    const result = await uploadToCloudinary(buffer, {
      folder: 'workshop images',
      filename
    });
    const formattedUrl = formatCloudinaryUrl(result.secure_url || result.url);
    return formattedUrl;
  } catch (error) {
    console.error('[PDF] Cloudinary upload failed:', error.message);
    return null;
  }
};

// ─── Data loader ──────────────────────────────────────────────

const _loadJobCardData = async (bookingId) => {
  const bookingR = await query(
    `SELECT
       b.id, b.booking_no, b.status, b.notes,
       b.service_total, b.pickup_charge, b.emergency_charge,
       b.discount_amount, b.tax_amount, b.total_amount, b.final_amount,
       b.scheduled_at, b.delivery_at, b.created_at,
       b.work_started_at, b.work_completed_at,
       b.advisor_name, b.supervisor_name, b.customer_type,
       b.chassis_no, b.engine_no, b.km_driven,
       b.applied_platform_fee, b.applied_gst_amount,
       u.name  AS customer_name, u.mobile AS customer_mobile, u.email AS customer_email,
       v.registration_no, v.brand AS vehicle_brand, v.model AS vehicle_model,
       v.vehicle_type, v.fuel_type, v.year AS vehicle_year,
       w.name  AS workshop_name, w.address AS workshop_address,
       w.city  AS workshop_city, w.state AS workshop_state,
       wu.mobile AS workshop_mobile
     FROM bookings b
     JOIN users u     ON u.id = b.user_id
     LEFT JOIN vehicles v   ON v.id = b.vehicle_id
     LEFT JOIN workshops w  ON w.id = b.workshop_id
     LEFT JOIN users wu     ON wu.id = w.owner_id
     WHERE b.id = $1 AND b.deleted_at IS NULL`,
    [bookingId]
  );
  if (!bookingR.rows.length) throw new Error('Booking not found');
  const b = bookingR.rows[0];

  const servicesR = await query(
    `SELECT COALESCE(bs.item_name, bs.service_name, s.name) AS name,
            bs.price, COALESCE(bs.quantity, 1) AS quantity,
            (bs.price * COALESCE(bs.quantity, 1)) AS line_total
     FROM booking_services bs
     LEFT JOIN services s ON s.id = bs.service_id
     WHERE bs.booking_id = $1
     ORDER BY name`,
    [bookingId]
  );

  const complaintsR = await query(
    `SELECT complaint, workshop_finding, action
     FROM booking_complaints
     WHERE booking_id = $1
     ORDER BY created_at`,
    [bookingId]
  );

  return { ...b, services: servicesR.rows, complaints: complaintsR.rows };
};

// ─── PDF builder ──────────────────────────────────────────────

const _fmt  = (n) => `Rs.${Number(n || 0).toFixed(2)}`;
const _date = (d) => d
  ? new Date(d).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata', hour12: true,
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    })
  : 'N/A';

const _buildPdf = (data) => {
  return new Promise((resolve, reject) => {
    const Doc = _getPDF();
    const doc = new Doc({
      size: 'A4',
      margin: 0,
      info: { Title: `Job Card ${data.booking_no}` }
    });
    const chunks = [];
    doc.on('data',  c => chunks.push(c));
    doc.on('end',   () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // ── Color palette (Motnic brand) ──────────────────────────
    const BLACK      = '#0A0A0A';   // near-black brand primary
    const ACCENT     = '#F5A623';   // amber/orange accent
    const WHITE      = '#FFFFFF';
    const GRAY_DARK  = '#374151';
    const GRAY_MID   = '#6B7280';
    const GRAY_LIGHT = '#F3F4F6';
    const BORDER_CLR = '#E5E7EB';
    const LOGO_URL   = 'https://res.cloudinary.com/dal5pgy3h/image/upload/v1781066929/Vector_gcdqmi.png';

    const PW = 595;  // A4 width pts
    const PH = 842;  // A4 height pts
    const ML = 36;   // margin left
    const MR = 36;   // margin right
    const W  = PW - ML - MR;  // 523 usable pts

    // ── Helper: draw a horizontal rule ───────────────────────
    const hr = (y, color = BORDER_CLR, thickness = 0.5) => {
      doc.rect(ML, y, W, thickness).fill(color);
    };

    // ── Helper: badge pill ────────────────────────────────────
    const badge = (text, x, y, bg = ACCENT, fg = BLACK) => {
      const tw = doc.widthOfString(text, { fontSize: 7.5 });
      const bw = tw + 14;
      doc.roundedRect(x, y, bw, 14, 3).fill(bg);
      doc.fillColor(fg).font('Helvetica-Bold').fontSize(7.5)
         .text(text, x + 7, y + 3.5, { width: tw, lineBreak: false });
    };

    // ================================================================
    // HEADER  (black bar, full width)
    // ================================================================
    doc.rect(0, 0, PW, 72).fill(BLACK);

    // Logo from cloudinary URL (fetch via https — PDFKit supports remote images)
    try {
      doc.image(LOGO_URL, ML, 14, { height: 44 });
    } catch (_) {
      // fallback: text logo
      doc.fillColor(WHITE).font('Helvetica-Bold').fontSize(20)
         .text('MOTNIC', ML, 22);
    }

    // Right side: JOB CARD title + booking no
    doc.fillColor(WHITE).font('Helvetica-Bold').fontSize(20)
       .text('JOB CARD', 0, 20, { align: 'right', width: PW - MR });
    doc.fillColor(ACCENT).font('Helvetica-Bold').fontSize(10)
       .text(`#${data.booking_no}`, 0, 44, { align: 'right', width: PW - MR });

    let y = 82;

    // ================================================================
    // STATUS STRIP  (thin amber line + status badge)
    // ================================================================
    doc.rect(0, y, PW, 22).fill(GRAY_LIGHT);
    const statusMap = {
      completed : 'COMPLETED',
      in_progress: 'IN PROGRESS',
      pending   : 'PENDING',
      cancelled : 'CANCELLED',
    };
    const statusLabel = statusMap[data.status] || (data.status || 'N/A').toUpperCase();
    const statusBg = data.status === 'completed' ? '#16A34A'
                   : data.status === 'cancelled'  ? '#DC2626'
                   : ACCENT;
    badge(statusLabel, ML, y + 4, statusBg, WHITE);

    // Right: generated date
    doc.fillColor(GRAY_MID).font('Helvetica').fontSize(7.5)
       .text(`Generated: ${_date(new Date())}`, 0, y + 7, { align: 'right', width: PW - MR });

    y += 28;

    // ================================================================
    // SECTION: Workshop  |  Customer  (two-column)
    // ================================================================
    const COL1_X = ML;
    const COL2_X = ML + W / 2 + 8;
    const COL_W  = W / 2 - 8;

    // Section label row
    doc.fillColor(BLACK).font('Helvetica-Bold').fontSize(7.5)
       .text('WORKSHOP DETAILS', COL1_X, y);
    doc.fillColor(BLACK).font('Helvetica-Bold').fontSize(7.5)
       .text('CUSTOMER DETAILS', COL2_X, y);
    y += 11;
    hr(y, ACCENT, 1.5); y += 6;

    const _infoBlock = (lines, cx, startY, colW = COL_W) => {
      let iy = startY;
      doc.font('Helvetica').fontSize(8.5).fillColor(GRAY_DARK);
      for (const [label, val] of lines) {
        if (!val) continue;
        doc.fillColor(GRAY_MID).font('Helvetica').fontSize(7.5)
           .text(label, cx, iy, { width: colW * 0.38, lineBreak: false });
        doc.fillColor(GRAY_DARK).font('Helvetica').fontSize(8.5)
           .text(String(val), cx + colW * 0.38, iy, { width: colW * 0.62 });
        iy += 13;
      }
      return iy;
    };

    const wsLines = [
      ['Name',    data.workshop_name],
      ['Address', data.workshop_address],
      ['City',    [data.workshop_city, data.workshop_state].filter(Boolean).join(', ')],
      ['Phone',   data.workshop_mobile],
    ];
    const cuLines = [
      ['Name',    data.customer_name],
      ['Phone',   data.customer_mobile],
      ['Email',   data.customer_email],
      ['Type',    data.customer_type],
    ];

    const endWS = _infoBlock(wsLines, COL1_X, y);
    const endCU = _infoBlock(cuLines, COL2_X, y);
    y = Math.max(endWS, endCU) + 8;

    // ================================================================
    // SECTION: Vehicle  |  Timeline
    // ================================================================
    hr(y, BORDER_CLR); y += 10;
    doc.fillColor(BLACK).font('Helvetica-Bold').fontSize(7.5)
       .text('VEHICLE DETAILS', COL1_X, y);
    doc.fillColor(BLACK).font('Helvetica-Bold').fontSize(7.5)
       .text('SERVICE TIMELINE', COL2_X, y);
    y += 11;
    hr(y, ACCENT, 1.5); y += 6;

    const vhLines = [
      ['Reg No',   data.registration_no],
      ['Vehicle',  [data.vehicle_brand, data.vehicle_model, data.vehicle_year].filter(Boolean).join(' ')],
      ['Type',     data.vehicle_type],
      ['Fuel',     data.fuel_type],
      ['KM',       data.km_driven ? `${data.km_driven} km` : null],
      ['Chassis',  data.chassis_no],
      ['Engine',   data.engine_no],
    ];
    const tlLines = [
      ['Booked',    _date(data.created_at)],
      ['Started',   _date(data.work_started_at)],
      ['Completed', _date(data.work_completed_at)],
      ['Delivery',  data.delivery_at ? _date(data.delivery_at) : null],
      ['Advisor',   data.advisor_name],
      ['Supervisor',data.supervisor_name],
    ];

    const endVH = _infoBlock(vhLines, COL1_X, y);
    const endTL = _infoBlock(tlLines, COL2_X, y);
    y = Math.max(endVH, endTL) + 8;

    // ================================================================
    // SECTION: Customer Complaints
    // ================================================================
    if (data.complaints && data.complaints.length) {
      hr(y, BORDER_CLR); y += 10;
      doc.fillColor(BLACK).font('Helvetica-Bold').fontSize(7.5)
         .text('COMPLAINTS & FINDINGS', ML, y);
      y += 11;
      hr(y, ACCENT, 1.5); y += 6;

      for (const c of data.complaints) {
        const rowH = 28;
        doc.rect(ML, y, W, rowH).fill(GRAY_LIGHT);
        doc.rect(ML, y, 3, rowH).fill(ACCENT);  // left accent bar

        doc.fillColor(BLACK).font('Helvetica-Bold').fontSize(8)
           .text(c.complaint, ML + 8, y + 4, { width: W - 90, lineBreak: false });

        if (c.workshop_finding) {
          doc.fillColor(GRAY_MID).font('Helvetica').fontSize(7.5)
             .text(`Finding: ${c.workshop_finding}`, ML + 8, y + 16, { width: W - 90, lineBreak: false });
        }

        const actionColors = {
          addressed_now: { bg: '#16A34A', fg: WHITE },
          deferred      : { bg: '#D97706', fg: WHITE },
          rejected      : { bg: '#DC2626', fg: WHITE },
          monitoring    : { bg: '#2563EB', fg: WHITE },
        };
        const ac = actionColors[c.action] || { bg: GRAY_MID, fg: WHITE };
        const actionLabel = (c.action || 'N/A').replace(/_/g, ' ').toUpperCase();
        badge(actionLabel, ML + W - 80, y + 7, ac.bg, ac.fg);

        y += rowH + 3;
      }
      y += 4;
    }

    // ================================================================
    // SECTION: Services table
    // ================================================================
    hr(y, BORDER_CLR); y += 10;
    doc.fillColor(BLACK).font('Helvetica-Bold').fontSize(7.5)
       .text('SERVICES PERFORMED', ML, y);
    y += 11;
    hr(y, ACCENT, 1.5); y += 4;

    // Table header
    const C_NAME = ML;
    const C_QTY  = ML + 316;
    const C_RATE = ML + 370;
    const C_AMT  = ML + 440;
    const ROW_H  = 18;

    doc.rect(ML, y, W, ROW_H).fill(BLACK);
    doc.fillColor(WHITE).font('Helvetica-Bold').fontSize(8);
    doc.text('Service / Item',    C_NAME + 6, y + 5, { width: 310, lineBreak: false });
    doc.text('Qty',               C_QTY,      y + 5, { width: 50,  align: 'center', lineBreak: false });
    doc.text('Rate',              C_RATE,     y + 5, { width: 66,  align: 'right',  lineBreak: false });
    doc.text('Amount',            C_AMT,      y + 5, { width: 77,  align: 'right',  lineBreak: false });
    y += ROW_H;

    let altRow = false;
    for (const svc of data.services) {
      if (altRow) doc.rect(ML, y, W, ROW_H).fill(GRAY_LIGHT);
      doc.fillColor(GRAY_DARK).font('Helvetica').fontSize(8.5);
      doc.text(svc.name,                    C_NAME + 6, y + 4, { width: 306, lineBreak: false });
      doc.text(String(svc.quantity || 1),   C_QTY,      y + 4, { width: 50,  align: 'center', lineBreak: false });
      doc.text(_fmt(svc.price),             C_RATE,     y + 4, { width: 66,  align: 'right',  lineBreak: false });
      doc.text(_fmt(svc.line_total),        C_AMT,      y + 4, { width: 77,  align: 'right',  lineBreak: false });
      y += ROW_H;
      altRow = !altRow;
    }

    // ================================================================
    // BILLING SUMMARY  (right-aligned, inside a box)
    // ================================================================
    y += 6;
    const BILL_X = ML + W - 230;
    const BILL_W = 230;

    doc.rect(BILL_X, y, BILL_W, 12).fill(BLACK);
    doc.fillColor(WHITE).font('Helvetica-Bold').fontSize(8)
       .text('BILLING SUMMARY', BILL_X + 8, y + 2, { width: BILL_W - 8 });
    y += 12;

    const serviceTotal  = Number(data.service_total || 0);
    const platformFee   = (data.applied_platform_fee != null)
                          ? Number(data.applied_platform_fee) : 79.00;
    const gstAmount     = (data.applied_gst_amount != null)
                          ? Number(data.applied_gst_amount)
                          : Number(data.tax_amount || ((serviceTotal + platformFee) * 0.18));
    const finalTotal    = Number(data.final_amount || data.total_amount
                          || (serviceTotal + platformFee + gstAmount));

    const _billRow = (label, val, isTotal = false, highlight = false) => {
      const rowH = isTotal ? 20 : 16;
      if (isTotal)    doc.rect(BILL_X, y, BILL_W, rowH).fill(ACCENT);
      else if (highlight) doc.rect(BILL_X, y, BILL_W, rowH).fill(GRAY_LIGHT);

      const fc = isTotal ? BLACK : GRAY_DARK;
      doc.fillColor(fc)
         .font(isTotal ? 'Helvetica-Bold' : 'Helvetica')
         .fontSize(isTotal ? 9.5 : 8.5)
         .text(label, BILL_X + 8, y + (rowH - (isTotal ? 10 : 9)) / 2, { width: 130, lineBreak: false });
      doc.fillColor(fc)
         .font(isTotal ? 'Helvetica-Bold' : 'Helvetica')
         .fontSize(isTotal ? 9.5 : 8.5)
         .text(val, BILL_X + 140, y + (rowH - (isTotal ? 10 : 9)) / 2,
               { width: BILL_W - 148, align: 'right', lineBreak: false });
      y += rowH;
    };

    _billRow('Service Total',      _fmt(serviceTotal),        false, false);
    if (platformFee > 0)
      _billRow('Platform Fee',     _fmt(platformFee),         false, true);
    if (gstAmount > 0)
      _billRow('GST (18%)',        _fmt(gstAmount),           false, false);
    if (Number(data.pickup_charge) > 0)
      _billRow('Pickup Charge',    _fmt(data.pickup_charge),  false, true);
    if (Number(data.emergency_charge) > 0)
      _billRow('Emergency Charge', _fmt(data.emergency_charge), false, false);
    if (Number(data.discount_amount) > 0)
      _billRow('Discount',         `-${_fmt(data.discount_amount)}`, false, true);

    _billRow('TOTAL AMOUNT',       _fmt(finalTotal),          true);

    y += 8;

    // ================================================================
    // NOTES  (if any)
    // ================================================================
    if (data.notes) {
      hr(y, BORDER_CLR); y += 8;
      doc.fillColor(BLACK).font('Helvetica-Bold').fontSize(7.5).text('NOTES', ML, y);
      y += 11;
      hr(y, ACCENT, 1.5); y += 5;
      doc.rect(ML, y, W, doc.heightOfString(data.notes, { width: W - 16 }) + 10).fill(GRAY_LIGHT);
      doc.rect(ML, y, 3, doc.heightOfString(data.notes, { width: W - 16 }) + 10).fill(ACCENT);
      doc.fillColor(GRAY_DARK).font('Helvetica').fontSize(8.5)
         .text(data.notes, ML + 8, y + 5, { width: W - 16 });
      y += doc.heightOfString(data.notes, { width: W - 16 }) + 14;
    }

    // ================================================================
    // FOOTER  (pinned near bottom, but drawn after content)
    // ================================================================
    const FOOTER_Y = PH - 52;
    doc.rect(0, FOOTER_Y, PW, 52).fill(BLACK);

    // Left: tagline
    doc.fillColor(WHITE).font('Helvetica-Bold').fontSize(9)
       .text('MOTNIC', ML, FOOTER_Y + 10);
    doc.fillColor(GRAY_MID).font('Helvetica').fontSize(7.5)
       .text('All Vehicle Needs, One App', ML, FOOTER_Y + 22);

    // Center: support
    doc.fillColor(GRAY_MID).font('Helvetica').fontSize(7.5)
       .text('support@motnic.in  |  www.motnic.com', 0, FOOTER_Y + 16,
             { align: 'center', width: PW });

    // Right: booking no + date
    doc.fillColor(ACCENT).font('Helvetica-Bold').fontSize(7.5)
       .text(`#${data.booking_no}`, 0, FOOTER_Y + 10, { align: 'right', width: PW - MR });
    doc.fillColor(GRAY_MID).font('Helvetica').fontSize(7)
       .text(_date(new Date()), 0, FOOTER_Y + 22, { align: 'right', width: PW - MR });

    // Thin amber accent line at very bottom
    doc.rect(0, PH - 4, PW, 4).fill(ACCENT);

    doc.end();
  });
};

// ─── Public API ───────────────────────────────────────────────

/**
 * Generate a PDF job card for the given booking.
 * Uploads to S3 (if configured) and returns the public URL.
 * Returns null if upload not configured.
 *
 * @param {string} bookingId
 * @returns {string|null} Public URL of the PDF
 */
const generateAndUpload = async (bookingId) => {
  const data = await _loadJobCardData(bookingId);
  const buffer = await _buildPdf(data);
  const filename = `${data.booking_no}-${Date.now()}.pdf`;
  const url = await _uploadToCloud(buffer, filename);
  return url;
};

/**
 * Generate PDF as Buffer only (for direct download responses).
 *
 * @param {string} bookingId
 * @returns {{ buffer: Buffer, filename: string }}
 */
const generateBuffer = async (bookingId) => {
  const data   = await _loadJobCardData(bookingId);
  const buffer = await _buildPdf(data);
  return { buffer, filename: `${data.booking_no}-jobcard.pdf` };
};

module.exports = { generateAndUpload, generateBuffer };