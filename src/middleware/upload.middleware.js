'use strict';

const multer = require('multer');
const AppError = require('../shared/errors/AppError');
const { uploadToCloudinary, formatCloudinaryUrl } = require('../services/cloudinary.service');

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const MAX_SIZE = 5 * 1024 * 1024; // 5MB

const fileFilter = (req, file, cb) => {
  if (!ALLOWED_TYPES.includes(file.mimetype)) {
    return cb(new AppError('Only JPEG, PNG, WebP, and PDF files are allowed', 400), false);
  }
  cb(null, true);
};

// Use memory storage for fast upload without disk writes
const storage = multer.memoryStorage();

const upload = multer({ storage, fileFilter, limits: { fileSize: MAX_SIZE } });

/**
 * Middleware to handle single file upload to Cloudinary 
 */
const handleCloudinaryUpload = async (req, res, next) => {
  let fileToUpload = req.file;
  
  // Support any field name by checking req.files array (from upload.any())
  if (!fileToUpload && req.files && req.files.length > 0) {
    fileToUpload = req.files[0];
  }

  if (!fileToUpload) {
    return next();
  }

  try {
    const folder = req.uploadFolder || 'workshop images';
    const result = await uploadToCloudinary(fileToUpload.buffer, {
      folder,
      filename: fileToUpload.originalname
    });

    const formattedUrl = formatCloudinaryUrl(result.secure_url || result.url);
    
    // Set both location (for S3 compatibility) and path (for disk compatibility)
    const fileObj = {
      ...fileToUpload,
      location: formattedUrl,
      path: formattedUrl
    };

    req.file = fileObj;
    
    // Inject URL into request body so JSON and form-data controllers work identically
    req.body.imageUrl = formattedUrl;
    req.body.image_url = formattedUrl;
    
    next();
  } catch (error) {
    next(new AppError(`File upload failed: ${error.message}`, 500));
  }
};

/**
 * Middleware to handle multiple files upload to Cloudinary
 */
const handleCloudinaryUploadMultiple = async (req, res, next) => {
  if (!req.files || req.files.length === 0) {
    return next();
  }

  try {
    const folder = req.uploadFolder || 'workshop images';
    const uploadPromises = req.files.map(async (file) => {
      const result = await uploadToCloudinary(file.buffer, {
        folder,
        filename: file.originalname
      });
      
      const formattedUrl = formatCloudinaryUrl(result.secure_url || result.url);
      file.location = formattedUrl;
      file.path = formattedUrl;
    });

    await Promise.all(uploadPromises);
    next();
  } catch (error) {
    next(new AppError(`Multiple files upload failed: ${error.message}`, 500));
  }
};

/**
 * Middleware factories for different upload types
 */
const uploadSingle = (fieldName, folder = 'workshop images') => [
  (req, res, next) => { req.uploadFolder = folder; next(); },
  upload.any(), // Accept any field name dynamically
  handleCloudinaryUpload,
];

const uploadMultiple = (fieldName, maxCount, folder = 'workshop images') => [
  (req, res, next) => { req.uploadFolder = folder; next(); },
  upload.array(fieldName, maxCount),
  handleCloudinaryUploadMultiple,
];

module.exports = { uploadSingle, uploadMultiple };

   