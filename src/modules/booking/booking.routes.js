// booking.routes.js users booking appointments with workshops. They can track booking status and driver location in real-time.
'use strict';

const router = require('express').Router();
const ctrl = require('./booking.controller');
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/role.middleware');
const { validate } = require('../../middleware/validate.middleware');
const { bookingLimiter } = require('../../middleware/rateLimit.middleware');
const v = require('./booking.validation');

router.use(authenticate, authorize('user', 'super_admin'));


router.post('/quote', validate(v.quoteBookingSchema), ctrl.quote);
router.post('/', bookingLimiter, validate(v.createBookingSchema), ctrl.create);
router.get('/', ctrl.list); 

router.get('/history', ctrl.history);            
router.get('/:id/driver-location', ctrl.getDriverLocation);
router.get('/:id/tracking', ctrl.getTracking);
router.get('/:id', ctrl.getOne);
router.put('/:id/cancel', validate(v.cancelBookingSchema), ctrl.cancel);

module.exports = router;  
    