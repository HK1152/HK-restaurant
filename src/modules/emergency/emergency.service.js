'use strict';

const emergencyRepo = require('./emergency.repository');

const SEARCH_RADII_KM = [5, 10, 25, 50];

const searchEmergencyWorkshops = async ({ lat, lng }) => {
  for (const radiusKm of SEARCH_RADII_KM) {
    const workshops = await emergencyRepo.findWithinRadius({
      lat,
      lng,
      radiusMeters: radiusKm * 1000,
    });

    if (workshops.length > 0) {
      return {
        workshops,
        count: workshops.length,
        source: `within-${radiusKm}km`,
        matchedRadiusKm: radiusKm,
        message: `Found ${workshops.length} emergency workshops within ${radiusKm} km`,
      };
    }
  }

  const workshops = await emergencyRepo.findAllSortedByDistance({ lat, lng });

  return {
    workshops,
    count: workshops.length,
    source: 'fallback-all',
    matchedRadiusKm: null,
    message: workshops.length
      ? `No emergency workshops within 50 km. Returning all ${workshops.length} emergency workshops sorted by distance`
      : 'No emergency workshops found',
  };
};

module.exports = {
  searchEmergencyWorkshops,
};
