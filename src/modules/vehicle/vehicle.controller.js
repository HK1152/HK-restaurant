'use strict';

const vehicleService = require('./vehicle.service');

const respond = (res, data, message = 'Success', status = 200) =>
  res.status(status).json({ success: true, message, data, timestamp: new Date().toISOString() });

const fail = (res, err) =>
  res.status(err.statusCode || 500).json({
    success:   false,
    message:   err.message,
    timestamp: new Date().toISOString(),
  });

// ── Public – plate preview (no auth, no save) ──────────────────────────────
/**
 * GET /api/v1/vehicles/lookup?plate=GJ01XX1234&country=IN
 */
const previewPlate = async (req, res) => {
  try {
    const { plate, country, state } = req.query;
    const data = await vehicleService.previewByPlate(plate, country, state);
    return respond(res, data, 'Vehicle details fetched');
  } catch (err) { return fail(res, err); }
};

// ── Protected ──────────────────────────────────────────────────────────────

/**
 * POST /api/v1/vehicles
 * Body: { plate, country?, state?, isPrimary? }
 */
const add = async (req, res) => {
  try {
    const data = await vehicleService.addVehicleByPlate(req.user.id, req.body);
    return respond(res, data, 'Vehicle added successfully', 201);
  } catch (err) { return fail(res, err); }
};

/**
 * GET /api/v1/vehicles
 */
const list = async (req, res) => {
  try {
    const data = await vehicleService.getVehicles(req.user.id);
    return respond(res, data, 'Vehicles fetched');
  } catch (err) { return fail(res, err); }
};

/**
 * GET /api/v1/vehicles/:id
 */
const getById = async (req, res) => {
  try {
    const data = await vehicleService.getVehicle(req.user.id, req.params.id);
    return respond(res, data);
  } catch (err) { return fail(res, err); }
};

const setPrimary = async (req, res) => {
  try {
    let isPrimary = req.body.isPrimary !== undefined ? req.body.isPrimary : req.body.is_primary;
    if (isPrimary === undefined) {
      isPrimary = true;
    }
    const data = await vehicleService.setPrimaryVehicle(req.user.id, req.params.id, isPrimary);
    return respond(res, data, 'Primary vehicle updated');
  } catch (err) { return fail(res, err); }
};

/**
 * DELETE /api/v1/vehicles/:id
 */
const remove = async (req, res) => {
  try {
    await vehicleService.deleteVehicle(req.user.id, req.params.id);
    return respond(res, null, 'Vehicle removed');
  } catch (err) { return fail(res, err); }
};

module.exports = { previewPlate, add, list, getById, setPrimary, remove };