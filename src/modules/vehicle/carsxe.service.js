'use strict';

const axios  = require('axios');
const AppError = require('../../shared/errors/AppError');

const CARSXE_API_KEY = process.env.CARSXE_API_KEY || '1vvrrqxbl_ocknbzmrk_19a3ipf8l';
const CARSXE_BASE    = 'https://api.carsxe.com';

/**
 * Lookup a vehicle by license plate via CarsXE v2 plate decoder.
 *
 * @param {string} plate   - Registration / license plate number
 * @param {string} country - ISO 3166-1 alpha-2 country code (default 'IN')
 * @param {string} [state] - Required for US / AU / CA plates
 * @returns {object}       - Normalised vehicle object + raw API data
 */
const lookupPlate = async (plate, country = 'IN', state = null) => {
  const params = {
    key:     CARSXE_API_KEY,
    plate:   plate.trim().toUpperCase(),
    country: country.toUpperCase(),
  };
  if (state) params.state = state.toUpperCase();

  let response;
  try {
    response = await axios.get(`${CARSXE_BASE}/v2/platedecoder`, { params, timeout: 15000 });
  } catch (err) {
    if (err.response) {
      const msg = err.response.data?.message || err.response.data?.error || 'CarsXE API error';
      throw new AppError(`Vehicle lookup failed: ${msg}`, 502);
    }
    throw new AppError('Vehicle lookup service unavailable', 503);
  }

  const data = response.data;

  if (!data || data.success === false) {
    throw new AppError('Vehicle not found for this plate number', 404);
  }

  // ── Normalise the response into a consistent shape ─────────────────────────
  // Different countries return slightly different field names; we map them here.
  const normalised = {
    description:  data.description  || null,
    brand:        data.make         || null,
    model:        data.model        || null,
    trim:         data.trim         || data.variant || null,
    year:         data.year         || data.registration_year || null,
    fuelType:     normaliseFuelType(data.fuel_type || data.fuel || data.carburant || null),
    color:        data.color        || data.colour  || null,
    vin:          data.vin          || data.vehicle_identification_number
                                    || data.vechile_identification_number
                                    || null,
    engineSize:   data.engine_size  || data.engineSize || null,
    bodyStyle:    data.body_style   || data.body   || null,
    transmission: data.transmission || null,
    driveType:    data.drive_type   || data.drive  || null,
    vehicleType:  inferVehicleType(data),
    rawApiData:   data,
  };

  return normalised;
};

// ── Helpers ────────────────────────────────────────────────────────────────

const FUEL_MAP = {
  petrol:   ['petrol', 'gasoline', 'benzin', 'bensin', 'benzina', 'gasolina', 'gas'],
  diesel:   ['diesel', 'gasoil', 'd'],
  electric: ['electric', 'elektriciteit', 'elektra', 'elektrisch', 'ev'],
  cng:      ['cng', 'gas natural', 'methane'],
  hybrid:   ['hybrid', 'hybride', 'phev', 'benzin / elektrisch'],
};

function normaliseFuelType(raw) {
  if (!raw) return null;
  const lower = raw.toLowerCase().trim();
  for (const [type, variants] of Object.entries(FUEL_MAP)) {
    if (variants.some((v) => lower.includes(v))) return type;
  }
  return raw; // return as-is if no matc h
}
 
function inferVehicleType(data) {
  const text = [data.description, data.body_style, data.body, data.vehicle_type]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (/truck|lorry|camion|caminhão/.test(text)) return 'truck';
  if (/bike|motorcycle|moto|scooter/.test(text))  return 'bike';
  if (/ev|electric/.test(text))                   return 'ev';
  return 'car'; // default
}

module.exports = { lookupPlate };
