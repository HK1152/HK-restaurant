'use strict';

const router = require('express').Router();
const ctrl   = require('./vehicle.controller');
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize }    = require('../../middleware/role.middleware');
const { validate }     = require('../../middleware/validate.middleware');
const v = require('./vehicle.validation');

// ── Public ─────────────────────────────────────────────────────────────────
// Preview vehicle info by plate – no auth required, nothing saved to DB.
// GET /api/v1/vehicles/lookup?plate=GJ01XX1234&country=IN
router.get('/lookup', validate(v.previewPlateSchema, 'query'), ctrl.previewPlate);

// ── Protected ───────────────────────────────────────────────────────────────
router.use(authenticate, authorize('user', 'super_admin'));

// GET    /api/v1/vehicles            – list user's vehicles
router.get('/', ctrl.list);

// GET    /api/v1/vehicles/:id        – get one vehicle
router.get('/:id', ctrl.getById);

// POST   /api/v1/vehicles            – add vehicle by plate (calls CarsXE + saves)
router.post('/', validate(v.addVehicleByPlateSchema), ctrl.add);

// PUT    /api/v1/vehicles/:id/primary – mark as primary
router.put('/:id/primary', validate(v.setPrimarySchema), ctrl.setPrimary);

// PATCH  /api/v1/vehicles/:id/primary – mark as primary (legacy fallback)
router.patch('/:id/primary', validate(v.setPrimarySchema), ctrl.setPrimary);

// PUT    /api/v1/vehicles/:id – update primary vehicle setting
router.put('/:id', validate(v.setPrimarySchema), ctrl.setPrimary);

// DELETE /api/v1/vehicles/:id        – soft-delete
router.delete('/:id', ctrl.remove);

module.exports = router;