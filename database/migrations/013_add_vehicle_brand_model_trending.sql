-- Add manual trending flags for vehicle brands and models
ALTER TABLE IF EXISTS vehicle_brands
  ADD COLUMN IF NOT EXISTS is_trending BOOLEAN DEFAULT false;

ALTER TABLE IF EXISTS vehicle_models
  ADD COLUMN IF NOT EXISTS is_trending BOOLEAN DEFAULT false;

-- Helpful indexes for listing queries
CREATE INDEX IF NOT EXISTS idx_vehicle_brands_active_trending_name
  ON vehicle_brands (is_active, is_trending DESC, name);

CREATE INDEX IF NOT EXISTS idx_vehicle_models_brand_active_trending_name
  ON vehicle_models (brand_id, is_active, is_trending DESC, name);
