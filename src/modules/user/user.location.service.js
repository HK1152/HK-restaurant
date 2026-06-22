'use strict';

const locationRepo = require('./user.location.repository');
const AppError = require('../../shared/errors/AppError');

const listLocations = async (userId) => {
  return await locationRepo.listLocations(userId);
};

const createLocation = async (userId, data) => {
  // Auto location requires coordinates (provided by client geolocation)
  if (data.type === 'auto' && (data.latitude == null || data.longitude == null)) {
    throw new AppError('Latitude and longitude are required for auto location', 400);
  }

  // Manual location should have at least an address or coordinates
  if (data.type === 'manual' && (!data.latitude || !data.longitude) && !data.address_line) {
    throw new AppError('Address line or coordinates are required for manual location', 400);
  }

  // If marking as default, make sure only one default exists per user
  if (data.is_default) {
    await locationRepo.clearDefaultLocation(userId);
  }

  return await locationRepo.createLocation(userId, data);
};

const updateLocation = async (userId, locationId, data) => {
  const existing = await locationRepo.getLocationById(userId, locationId);
  if (!existing) throw new AppError('Location not found', 404);

  if (data.type === 'auto' && (data.latitude == null || data.longitude == null)) {
    throw new AppError('Latitude and longitude are required for auto location', 400);
  }

  if (data.type === 'manual' && (!data.latitude || !data.longitude) && !data.address_line) {
    throw new AppError('Address line or coordinates are required for manual location', 400);
  }

  if (data.is_default) {
    await locationRepo.clearDefaultLocation(userId);
  }

  return await locationRepo.updateLocation(userId, locationId, data);
};

const deleteLocation = async (userId, locationId) => {
  const existing = await locationRepo.getLocationById(userId, locationId);
  if (!existing) throw new AppError('Location not found', 404);
  await locationRepo.deleteLocation(userId, locationId);
};

module.exports = { listLocations, createLocation, updateLocation, deleteLocation };
