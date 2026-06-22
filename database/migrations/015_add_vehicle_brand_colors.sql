-- Support multiple colors at model level for richer UI themes
ALTER TABLE IF EXISTS vehicle_models
  ADD COLUMN IF NOT EXISTS model_colors TEXT[] DEFAULT '{}';

-- Keep array non-null for simpler response handling
UPDATE vehicle_models
SET model_colors = '{}'
WHERE model_colors IS NULL;

ALTER TABLE IF EXISTS vehicle_models
  ALTER COLUMN model_colors SET DEFAULT '{}';
