'use strict';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'test_access_secret_32_chars_min!!!';
process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_32_chars_min!!';

const request = require('supertest');
const app = require('../src/app');
const { OTP_LENGTH, generateOtp } = require('../src/shared/utils/otp.util');
const { verifyOtpSchema } = require('../src/modules/auth/auth.validation');

describe('Auth API', () => {
  describe('OTP helpers', () => {
    it(`should generate a ${OTP_LENGTH}-digit numeric OTP`, () => {
      const otp = generateOtp();

      expect(otp).toMatch(new RegExp(`^\\d{${OTP_LENGTH}}$`));
    });

    it(`should accept exactly ${OTP_LENGTH} digits in the OTP schema`, () => {
      const { error } = verifyOtpSchema.validate({
        mobile: '9876543210',
        otp: '1234',
      });

      expect(error).toBeUndefined();
    });

    it('should reject OTPs with the wrong length', () => {
      const { error } = verifyOtpSchema.validate({
        mobile: '9876543210',
        otp: '12345',
      });

      expect(error).toBeDefined();
    });
  });

  describe('POST /api/v1/auth/send-otp', () => {
    it('should reject invalid mobile number', async () => {
      const res = await request(app)
        .post('/api/v1/auth/send-otp')
        .send({ mobile: '12345' });
      expect(res.status).toBe(422);
      expect(res.body.success).toBe(false);
    });

    it('should reject missing mobile', async () => {
      const res = await request(app)
        .post('/api/v1/auth/send-otp')
        .send({});
      expect(res.status).toBe(422);
    });
  });

  describe('POST /api/v1/auth/verify-otp', () => {
    it('should reject non-numeric OTP', async () => {
      const res = await request(app)
        .post('/api/v1/auth/verify-otp')
        .send({ mobile: '9876543210', otp: 'abcdef' });
      expect(res.status).toBe(422);
    });

    it('should reject OTP with wrong length', async () => {
      const res = await request(app)
        .post('/api/v1/auth/verify-otp')
        .send({ mobile: '9876543210', otp: '12345' });
      expect(res.status).toBe(422);
    });
  });

  describe('GET /health', () => {
    it('should return ok', async () => {
      const res = await request(app).get('/health');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ok');
    });
  });
});
