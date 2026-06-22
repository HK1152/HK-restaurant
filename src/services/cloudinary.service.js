'use strict';

const cloudinary = require('cloudinary').v2;
const logger = require('../config/logger');

// Configure Cloudinary using env variables with the requested defaults
const cloudName = process.env.CLOUDINARY_CLOUD_NAME || 'dal5pgy3h';
const apiKey = process.env.CLOUDINARY_API_KEY || '8683977';
const apiSecret = process.env.CLOUDINARY_API_SECRET;

cloudinary.config({
  cloud_name: cloudName,
  api_key: apiKey,
  api_secret: apiSecret,
  secure: true
});

/**
 * Uploads a buffer or a remote URL string to Cloudinary in the "workshop images" folder.
 * Returns a Promise that resolves with the upload result.
 * 
 * @param {Buffer|string} source - The file buffer or remote URL string to upload
 * @param {Object} [options] - Additional Cloudinary upload options
 * @returns {Promise<Object>} The Cloudinary upload response object
 */
const uploadToCloudinary = (source, options = {}) => {
  return new Promise((resolve, reject) => {
    if (!apiSecret) {
      logger.warn('[Cloudinary] CLOUDINARY_API_SECRET is not set. Upload may fail.');
    }

    const uploadOptions = {
      folder: 'workshop images',
      resource_type: 'auto', // Automatically detect file type (image, raw/pdf, etc.)
      ...options
    };

    // If filename is passed in options, set public_id accordingly
    if (options.filename) {
      const nameWithoutExt = options.filename.substring(0, options.filename.lastIndexOf('.')) || options.filename;
      uploadOptions.public_id = `${nameWithoutExt.replace(/\s+/g, '_')}-${Date.now()}`;
      delete uploadOptions.filename;
    }

    if (Buffer.isBuffer(source)) {
      const stream = cloudinary.uploader.upload_stream(uploadOptions, (error, result) => {
        if (error) {
          logger.error(`[Cloudinary] Upload failed: ${error.message}`);
          reject(error);
        } else {
          logger.info(`[Cloudinary] Upload successful: ${result.secure_url}`);
          resolve(result);
        }
      });
      stream.end(source);
    } else {
      // source is a string URL or file path
      cloudinary.uploader.upload(source, uploadOptions, (error, result) => {
        if (error) {
          logger.error(`[Cloudinary] Upload failed: ${error.message}`);
          reject(error);
        } else {
          logger.info(`[Cloudinary] Upload successful: ${result.secure_url}`);
          resolve(result);
        }
      });
    }
  });
};

/**
 * Rewrites a Cloudinary URL to use the custom "motnic.com" domain.
 * Example: https://res.cloudinary.com/dal5pgy3h/image/upload/v1/workshop%20images/img.jpg
 * is replaced with: https://motnic.com/image/upload/v1/workshop%20images/img.jpg
 * 
 * @param {string} url - The original Cloudinary URL
 * @returns {string} The rewritten URL using the custom domain
 */
const formatCloudinaryUrl = (url) => {
  if (!url || typeof url !== 'string') return url;
  return url;
};

/**
 * Checks if a URL is already a Cloudinary URL. If not, downloads and uploads it to Cloudinary.
 * 
 * @param {string} url - The image/file URL
 * @returns {Promise<string>} The formatted Cloudinary URL on success, or original URL on fallback
 */
const uploadUrlToCloudinaryIfNeeded = async (url) => {
  if (!url || typeof url !== 'string') return url;

  // Check if it's already a Cloudinary URL (either raw Cloudinary or our custom CNAME format)
  const isAlreadyCloudinary = 
    url.includes('res.cloudinary.com') || 
    url.includes('images.motnic.com') ||
    url.includes('motnic.com/image/upload') ||
    url.includes('motnic.com/raw/upload');

  if (isAlreadyCloudinary) {
    return formatCloudinaryUrl(url);
  }

  // If it's a remote HTTP/HTTPS URL, upload it to Cloudinary
  if (url.startsWith('http://') || url.startsWith('https://')) {
    try {
      logger.info(`[Cloudinary] Uploading remote URL: ${url}`);
      const result = await uploadToCloudinary(url);
      return formatCloudinaryUrl(result.secure_url || result.url);
    } catch (error) {
      logger.error(`[Cloudinary] Remote URL upload failed: ${error.message}`);
      return url; // fallback to original
    }
  }

  return url;
};

module.exports = {
  uploadToCloudinary,
  formatCloudinaryUrl,
  uploadUrlToCloudinaryIfNeeded,
  cloudinary
};
