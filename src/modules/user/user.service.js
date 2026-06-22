'use strict';

const userRepo = require('./user.repository');
const authRepo = require('../auth/auth.repository');
const AppError = require('../../shared/errors/AppError');

const getProfile = async (userId) => {
  const user = await userRepo.findById(userId);
  if (!user) throw new AppError('User not found', 404);
  // Strip sensitive fields
  const { ...profile } = user;
  delete profile.google_id;
  return profile;
};

const updateProfile = async (userId, data) => {
  const user = await userRepo.updateProfile(userId, data);
  if (!user) throw new AppError('User not found', 404);
  return user;
};

const updateLocation = async (userId, { latitude, longitude }) => {
  if (latitude == null || longitude == null) {
    throw new AppError('Latitude and longitude are required', 400);
  }
  const user = await userRepo.updateProfile(userId, { latitude, longitude });
  if (!user) throw new AppError('User not found', 404);
  return user;
};

const deleteAccount = async (userId) => {
  const user = await userRepo.findById(userId);
  if (!user) throw new AppError('User not found', 404);

  await authRepo.deleteAllUserSessions(userId);
  const deletedUser = await userRepo.softDelete(userId);
  if (!deletedUser) throw new AppError('User not found', 404);

  return {
    deletedAt: deletedUser.deleted_at,
    recoverUntil: new Date(new Date(deletedUser.deleted_at).getTime() + 2 * 24 * 60 * 60 * 1000),
  };
};

const purgeDeletedAccounts = async () => {
  return userRepo.hardDeleteExpiredAccounts(2);
};

module.exports = { getProfile, updateProfile, updateLocation, deleteAccount, purgeDeletedAccounts };
