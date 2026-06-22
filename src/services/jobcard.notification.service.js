'use strict';

const axios = require('axios');
const { query } = require('../config/database');
const logger = require('../config/logger');

const EVENT_META = {
  accepted: {
    title: 'Booking Accepted',
    lead: 'Your service request has been accepted by the workshop.',
  },
  created: {
    title: 'Job Card Created',
    lead: 'Your job card has been created and is ready for service.',
  },
  started: {
    title: 'Job Started',
    lead: 'Work has started on your vehicle.',
  },
  completed: {
    title: 'Job Completed',
    lead: 'Your job card has been completed successfully.',
  },
};

const normalizeMobile = (mobile) => {
  const digits = String(mobile || '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 10) return `91${digits}`;
  if (digits.startsWith('91') && digits.length >= 12) return digits;
  if (digits.length > 12) return digits.slice(-12);
  return digits;
};

const formatMoney = (value) => {
  const amount = Number(value) || 0;
  return `₹${amount.toFixed(2).replace(/\.00$/, '')}`;
};

const formatDateTime = (value) => {
  if (!value) return 'N/A';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'N/A';
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const getJobCardContext = async (bookingId) => {
  const bookingResult = await query(
    `SELECT
       b.id, b.booking_no, b.status, b.notes,
       b.total_amount, b.service_total, b.pickup_charge, b.emergency_charge,
       b.discount_amount, b.tax_amount,
       b.created_at, b.updated_at, b.scheduled_at, b.delivery_at,
       b.customer_type,
       u.id AS customer_id,
       u.name AS customer_name,
       u.mobile AS customer_mobile,
       u.email AS customer_email,
       v.id AS vehicle_id,
       v.registration_no AS vehicle_number,
       v.brand AS vehicle_brand,
       v.model AS vehicle_model,
       v.vehicle_type,
       v.fuel_type,
       w.id AS workshop_id,
       w.name AS workshop_name,
       w.address AS workshop_address,
       w.city AS workshop_city,
       w.state AS workshop_state
     FROM bookings b
     LEFT JOIN users u ON u.id = b.user_id
     LEFT JOIN vehicles v ON v.id = b.vehicle_id
     LEFT JOIN workshops w ON w.id = b.workshop_id
     WHERE b.id = $1 AND b.deleted_at IS NULL
     LIMIT 1`,
    [bookingId]
  );

  const booking = bookingResult.rows[0];
  if (!booking) {
    throw new Error('Job card not found');
  }

  const [servicesResult, complaintsResult, staffResult] = await Promise.all([
    query(
      `SELECT
         bs.id,
         bs.service_id,
         bs.workshop_service_id,
         COALESCE(bs.item_name, bs.service_name, s.name) AS service_name,
         COALESCE(ws.duration_mins, 0) AS duration_mins,
         bs.price,
         COALESCE(bs.quantity, 1) AS quantity,
         (bs.price * COALESCE(bs.quantity, 1)) AS line_total
       FROM booking_services bs
       LEFT JOIN services s ON s.id = bs.service_id
       LEFT JOIN workshop_services ws ON ws.id = bs.workshop_service_id
       WHERE bs.booking_id = $1
       ORDER BY service_name ASC`,
      [bookingId]
    ),
    query(
      `SELECT id, complaint, workshop_finding, action, created_at
       FROM booking_complaints
       WHERE booking_id = $1
       ORDER BY created_at ASC`,
      [bookingId]
    ),
    query(
      `SELECT bsa.id, bsa.assigned_at, bsa.assigned_by,
              s.id AS staff_id, s.name, s.mobile, s.role
       FROM booking_staff_assignments bsa
       JOIN staff s ON s.id = bsa.staff_id
       WHERE bsa.booking_id = $1
       ORDER BY bsa.assigned_at DESC`,
      [bookingId]
    ),
  ]);

  const services = servicesResult.rows.map((row) => ({
    id: row.id,
    serviceId: row.service_id,
    workshopServiceId: row.workshop_service_id,
    name: row.service_name,
    price: Number(row.price) || 0,
    quantity: Number(row.quantity) || 1,
    durationMins: Number(row.duration_mins) || 0,
    lineTotal: Number(row.line_total) || 0,
  }));

  const complaints = complaintsResult.rows.map((row) => ({
    id: row.id,
    complaint: row.complaint,
    workshopFinding: row.workshop_finding || '',
    action: row.action || 'addressed_now',
    createdAt: row.created_at,
  }));

  const staffAssignments = staffResult.rows.map((row) => ({
    assignmentId: row.id,
    assignedAt: row.assigned_at,
    assignedBy: row.assigned_by,
    staff: {
      id: row.staff_id,
      name: row.name,
      mobile: row.mobile,
      role: row.role,
    },
  }));

  return { booking, services, complaints, staffAssignments };
};

const buildPrintData = (context, event) => {
  const { booking, services, complaints, staffAssignments } = context;
  return {
    event,
    title: EVENT_META[event]?.title || 'Job Card Update',
    bookingNo: booking.booking_no,
    status: booking.status,
    customer: {
      id: booking.customer_id,
      name: booking.customer_name || 'Customer',
      mobile: booking.customer_mobile || null,
      email: booking.customer_email || null,
    },
    vehicle: {
      id: booking.vehicle_id,
      number: booking.vehicle_number || null,
      brand: booking.vehicle_brand || null,
      model: booking.vehicle_model || null,
      type: booking.vehicle_type || null,
      fuelType: booking.fuel_type || null,
    },
    workshop: {
      id: booking.workshop_id,
      name: booking.workshop_name || null,
      address: booking.workshop_address || null,
      city: booking.workshop_city || null,
      state: booking.workshop_state || null,
    },
    schedule: {
      scheduledAt: booking.scheduled_at || null,
      deliveryAt: booking.delivery_at || null,
    },
    services,
    complaints,
    staffAssignments,
    totals: {
      serviceTotal: Number(booking.service_total) || 0,
      pickupCharge: Number(booking.pickup_charge) || 0,
      emergencyCharge: Number(booking.emergency_charge) || 0,
      discountAmount: Number(booking.discount_amount) || 0,
      taxAmount: Number(booking.tax_amount) || 0,
      totalAmount: Number(booking.total_amount) || 0,
    },
    notes: booking.notes || '',
    generatedAt: new Date().toISOString(),
  };
};

const buildWhatsAppMessage = (context, event) => {
  const { booking, services } = context;
  const meta = EVENT_META[event] || EVENT_META.created;
  const customerName = booking.customer_name || 'Customer';
  const serviceLines = services.length
    ? services.map((service) => `- ${service.name} x${service.quantity} = ${formatMoney(service.lineTotal)}`).join('\n')
    : '- No services added yet';

  const messageLines = [
    `Hi ${customerName},`,
    meta.lead,
    `Booking No: ${booking.booking_no}`,
    `Workshop: ${booking.workshop_name || 'Workshop'}`,
    `Vehicle: ${booking.vehicle_number || '-'}${booking.vehicle_brand ? ` | ${booking.vehicle_brand}` : ''}${booking.vehicle_model ? ` | ${booking.vehicle_model}` : ''}`,
    `Status: ${booking.status}`,
    booking.scheduled_at ? `Scheduled At: ${formatDateTime(booking.scheduled_at)}` : null,
    event === 'completed' && booking.delivery_at ? `Delivery At: ${formatDateTime(booking.delivery_at)}` : null,
    'Services:',
    serviceLines,
    `Total: ${formatMoney(booking.total_amount)}`,
    booking.notes ? `Notes: ${booking.notes}` : null,
    event === 'completed' ? 'Thank you for choosing us.' : null,
  ].filter(Boolean);

  return messageLines.join('\n');
};

const sendWhatsAppText = async (mobile, text) => {
  const to = normalizeMobile(mobile);
  if (!to) {
    return { success: false, skipped: true, reason: 'Invalid mobile number' };
  }

  if (process.env.NODE_ENV === 'development') {
    logger.info(`[DEV WHATSAPP] To: ${to}\n${text}`);
    return { success: true, provider: 'dev_mock', to };
  }

  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;

  if (!accessToken || !phoneNumberId) {
    logger.error('WhatsApp is enabled but missing WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID');
    return { success: false, skipped: true, reason: 'WhatsApp provider not configured' };
  }

  const response = await axios.post(
    `https://graph.facebook.com/v20.0/${phoneNumberId}/messages`,
    {
      messaging_product: 'whatsapp',
      to,
      type: 'text',
      text: {
        preview_url: false,
        body: text,
      },
    },
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      timeout: 10000,
    }
  );

  return { success: true, provider: 'meta_cloud', to, data: response.data };
};

const notifyJobCardEvent = async ({ bookingId, event }) => {
  try {
    const context = await getJobCardContext(bookingId);
    const message = buildWhatsAppMessage(context, event);
    const delivery = await sendWhatsAppText(context.booking.customer_mobile, message);
    const printData = buildPrintData(context, event);

    if (delivery.success) { 
      logger.info(`✅ WhatsApp job-card notification sent for ${context.booking.booking_no} (${event})`);
    }

    return {
      success: delivery.success,
      skipped: delivery.skipped || false,
      provider: delivery.provider || null,
      message,
      printData,
    };
  } catch (err) {
    logger.error(`❌ WhatsApp job-card notification failed for ${bookingId}:`, err.response?.data || err.message);
    return {
      success: false,
      error: err.message,
    };
  }
};

module.exports = {
  notifyJobCardEvent,
  buildWhatsAppMessage,
  buildPrintData,
};