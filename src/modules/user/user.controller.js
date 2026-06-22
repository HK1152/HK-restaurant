'use strict';

const userService = require('./user.service');
const ApiResponse = require('../../shared/utils/response.util');

const getProfile = async (req, res, next) => {
  try {
    const data = await userService.getProfile(req.user.id);
    return ApiResponse.success(res, data);
  } catch (err) { next(err); }
};

const updateProfile = async (req, res, next) => {
  try {
    const profilePhoto = req.file?.location || req.file?.path || undefined;
    const data = await userService.updateProfile(req.user.id, { ...req.body, profilePhoto });
    return ApiResponse.success(res, data, 'Profile updated');
  } catch (err) { next(err); }
};

const updateLocation = async (req, res, next) => {
  try {
    const { latitude, longitude } = req.body;
    const data = await userService.updateLocation(req.user.id, { latitude, longitude });
    return ApiResponse.success(res, data, 'Location updated');   
  } catch (err) { next(err); }
};

const deleteAccount = async (req, res, next) => {   
  try {
    // confirmDelete validation happens in middleware, but we enforce it here too for safety
    if (req.body.confirmDelete !== true) {
      return ApiResponse.error(res, 'You must confirm account deletion', 400);
    }
    const data = await userService.deleteAccount(req.user.id);
    return ApiResponse.success(res, data, 'Account deleted. You can recover it within 2 days.');
  } catch (err) { next(err); }
};

module.exports = { getProfile, updateProfile, updateLocation, deleteAccount };          
      