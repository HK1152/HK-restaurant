'use strict';

const router = require('express').Router();
const Joi = require('joi');
const ctrl = require('./user.controller');
const locationCtrl = require('./user.location.controller');
const accessoryRoutes = require('./user.accessory.routes');
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/role.middleware');
const { uploadSingle } = require('../../middleware/upload.middleware');
const { validate } = require('../../middleware/validate.middleware');
const { accountDeleteLimiter } = require('../../middleware/rateLimit.middleware');

const locationSchema = Joi.object({
  label: Joi.string().optional(),
  address_line: Joi.string().optional(),
  city: Joi.string().optional(),
  state: Joi.string().optional(),
  pincode: Joi.string().optional(),
  phone: Joi.string().optional(),
  note: Joi.string().optional(),
  latitude: Joi.number().optional(),
  longitude: Joi.number().optional(),
  type: Joi.string().valid('auto', 'manual').default('manual'),
  is_default: Joi.boolean().optional(),
});

const deleteAccountSchema = Joi.object({
  confirmDelete: Joi.boolean().valid(true).required().messages({
    'boolean.base': 'confirmDelete must be true',
    'any.only': 'confirmDelete must be exactly true to proceed',
    'any.required': 'confirmDelete is required to delete your account',
  }),
});

// Mount accessory routes first so their public browse endpoints remain accessible
router.use('/accessories', accessoryRoutes);

router.use(authenticate, authorize('user', 'super_admin'));

router.get('/profile', ctrl.getProfile);
router.post('/profile', uploadSingle('profilePhoto', 'users/profiles')[0], uploadSingle('profilePhoto', 'users/profiles')[1], ctrl.updateProfile);
router.post('/account', accountDeleteLimiter, validate(deleteAccountSchema), ctrl.deleteAccount);

// Support preflight requests and PATCH method for flexibility
router.options('/locations', (req, res) => res.sendStatus(204));
router.options('/locations/:id', (req, res) => res.sendStatus(204));  

router.get('/locations', locationCtrl.listLocations);
router.post('/locations', validate(locationSchema), locationCtrl.createLocation);
router.put('/locations/:id', validate(locationSchema), locationCtrl.updateLocation);
router.patch('/locations/:id', validate(locationSchema), locationCtrl.updateLocation);
router.delete('/locations/:id', locationCtrl.deleteLocation);

// accessory routes are mounted above (public browse, auth for cart/orders handled inside accessoryRoutes)

module.exports = router;
