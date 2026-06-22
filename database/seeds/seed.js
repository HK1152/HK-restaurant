'use strict';

require('dotenv').config({ path: `.env.${process.env.NODE_ENV || 'development'}` });

const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

const pool = new Pool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
});

const seed = async () => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Seed admin user
    const adminPassword = await bcrypt.hash(
      process.env.ADMIN_DEFAULT_PASSWORD || 'ChangeMe@123', 12
    );
    await client.query(
      `INSERT INTO admin_users (name, email, password, role)
       VALUES ($1, $2, $3, 'super_admin')
       ON CONFLICT (email) DO NOTHING`,
      ['Super Admin', process.env.ADMIN_DEFAULT_EMAIL || 'admin@motnic.in', adminPassword]
    );

    // Seed global services
    const services = [
      { name: 'Oil Change', category: 'maintenance', vehicleTypes: ['car', 'bike', 'truck', 'ev', 'scooter'], basePrice: 499 },
      { name: 'Tire Replacement', category: 'wheels', vehicleTypes: ['car', 'bike', 'truck', 'ev'], basePrice: 599 },
      { name: 'Brake Service', category: 'brakes', vehicleTypes: ['car', 'truck', 'bike'], basePrice: 799 },
      { name: 'Engine Tune-up', category: 'engine', vehicleTypes: ['car', 'bike', 'truck'], basePrice: 1299 },
      { name: 'Battery Replacement', category: 'electrical', vehicleTypes: ['car', 'bike', 'truck', 'ev'], basePrice: 1999 },
      { name: 'Air Conditioning Service', category: 'cooling', vehicleTypes: ['car', 'truck'], basePrice: 1499 },
      { name: 'Windshield Replacement', category: 'body', vehicleTypes: ['car', 'truck'], basePrice: 3999 },
      { name: 'Suspension Service', category: 'suspension', vehicleTypes: ['car', 'truck'], basePrice: 1799 },
      { name: 'Transmission Service', category: 'transmission', vehicleTypes: ['car', 'truck'], basePrice: 2499 },
      { name: 'Water Wash', category: 'washing', vehicleTypes: ['car', 'bike', 'truck', 'scooter'], basePrice: 299 },
      { name: 'Bike Oil Change', category: 'maintenance', vehicleTypes: ['bike', 'scooter'], basePrice: 349 },
      { name: 'General Service', category: 'general', vehicleTypes: ['car', 'bike', 'truck', 'ev', 'scooter'], basePrice: 999 },
      { name: 'Wheel Alignment', category: 'wheels', vehicleTypes: ['car', 'truck'], basePrice: 899 },
      { name: 'Radiator Service', category: 'cooling', vehicleTypes: ['car', 'truck', 'bike'], basePrice: 1199 },
      { name: 'Headlight Replacement', category: 'lighting', vehicleTypes: ['car', 'bike', 'truck'], basePrice: 499 },
      { name: 'Spark Plug Replacement', category: 'engine', vehicleTypes: ['car', 'bike', 'truck'], basePrice: 399 },
      { name: 'Air Filter Replacement', category: 'engine', vehicleTypes: ['car', 'bike', 'truck', 'scooter'], basePrice: 299 },
      { name: 'Fuel Filter Replacement', category: 'fuel', vehicleTypes: ['car', 'truck', 'bike'], basePrice: 399 },
      { name: 'Clutch Replacement', category: 'transmission', vehicleTypes: ['car', 'bike', 'truck'], basePrice: 2199 },
      { name: 'Brake Fluid Top-up', category: 'brakes', vehicleTypes: ['car', 'bike', 'truck'], basePrice: 199 },
    ];

    for (const svc of services) {
      const slug = svc.name.toLowerCase().replace(/\s+/g, '-');
      await client.query(
        `INSERT INTO services (name, slug, category, vehicle_types, base_price)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (slug) DO NOTHING`,
        [svc.name, slug, svc.category, `{${svc.vehicleTypes.join(',')}}`, svc.basePrice]
      );
    }

    // Seed sample coupons
    await client.query(
      `INSERT INTO coupons (code, discount_type, discount_value, min_order, max_discount, usage_limit, valid_until, is_active)
       VALUES
         ('WELCOME50', 'percent', 50, 500, 200, 1000, NOW() + INTERVAL '90 days', true),
         ('FLAT100', 'flat', 100, 300, NULL, 500, NOW() + INTERVAL '30 days', true),
         ('SAVE500', 'flat', 500, 2000, NULL, 200, NOW() + INTERVAL '60 days', true),
         ('MONSOON20', 'percent', 20, 800, 150, 500, NOW() + INTERVAL '45 days', true)
       ON CONFLICT (code) DO NOTHING`
    );

    await client.query('COMMIT');
    console.log('✅ Database seeded successfully!');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Seed failed:', err);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
};

seed();
