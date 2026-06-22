'use strict';

const router = require('express').Router();
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/role.middleware');
const { validate } = require('../../middleware/validate.middleware');
const { query } = require('../../config/database');
const AppError = require('../../shared/errors/AppError');
const ApiResponse = require('../../shared/utils/response.util');
const Joi = require('joi');

const reviewSchema = Joi.object({
  bookingId: Joi.string().uuid().required(),
  rating: Joi.number().integer().min(1).max(5).optional(),
  reviewText: Joi.string().max(1000),
});

const appReviewSchema = Joi.object({
rating: Joi.number().min(1).max(5).optional(),
  reviewText: Joi.string().allow('', null),
  appVersion: Joi.string().allow('', null)
});
router.use(authenticate, authorize('user', 'super_admin'));

// POST /api/v1/reviews
router.post('/', validate(reviewSchema), async (req, res, next) => {
  try {
    const { bookingId, rating, reviewText } = req.body;

    // Validate booking belongs to user & is delivered
    const bResult = await query(
      `SELECT * FROM bookings WHERE id = $1 AND user_id = $2 AND status = 'delivered'`,
      [bookingId, req.user.id]
    );
    if (!bResult.rows[0]) throw new AppError('Booking not eligible for review', 400);

    const booking = bResult.rows[0];

    const r = await query(
      `INSERT INTO ratings_reviews (booking_id, user_id, workshop_id, rating, review_text)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (booking_id) DO UPDATE SET rating = $4, review_text = $5
       RETURNING *`,
      [bookingId, req.user.id, booking.workshop_id, rating, reviewText]
    );

    // Update workshop rating_avg
    await query(
      `UPDATE workshops SET
         rating_avg = (SELECT AVG(rating) FROM ratings_reviews WHERE workshop_id = $1 AND is_visible = true),
         total_reviews = (SELECT COUNT(*) FROM ratings_reviews WHERE workshop_id = $1 AND is_visible = true)
       WHERE id = $1`,
      [booking.workshop_id]
    );

    return ApiResponse.created(res, r.rows[0], 'Review submitted');
  } catch (err) { next(err); }
});

// GET /api/v1/reviews/workshop/:id
router.get('/workshop/:id', async (req, res, next) => {
  try {
    const r = await query(
      `SELECT rr.*, u.name as user_name FROM ratings_reviews rr
       JOIN users u ON u.id = rr.user_id
       WHERE rr.workshop_id = $1 AND rr.is_visible = true
       ORDER BY rr.created_at DESC LIMIT 20`,
      [req.params.id]
    );
    return ApiResponse.success(res, r.rows);
  } catch (err) { next(err); }
});

// POST /api/v1/reviews/app
router.post('/app', validate(appReviewSchema), async (req, res, next) => {
  try {
    const { rating, reviewText, appVersion } = req.body;

    const result = await query(
      `INSERT INTO app_reviews (user_id, rating, review_text, app_version)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id) DO UPDATE SET
         rating = EXCLUDED.rating,
         review_text = EXCLUDED.review_text,                  
         app_version = EXCLUDED.app_version,
         updated_at = NOW()
       RETURNING *`,
      [req.user.id, rating, reviewText || null, appVersion || null]
    );

    return ApiResponse.created(res, result.rows[0], 'App review submitted');
  } catch (err) { next(err); }
});

// GET /api/v1/reviews/app/me
router.get('/app/me', async (req, res, next) => {
  try {
    const result = await query(
      `SELECT ar.*, u.name as user_name
       FROM app_reviews ar
       JOIN users u ON u.id = ar.user_id
       WHERE ar.user_id = $1`,
      [req.user.id]
    );

    return ApiResponse.success(res, result.rows[0] || null);
  } catch (err) { next(err); }
});

// GET /api/v1/reviews/app
router.get('/app', async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

    const result = await query(
      `SELECT ar.*, u.name as user_name
       FROM app_reviews ar
       JOIN users u ON u.id = ar.user_id
       WHERE ar.is_visible = true
       ORDER BY ar.created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );

    return ApiResponse.success(res, result.rows);
  } catch (err) { next(err); }
});

module.exports = router;
   