-- Add brand color to support UI color rendering in vehicle responses
ALTER TABLE IF EXISTS vehicle_brands
  ADD COLUMN IF NOT EXISTS brand_color VARCHAR(20);
