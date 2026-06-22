'use strict';

require('dotenv').config();

const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const pool = new Pool({
  host: process.env.DB_HOST || 'postgres',
  port: process.env.DB_PORT || 5432,
  database: process.env.DB_NAME || 'motnic',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'motnic',
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
});

const migrate = async () => {
  const client = await pool.connect();
  
  try {
    console.log('🔍 Starting migrations...');
    console.log(`📊 Connecting to database: ${process.env.DB_NAME || 'motnic'} as ${process.env.DB_USER || 'postgres'}`);
    
    // Create migrations tracking table if it doesn't exist
    await client.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        id SERIAL PRIMARY KEY,
        filename VARCHAR(200) UNIQUE NOT NULL,
        executed_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    console.log('✅ Migrations table ready');

    const migrationsDir = __dirname;
    
    // Get all files and filter for our migration files
    const allFiles = fs.readdirSync(migrationsDir);
    console.log('📁 All files in migrations directory:', allFiles);
    
    // Define the exact migration files we want to run in order
    const migrationFiles = [
      '001_create_tables.sql',
      '002_add_postgis_location.sql',
      '003_create_indexes.sql',
      '004_create_triggers_and_comments.sql',
      '005_add_user_location.sql',
      '006_add_user_locations.sql',
      '007_add_workshop_type.sql',
      '008_add_invoices_and_company_costs.sql',
      '009_company_costs_company_fk.sql',
      '010_add_vendor_accessories_system.sql',
      '011_add_user_accessory_cart.sql',
      '012_add_workshop_service_pricing_fields.sql',
      '013_add_vehicle_brand_model_trending.sql',
      '014_add_vehicle_brand_color.sql',
      '015_add_vehicle_brand_colors.sql',
      '016_move_color_array_from_brand_to_model.sql',
      '020_add_job_card_tables.sql',
      '021_add_job_card_booking_flow_support.sql',
      '022_create_service_category_aliases.sql',
      '023_add_finance_tables.sql',
      '024_add_payment_finance_breakdown.sql',
      '025_commission_and_vendor_settlement.sql',
      '026_add_workshop_profile_hours.sql',
      '026_drop_booking_services_service_id_fk.sql',
      '027_add_app_reviews.sql',
      '029_add_gst_fields.sql',
      '030_finance_overhaul.sql',
      '031_add_workshop_commission.sql',
      '032_vehicle_plate_based_carsxe.sql',
      '036_add_booking_item_types.sql',
      '039_add_user_password_field.sql'
    ];
    
    // Check which of these files actually exist
    const files = migrationFiles.filter(file => 
      fs.existsSync(path.join(migrationsDir, file))
    );

    console.log(`📁 Found ${files.length} migration files to run:`, files);

    if (files.length === 0) {
      console.log('❌ No migration files found!');
      console.log('Expected files:', migrationFiles);
      return;
    }

    for (const file of files) {
      // Check if migration was already executed
      const { rows } = await client.query(
        'SELECT 1 FROM _migrations WHERE filename = $1', [file]
      );
      
      if (rows.length) {
        console.log(`⏭️  Skipping ${file} (already executed)`);
        continue;
      }

      console.log(`▶️  Running migration: ${file}`);
      
      try {
        // Read and execute migration file
        const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
        console.log(`📄 File size: ${sql.length} characters`);
        
        // Begin transaction
        await client.query('BEGIN');
        
        // Execute the migration
        await client.query(sql);
        
        // Record the migration
        await client.query(
          'INSERT INTO _migrations (filename) VALUES ($1)', 
          [file]
        );
        
        // Commit transaction
        await client.query('COMMIT');
        
        console.log(`✅ ${file} executed successfully`);
      } catch (err) {
        // Rollback on error
        await client.query('ROLLBACK');
        console.error(`❌ Migration failed for ${file}:`, err.message);
        console.error('Error details:', err);
        throw err;
      }
    }

    console.log('\n🎉 All migrations completed successfully!');
    
  } catch (err) {
    console.error('\n❌ Migration process failed:', err);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
};

// Run migrations
migrate().catch(err => {
  console.error('Unhandled error:', err);
  process.exit(1);
});