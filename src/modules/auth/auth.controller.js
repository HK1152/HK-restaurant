'use strict';

const authService = require('./auth.service');
const ApiResponse = require('../../shared/utils/response.util');

const sendOtp = async (req, res, next) => {
  try {
    const { mobile } = req.body;
    const result = await authService.sendOtp(mobile, 'user_auth');
    return res.status(200).json({
      success: true,
      message: 'OTP sent successfully',
      data: result,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({
      success: false,
      message: err.message || 'Failed to send OTP',
      timestamp: new Date().toISOString(),
    });
  }
};

const sendVendorOtp = async (req, res, next) => {
  try {
    const { mobile, purpose } = req.body;
    const result = await authService.sendOtp(mobile, purpose);
    return res.status(200).json({
      success: true,
      message: 'OTP sent successfully',
      data: result,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({
      success: false,
      message: err.message || 'Failed to send OTP',
      timestamp: new Date().toISOString(),
    });
  }
};

const verifyOtp = async (req, res, next) => {
  try {
    const { mobile, otp, name, gender, email } = req.body;
    const meta = {
      ip: req.ip,
      deviceInfo: { userAgent: req.headers['user-agent'] },
    };
    const result = await authService.verifyOtpAndLogin(
      mobile,
      otp,
      'user_auth',
      meta,
      { name, gender, email }
    );
    return res.status(200).json({
      success: true,
      message: 'Login successful',
      data: result,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({
      success: false,
      message: err.message || 'OTP verification failed',
      timestamp: new Date().toISOString(),
    });
  }
};

const verifyVendorOtp = async (req, res, next) => {
  try {
    const { mobile, otp, purpose } = req.body;
    const meta = {
      ip: req.ip,
      deviceInfo: { userAgent: req.headers['user-agent'] },
    };
    const result = await authService.verifyOtpAndLogin(mobile, otp, purpose, meta);
    return res.status(200).json({
      success: true,
      message: 'Vendor login successful',
      data: result,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({
      success: false,
      message: err.message || 'Vendor OTP verification failed',
      timestamp: new Date().toISOString(),
    });
  }
};

const resendOtp = async (req, res, next) => {
  try {
    const { mobile } = req.body;
    const result = await authService.sendOtp(mobile, 'user_auth');
    return res.status(200).json({
      success: true,
      message: 'OTP resent successfully',
      data: result,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({
      success: false,
      message: err.message || 'Failed to resend OTP',
      timestamp: new Date().toISOString(),
    });
  }
};

const googleAuth = async (req, res, next) => {
  try {
    const { idToken } = req.body;
    const meta = {
      ip: req.ip,
      deviceInfo: { userAgent: req.headers['user-agent'] },
    };
    const result = await authService.googleLogin(idToken, meta);
    return res.status(200).json({
      success: true,
      message: 'Google login successful',
      data: result,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({
      success: false,
      message: err.message || 'Google login failed',
      timestamp: new Date().toISOString(),
    });
  }
};

const refresh = async (req, res, next) => {
  try {
    const { refreshToken } = req.body;
    const result = await authService.refreshToken(refreshToken);
    return res.status(200).json({
      success: true,
      message: 'Token refreshed successfully',
      data: result,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({
      success: false,
      message: err.message || 'Token refresh failed',
      timestamp: new Date().toISOString(),
    });
  }
};

const logout = async (req, res, next) => {
  try {
    const { refreshToken } = req.body;
    if (refreshToken) await authService.logout(refreshToken);
    return res.status(200).json({
      success: true,
      message: 'Logged out successfully',
      data: null,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({
      success: false,
      message: err.message || 'Logout failed',
      timestamp: new Date().toISOString(),
    });
  }
};

module.exports = {
  sendOtp, sendVendorOtp,
  verifyOtp, verifyVendorOtp,
  resendOtp, googleAuth, refresh, logout,
};