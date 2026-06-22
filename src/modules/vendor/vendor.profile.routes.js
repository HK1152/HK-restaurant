'use strict';

const router = require('express').Router();
const { validate } = require('../../middleware/validate.middleware');
const { uploadSingle } = require('../../middleware/upload.middleware');
const ApiResponse = require('../../shared/utils/response.util');
const authRepo = require('../auth/auth.repository');
const workshopRepo = require('../workshop/workshop.repository');
const { uploadToCloudinary, formatCloudinaryUrl } = require('../../services/cloudinary.service');
const paymentService = require('../../services/payment.service');
const multer = require('multer');
const {
  requireVendor,
  getWorkshop,
  workingHoursSchema,
  bankAccountSchema,
  AppError,
} = require('./vendor.common');           

router.use(...requireVendor);

router.get('/profile', async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    return ApiResponse.success(res, workshop);
  } catch (error) {
    if (error.statusCode === 404 && error.message.includes('Workshop not registered')) {
      return ApiResponse.success(res, { status: 'pending', message: 'Complete registration to view profile' }, 200);
    }
    next(error);
  }
});

router.put('/profile', async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const { ownerName, email, ...workshopData } = req.body;
    
    if (ownerName !== undefined || email !== undefined) {
      await authRepo.updateUserProfileFields(req.user.id, {
        name: ownerName,
        email: email,
      });
    }
    
    if (workshopData.ownerPhoto) {
      workshopData.ownerPhoto = formatCloudinaryUrl(workshopData.ownerPhoto);
    }
    if (workshopData.workshopPhoto) {
      workshopData.workshopPhoto = formatCloudinaryUrl(workshopData.workshopPhoto);
    }
    await workshopRepo.update(workshop.id, workshopData);
    
    const updated = await getWorkshop(req.user.id);
    return ApiResponse.success(res, updated, 'Profile updated');
  } catch (error) {
    next(error);
  }
});

router.get('/working-hours', async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    return ApiResponse.success(res, {
      ownerName: workshop.owner_name,
      workingHoursStartTime: workshop.working_hours_start_time,
      workingHoursCloseTime: workshop.working_hours_close_time,
      leaveDay: workshop.leave_day,
    });
  } catch (error) {
    next(error);
  }  
});

router.put('/working-hours', validate(workingHoursSchema), async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const { ownerName, workingHoursStartTime, workingHoursCloseTime, leaveDay } = req.body;

    if (ownerName) {
      await authRepo.updateUserName(req.user.id, ownerName);
    }

    const updated = await workshopRepo.update(workshop.id, {
      workingHoursStartTime,
      workingHoursCloseTime,
      leaveDay: leaveDay || null,
    });

    return ApiResponse.success(res, updated, 'Working hours updated');
  } catch (error) {
    next(error);
  }
});

router.put('/bank-account', validate(bankAccountSchema), async (req, res, next) => {
  try {
    const workshop = await getWorkshop(req.user.id);
    const razorpayAccountId = await paymentService.createLinkedAccount(workshop, req.body);
    const updated = await workshopRepo.setBankAccountDetails(workshop.id, req.body);
    await workshopRepo.setRazorpayAccountId(workshop.id, razorpayAccountId);
    if (updated) {
      updated.razorpay_account_id = razorpayAccountId;
    }
    return ApiResponse.success(res, updated, 'Bank account saved and registered');
  } catch (error) {
    next(error);
  }
});

router.post(
  '/documents/upload',
  ...uploadSingle('photo', 'vendors/documents'),
  async (req, res, next) => {
    try {
      const workshop = await getWorkshop(req.user.id);
      const fileUrl = formatCloudinaryUrl(req.file?.location || req.file?.path);
      const field = req.body.type === 'owner' ? 'ownerPhoto' : 'workshopPhoto';
      await workshopRepo.update(workshop.id, { [field]: fileUrl });
      return ApiResponse.success(res, { url: fileUrl }, 'Document uploaded');
    } catch (error) {
      next(error);
    }
  }
);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 } // 5MB
});

router.post(
  '/aadhaar/upload',
  upload.fields([
    { name: 'front', maxCount: 1 },
    { name: 'back', maxCount: 1 }
  ]),
  async (req, res, next) => {
    try {
      const files = req.files || {};
      if (!files.front || !files.back) {
        throw new AppError('Please upload both front and back images of your Aadhaar card', 400);
      }

      const workshop = await getWorkshop(req.user.id);

      // Upload front image to Cloudinary
      const frontResult = await uploadToCloudinary(files.front[0].buffer, {
        folder: 'vendors/aadhaar',
        filename: `aadhaar_front_${workshop.id}_${Date.now()}`
      });
      const frontUrl = formatCloudinaryUrl(frontResult.secure_url || frontResult.url);

      // Upload back image to Cloudinary
      const backResult = await uploadToCloudinary(files.back[0].buffer, {
        folder: 'vendors/aadhaar',
        filename: `aadhaar_back_${workshop.id}_${Date.now()}`
      });
      const backUrl = formatCloudinaryUrl(backResult.secure_url || backResult.url);

      // Save Aadhaar photo URLs and mark verified in database
      await workshopRepo.saveAadhaarPhotos(workshop.id, frontUrl, backUrl);

      return ApiResponse.success(res, {
        aadhaarVerified: true,
        aadhaarFront: frontUrl,
        aadhaarBack: backUrl
      }, 'Aadhaar photos uploaded and verified successfully');
    } catch (error) {
      next(error);
    }
  }
);

module.exports = router;  
