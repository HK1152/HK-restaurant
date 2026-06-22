-- ============================================================
-- MOTNIC DATABASE SCHEMA — Migration 002: Add PostGIS Location
-- ============================================================

-- Add location column to workshops
ALTER TABLE workshops ADD COLUMN IF NOT EXISTS location GEOGRAPHY(POINT, 4326);

-- Create function to update location
CREATE OR REPLACE FUNCTION update_workshop_location()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.latitude IS NOT NULL AND NEW.longitude IS NOT NULL THEN
    NEW.location = ST_SetSRID(ST_MakePoint(NEW.longitude, NEW.latitude), 4326)::geography;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Create trigger
DROP TRIGGER IF EXISTS trg_update_workshop_location ON workshops;
CREATE TRIGGER trg_update_workshop_location
  BEFORE INSERT OR UPDATE OF latitude, longitude ON workshops
  FOR EACH ROW
  EXECUTE FUNCTION update_workshop_location();

-- Update existing records
UPDATE workshops SET location = ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography 
WHERE latitude IS NOT NULL AND longitude IS NOT NULL;