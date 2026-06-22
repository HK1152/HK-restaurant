'use strict';

require('dotenv').config();
process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'test_access_secret_32_chars_min!!!';
process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_32_chars_min!!';

const request = require('supertest');
const app = require('../src/app');

describe('Vendor Auth API', () => {
  describe('POST /api/v1/vendor/register', () => {
    it('should fail registration if password is missing', async () => {
      const res = await request(app)
        .post('/api/v1/vendor/register')
        .send({
          mobile: '9876543210',
          ownerName: 'Test Owner',
          email: 'test@example.com',
          name: 'Test Workshop',
          category: 'Car wash',
          description: 'A great workshop',
          address: '123 Street',
          city: 'Mumbai',
          state: 'Maharashtra',
          pincode: '400001',
          latitude: 19.0760,
          longitude: 72.8777,
          vehicleTypes: ['car'],
        });
      expect(res.status).toBe(422); // Validation failed because password is required
      expect(res.body.success).toBe(false);
    });
  });

  describe('POST /api/v1/vendor/login', () => {
    it('should reject login for non-existent email', async () => {
      const res = await request(app)
        .post('/api/v1/vendor/login')
        .send({
          email: 'nonexistent@example.com',
          password: 'password123',
        });
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/Invalid email or password/i);
    });
  });

  describe('POST /api/v1/vendor/auth/google/callback', () => {
    it('should fail Google login if idToken is missing', async () => {
      const res = await request(app)
        .post('/api/v1/vendor/auth/google/callback')
        .send({});
      expect(res.status).toBe(422);
      expect(res.body.success).toBe(false);
    });
  });
});
