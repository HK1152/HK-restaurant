'use strict';

const ApiResponse = require('../../shared/utils/response.util');
const emergencyService = require('./emergency.service');

const search = async (req, res, next) => {
  try {
    const result = await emergencyService.searchEmergencyWorkshops(req.query);

    return ApiResponse.success(res, result, result.message);
  } catch (err) {
    next(err);
  }
};

module.exports = {
  search,
};
