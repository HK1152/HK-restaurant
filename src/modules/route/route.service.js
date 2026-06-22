'use strict';

const axios = require('axios');
const {
  haversineDistanceMeters,
  buildBounds,
  interpolateLine,
  estimateDurationSeconds,
} = require('../../shared/utils/geo.util');

const OLA_ROUTE_URL = process.env.OLA_MAPS_ROUTE_URL || 'https://api.olamaps.io/routing/v1/directions';
const OLA_MAPS_API_KEY = process.env.OLA_MAPS_API_KEY;

const toNum = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const toPoint = (lat, lng) => {
  const nLat = toNum(lat);
  const nLng = toNum(lng);
  if (nLat === null || nLng === null) return null;
  return { lat: nLat, lng: nLng };
};

const decodeEncodedPolyline = (encoded) => {
  if (typeof encoded !== 'string' || !encoded.trim()) return [];

  const points = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let b;

    do {
      if (index >= encoded.length) return [];
      b = encoded.charCodeAt(index) - 63;
      index += 1;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);

    const dLat = (result & 1) ? ~(result >> 1) : (result >> 1);
    lat += dLat;

    result = 0;
    shift = 0;
    do {
      if (index >= encoded.length) return [];
      b = encoded.charCodeAt(index) - 63;
      index += 1;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);

    const dLng = (result & 1) ? ~(result >> 1) : (result >> 1);
    lng += dLng;

    points.push({
      lat: lat / 1e5,
      lng: lng / 1e5,
    });
  }

  return points;
};

const getNested = (obj, path) => {
  if (!obj || typeof obj !== 'object') return undefined;
  return path.split('.').reduce((acc, key) => {
    if (acc === null || acc === undefined) return undefined;
    if (/^\d+$/.test(key)) return Array.isArray(acc) ? acc[Number(key)] : undefined;
    return acc[key];
  }, obj);
};

const pickLongestPolyline = (candidates = []) => {
  let best = [];

  for (const candidate of candidates) {
    if (!candidate) continue;

    let points = [];

    if (Array.isArray(candidate)) {
      points = normalizePolyline(candidate);
    } else if (typeof candidate === 'string') {
      points = decodeEncodedPolyline(candidate);
    } else if (typeof candidate === 'object') {
      points =
        normalizePolyline(candidate.coordinates) ||
        normalizePolyline(candidate.points) ||
        normalizePolyline(candidate.path) ||
        [];

      if (!points.length && typeof candidate.encodedPolyline === 'string') {
        points = decodeEncodedPolyline(candidate.encodedPolyline);
      }

      if (!points.length && typeof candidate.polyline === 'string') {
        points = decodeEncodedPolyline(candidate.polyline);
      }
    }

    if (points.length > best.length) {
      best = points;
    }
  }

  return best;
};

const normalizePolyline = (raw) => {
  if (!Array.isArray(raw)) return [];

  const normalized = [];
  for (const p of raw) {
    if (Array.isArray(p) && p.length >= 2) {
      const lng = toNum(p[0]);
      const lat = toNum(p[1]);
      if (lat !== null && lng !== null) normalized.push({ lat, lng });
      continue;
    }

    if (!p || typeof p !== 'object') continue;
    const lat = toNum(p.lat ?? p.latitude ?? p.y ?? p[1]);
    const lng = toNum(p.lng ?? p.lon ?? p.longitude ?? p.x ?? p[0]);
    if (lat !== null && lng !== null) normalized.push({ lat, lng });
  }

  return normalized;
};

const buildRouteData = ({ polyline, distance, duration, source = 'unknown' }) => {
  const safeDistance = Math.max(0, Math.round(distance || 0));
  const safeDuration = Math.max(0, Math.round(duration || 0));
  const coordinates = (Array.isArray(polyline) ? polyline : [])
    .filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng))
    .map((p) => [p.lng, p.lat]);

  return {
    polyline,
    geometry: {
      type: 'LineString',
      coordinates,
    },
    overview_polyline: {
      coordinates,
    },
    path: coordinates,
    source,
    distance: safeDistance,
    duration: safeDuration,
    distanceKm: Number((safeDistance / 1000).toFixed(2)),
    durationMins: Math.max(1, Math.round(safeDuration / 60)),
    bounds: buildBounds(polyline),
  };
};

const fallbackRoute = ({ fromLat, fromLng, toLat, toLng, waypoints = [] }) => {
  const waypointPoints = Array.isArray(waypoints)
    ? waypoints
      .map((w) => toPoint(w.lat, w.lng))
      .filter(Boolean)
    : [];

  const points = [{ lat: fromLat, lng: fromLng }, ...waypointPoints, { lat: toLat, lng: toLng }];

  let distance = 0;
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    distance += haversineDistanceMeters(prev.lat, prev.lng, curr.lat, curr.lng);
  }

  const line = [];
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    const segmentDistance = haversineDistanceMeters(prev.lat, prev.lng, curr.lat, curr.lng);
    const dynamicSteps = Math.max(12, Math.min(120, Math.ceil(segmentDistance / 50)));
    const segment = interpolateLine({
      fromLat: prev.lat,
      fromLng: prev.lng,
      toLat: curr.lat,
      toLng: curr.lng,
      steps: dynamicSteps,
    });

    if (!line.length) {
      line.push(...segment);
    } else {
      line.push(...segment.slice(1));
    }
  }

  return buildRouteData({
    polyline: line,
    distance,
    duration: estimateDurationSeconds(distance, 32),
    source: 'fallback',
  });
};

const parseOlaRouteResponse = (payload) => {
  const data = payload?.data || payload;
  const firstRoute = data?.routes?.[0] || data?.route || data;

  const geometryCandidates = [
    getNested(firstRoute, 'geometry.coordinates'),
    getNested(firstRoute, 'geometry'),
    getNested(firstRoute, 'overview_polyline.coordinates'),
    getNested(firstRoute, 'overview_polyline.points'),
    getNested(firstRoute, 'overview_polyline'),
    getNested(firstRoute, 'polyline.coordinates'),
    getNested(firstRoute, 'polyline.encodedPolyline'),
    getNested(firstRoute, 'polyline.points'),
    getNested(firstRoute, 'polyline'),
    getNested(firstRoute, 'routeGeometry'),
    getNested(firstRoute, 'path'),
    getNested(firstRoute, 'legs.0.polyline.points'),
    getNested(firstRoute, 'legs.0.polyline'),
    getNested(firstRoute, 'legs.0.geometry.coordinates'),
    getNested(firstRoute, 'legs.0.geometry'),
    getNested(data, 'routes.0.geometry.coordinates'),
    getNested(data, 'routes.0.overview_polyline.points'),
    getNested(data, 'routes.0.polyline'),
  ];

  const polyline = pickLongestPolyline(geometryCandidates);
  const distance =
    toNum(firstRoute?.distance) ??
    toNum(firstRoute?.summary?.distance) ??
    toNum(firstRoute?.legs?.[0]?.distance) ??
    toNum(firstRoute?.legs?.[0]?.summary?.distance) ??
    toNum(data?.distance) ??
    toNum(data?.summary?.distance);

  const duration =
    toNum(firstRoute?.duration) ??
    toNum(firstRoute?.summary?.duration) ??
    toNum(firstRoute?.legs?.[0]?.duration) ??
    toNum(firstRoute?.legs?.[0]?.summary?.duration) ??
    toNum(data?.duration) ??
    toNum(data?.summary?.duration);

  if (!polyline.length || distance === null || duration === null) return null;

  return buildRouteData({ polyline, distance, duration, source: 'ola' });
};

const callOlaRoute = async ({ fromLat, fromLng, toLat, toLng, waypoints = [] }) => {
  if (!OLA_MAPS_API_KEY) return null;

  const waypointList = Array.isArray(waypoints)
    ? waypoints
      .map((w) => `${w.lat},${w.lng}`)
      .filter((v) => !v.includes('undefined') && !v.includes('null'))
      .join('|')
    : '';

  const params = {
    origin: `${fromLat},${fromLng}`,
    destination: `${toLat},${toLng}`,
  };

  if (waypointList) params.waypoints = waypointList;

  const response = await axios.get(OLA_ROUTE_URL, {
    params,
    headers: {
      'X-API-Key': OLA_MAPS_API_KEY,
      Authorization: `Bearer ${OLA_MAPS_API_KEY}`,
    },
    timeout: 7000,
  });

  return parseOlaRouteResponse(response.data);
};

const optimizeRoute = async (payload) => {
  const olaRoute = await callOlaRoute(payload).catch(() => null);
  if (olaRoute) return olaRoute;
  return fallbackRoute(payload);
};

const getOlaRoute = async (payload) => {
  const olaRoute = await callOlaRoute(payload);
  if (olaRoute) return olaRoute;
  return fallbackRoute(payload);
};

module.exports = {
  optimizeRoute,
  getOlaRoute,
};
