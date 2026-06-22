'use strict';

const nodemailer = require('nodemailer');
const logger = require('../../config/logger');

const getTransporter = () => {
  const host = process.env.EMAIL_HOST || 'smtp.gmail.com';
  const port = parseInt(process.env.EMAIL_PORT) || 587;
  const secure = process.env.EMAIL_SECURE === 'true';
  const user = process.env.EMAIL_USER;
  const pass = process.env.EMAIL_PASS;

  if (!user || !pass) {
    return null;
  }

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
  });
};

/**
 * Send OTP Verification Email
 */
const sendOtpEmail = async (email, otp) => {
  const transporter = getTransporter();
  
  if (!transporter) {
    logger.warn(`[Mail-Fallback] No SMTP credentials. OTP for ${email}: ${otp}`);
    return true;
  }

  const mailOptions = {
    from: process.env.EMAIL_FROM || process.env.EMAIL_USER || 'info@motnic.com',
    to: email,
    subject: 'Motnic Vendor Portal - Reset Password Code',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 20px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff;">
        <div style="text-align: center; margin-bottom: 20px;">
          <h2 style="color: #3d3de8; margin: 0;">Motnic</h2>
          <p style="color: #6b7280; font-size: 14px; margin: 5px 0 0 0;">Vendor Portal</p>
        </div>
        <div style="height: 1px; background-color: #e5e7eb; margin: 15px 0;"></div>
        <p style="font-size: 15px; color: #1f2937; line-height: 1.5;">Hello,</p>
        <p style="font-size: 15px; color: #1f2937; line-height: 1.5;">You requested to reset your password for the Motnic Vendor Portal. Please use the following 4-digit verification code to complete the request:</p>
        <div style="text-align: center; margin: 25px 0;">
          <span style="display: inline-block; padding: 12px 24px; font-size: 32px; font-weight: 800; color: #3d3de8; background-color: #eff6ff; border: 1px solid #bfdbfe; border-radius: 8px; letter-spacing: 5px;">
            ${otp}
          </span>
        </div>
        <p style="font-size: 13px; color: #ef4444; font-weight: bold; margin: 0 0 10px 0;">⚠️ This code is valid for 10 minutes only.</p>
        <p style="font-size: 13px; color: #6b7280; line-height: 1.5; margin: 0;">If you did not request a password reset, please ignore this email or contact support if you suspect unauthorized access.</p>
        <div style="height: 1px; background-color: #e5e7eb; margin: 20px 0;"></div>
        <p style="font-size: 12px; color: #9ca3af; text-align: center; margin: 0;">&copy; 2026 Motnic. All rights reserved.</p>
      </div>
    `,
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    logger.info(`[Mail] OTP email sent successfully to ${email}. Message ID: ${info.messageId}`);
    return true;
  } catch (error) {
    logger.error(`[Mail-Error] Failed to send email to ${email}:`, error);
    logger.warn(`[Mail-Fallback] OTP for ${email}: ${otp}`);
    return false;
  }
};

module.exports = { sendOtpEmail };
