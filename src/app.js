'use strict';

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const hpp = require('hpp');
const morgan = require('morgan');
const swaggerUi = require('swagger-ui-express');
const compression = require('compression');

const logger = require('./config/logger');
const { globalLimiter } = require('./middleware/rateLimit.middleware');
const errorHandler = require('./shared/errors/errorHandler');
const AppError = require('./shared/errors/AppError');
const { buildOpenApiSpec } = require('./config/swagger');

// Route imports                                 
const authRoutes = require('./modules/auth/auth.routes');
const userRoutes = require('./modules/user/user.routes');
const vehicleRoutes = require('./modules/vehicle/vehicle.routes');
const emergencyRoutes = require('./modules/emergency/emergency.routes');
const workshopRoutes = require('./modules/workshop/workshop.routes');
const bookingRoutes = require('./modules/booking/booking.routes');
const paymentRoutes = require('./modules/payment/payment.routes');
const reviewRoutes = require('./modules/review/review.routes');
const vendorRoutes = require('./modules/vendor/vendor.routes');
const adminRoutes = require('./modules/admin/admin.routes');
const invoiceRoutes = require('./modules/invoice/invoice.routes');
const routeRoutes = require('./modules/route/route.routes');
const servicesRoutes = require('./modules/services/services.routes');

const app = express();

// ─── TRUST PROXY (for NGINX / AWS ALB) ───────────────────
app.set('trust proxy', 1);

// ─── SECURITY MIDDLEWARE ──────────────────────────────────
app.use(compression());
app.use(helmet());
app.use(cors({
  origin: (origin, callback) => {
    // Allow all origins in development
    if (process.env.NODE_ENV !== 'production') {
      return callback(null, true);
    }

    // Production logic                                            
    const allowed = (process.env.ALLOWED_ORIGINS || '').split(',');
    if (!origin || allowed.includes(origin)) return callback(null, true);
    callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

// ─── BODY PARSING ─────────────────────────────────────────
// Razorpay webhook needs raw body
app.use('/api/v1/payments/webhook', express.raw({ type: 'application/json' }));
app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: true, limit: '10kb' }));

// ─── MISC SECURITY ────────────────────────────────────────
app.use(hpp()); // HTTP Parameter Pollution

// ─── LOGGING ──────────────────────────────────────────────
app.use(morgan('combined', {
  stream: { write: (message) => logger.http(message.trim()) },
  skip: (req) => req.url === '/health',
}));

// ─── GLOBAL RATE LIMIT ───────────────────────────────────
app.use(globalLimiter);

// ─── HEALTH CHECK ─────────────────────────────────────────
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'motnic-api',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  });
});

// ─── API ROUTES ───────────────────────────────────────────
const API = `/api/${process.env.API_VERSION || 'v1'}`;

app.use(`${API}/auth`, authRoutes);
app.use(`${API}/user`, userRoutes);
app.use(`${API}/vehicles`, vehicleRoutes);
app.use(`${API}/emergency`, emergencyRoutes);
app.use(`${API}/workshops`, workshopRoutes);
app.use(`${API}/bookings`, bookingRoutes);
app.use(`${API}/payments`, paymentRoutes);
app.use(`${API}/reviews`, reviewRoutes);
app.use(`${API}/vendor`, vendorRoutes);
app.use(`${API}/admin`, adminRoutes); 
app.use(`${API}/invoices`, invoiceRoutes);
app.use(`${API}/route`, routeRoutes);
app.use(`${API}/services`, servicesRoutes);

const swaggerSpec = buildOpenApiSpec(app);
app.get('/api-docs.json', (req, res) => {
  res.json(swaggerSpec);
});
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec, {
  explorer: true,
  swaggerOptions: {
    persistAuthorization: true,
  },
  customSiteTitle: 'Motnic API Docs',
}));

// ─── 404 HANDLER ───────────────────────────────────────── 
app.all('*', (req, res, next) => {
  next(new AppError(`Route ${req.originalUrl} not found`, 404));
});

// ─── GLOBAL ERROR HANDLER ────────────────────────────────
app.use(errorHandler);

module.exports = app;
