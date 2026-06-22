-- Ensure multiple colors are stored on models, not brands
ALTER TABLE IF EXISTS vehicle_models
  ADD COLUMN IF NOT EXISTS model_colors TEXT[] DEFAULT '{}';

UPDATE vehicle_models
SET model_colors = '{}'
WHERE model_colors IS NULL;

ALTER TABLE IF EXISTS vehicle_models
  ALTER COLUMN model_colors SET DEFAULT '{}';

-- Remove array colors from brands (single brand_color stays)
ALTER TABLE IF EXISTS vehicle_brands
  DROP COLUMN IF EXISTS brand_colors;
