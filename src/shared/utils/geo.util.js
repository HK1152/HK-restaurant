'use strict';

const toRadians = (deg) => (deg * Math.PI) / 180;
const toDegrees = (rad) => (rad * 180) / Math.PI;

const haversineDistanceMeters = (fromLat, fromLng, toLat, toLng) => {
  const R = 6371000;
  const dLat = toRadians(toLat - fromLat);
  const dLng = toRadians(toLng - fromLng);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(fromLat)) * Math.cos(toRadians(toLat)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

const calculateBearing = (fromLat, fromLng, toLat, toLng) => {
  const lat1 = toRadians(fromLat);
  const lat2 = toRadians(toLat);
  const dLon = toRadians(toLng - fromLng);

  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);

  const angle = toDegrees(Math.atan2(y, x));
  return (angle + 360) % 360;
};

const buildBounds = (points = []) => {
  if (!points.length) {
    return {
      northEast: null,
      southWest: null,
    };
  }        

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;

  for (const p of points) {
    if (typeof p.lat !== 'number' || typeof p.lng !== 'number') continue;    
    minLat = Math.min(minLat, p.lat);
    maxLat = Math.max(maxLat, p.lat);
    minLng = Math.min(minLng, p.lng);
    maxLng = Math.max(maxLng, p.lng);
  }

  if (!Number.isFinite(minLat)) {
    return {
      northEast: null,
      southWest: null,
    };
  }

  return {
    northEast: { lat: maxLat, lng: maxLng },
    southWest: { lat: minLat, lng: minLng },
  };
};

const interpolateLine = ({ fromLat, fromLng, toLat, toLng, steps = 12 }) => {
  const line = [];
  const safeSteps = Math.max(2, steps);

  for (let i = 0; i <= safeSteps; i += 1) {
    const t = i / safeSteps;
    line.push({
      lat: fromLat + (toLat - fromLat) * t,
      lng: fromLng + (toLng - fromLng) * t,
    });
  }

  return line;
};

const estimateDurationSeconds = (distanceMeters, speedKmh = 35) => {
  if (!distanceMeters || distanceMeters <= 0) return 0;
  const speedMps = (speedKmh * 1000) / 3600;
  return Math.round(distanceMeters / speedMps);
};

module.exports = {
  haversineDistanceMeters,
  calculateBearing,
  buildBounds,
  interpolateLine,
  estimateDurationSeconds,
};
