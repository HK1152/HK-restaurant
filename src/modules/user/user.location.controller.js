'use strict';

const locationService = require('./user.location.service');
const ApiResponse = require('../../shared/utils/response.util');

const listLocations = async (req, res, next) => {
  try {
    const locations = await locationService.listLocations(req.user.id);
    return ApiResponse.success(res, locations);
  } catch (err) { next(err); }
};

const createLocation = async (req, res, next) => {
  try {
    const location = await locationService.createLocation(req.user.id, req.body);
    return ApiResponse.created(res, location);
  } catch (err) { next(err); }
};

const updateLocation = async (req, res, next) => {
  try {
    const location = await locationService.updateLocation(req.user.id, req.params.id, req.body);
    return ApiResponse.success(res, location);
  } catch (err) { next(err); }
};

const deleteLocation = async (req, res, next) => {
  try {
    await locationService.deleteLocation(req.user.id, req.params.id);
    return ApiResponse.success(res, null, 'Location deleted');
  } catch (err) { next(err); }
};

module.exports = { listLocations, createLocation, updateLocation, deleteLocation };
