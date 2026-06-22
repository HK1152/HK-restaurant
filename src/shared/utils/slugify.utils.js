'use strict';

/**
 * Converts any string to a URL-safe slug.
 * Examples:
 *   "Maruti Suzuki"  → "maruti-suzuki"
 *   "Honda-City 5th Gen" → "honda-city-5th-gen"
 */
const slugify = (str = '') =>
  str
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')   // strip non-alphanumeric (except spaces and hyphens)
    .trim()
    .replace(/\s+/g, '-')           // spaces → hyphens
    .replace(/-+/g, '-');           // collapse multiple hyphens

module.exports = slugify;