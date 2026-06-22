'use strict';

const vehicleRepo  = require('./vehicle.repository');
const carsxe       = require('./carsxe.service');
const AppError     = require('../../shared/errors/AppError');

// ── Plate Lookup (no save) ─────────────────────────────────────────────────
/**
 * Preview vehicle details from CarsXE without saving.
 */
const previewByPlate = async (plate, country, state) => {
  return carsxe.lookupPlate(plate, country, state);
};

// ── Add vehicle by plate ───────────────────────────────────────────────────
const addVehicleByPlate = async (userId, { plate, country, state, isPrimary }) => {
  // 1. Check duplicate
  const existing = await vehicleRepo.findByPlateAndUser(plate, userId);
  if (existing) {
    throw new AppError('This vehicle is already added to your account', 409);
  }

  // 2. Fetch from CarsXE
  const apiData = await carsxe.lookupPlate(plate, country, state);

  // 3. Persist
  try {
    return await vehicleRepo.create({
      userId,
      registrationNo: plate.trim().toUpperCase(),
      country:        (country || 'IN').toUpperCase(),
      isPrimary,
      vehicleType:    apiData.vehicleType,
      brand:          apiData.brand,
      model:          apiData.model,
      year:           apiData.year        ? String(apiData.year) : null,
      fuelType:       apiData.fuelType,
      color:          apiData.color,
      vin:            apiData.vin,
      engineSize:     apiData.engineSize  ? String(apiData.engineSize) : null,
      bodyStyle:      apiData.bodyStyle,
      transmission:   apiData.transmission,
      driveType:      apiData.driveType,
      trim:           apiData.trim,
      description:    apiData.description,
      rawApiData:     apiData.rawApiData,
    });
  } catch (err) {
    if (err.code === '23505') {
      throw new AppError('Vehicle with this registration already exists', 409);
    }
    throw err;
  }
};

// ── List / Get ─────────────────────────────────────────────────────────────
const getVehicles = (userId) => vehicleRepo.findAllByUser(userId);

const getVehicle = async (userId, vehicleId) => {
  const vehicle = await vehicleRepo.findByIdAndUser(vehicleId, userId);
  if (!vehicle) throw new AppError('Vehicle not found', 404);
  return vehicle;
};

// ── Set Primary ────────────────────────────────────────────────────────────
const setPrimaryVehicle = async (userId, vehicleId, isPrimary) => {
  // Ensure vehicle belongs to user
  const existing = await vehicleRepo.findByIdAndUser(vehicleId, userId);
  if (!existing) throw new AppError('Vehicle not found', 404);

  const result = await vehicleRepo.setPrimary(vehicleId, userId, isPrimary);
  if (!result) throw new AppError('Could not update primary vehicle', 500);
  return result;
};

// ── Delete ─────────────────────────────────────────────────────────────────
const deleteVehicle = async (userId, vehicleId) => {
  const result = await vehicleRepo.softDelete(vehicleId, userId);
  if (!result) throw new AppError('Vehicle not found', 404);
};

module.exports = {
  previewByPlate,
  addVehicleByPlate,
  getVehicles,
  getVehicle,
  setPrimaryVehicle,
  deleteVehicle,
};