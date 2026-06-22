-- MOTNIC DATABASE SCHEMA — Migration 005: Add user location support

-- Add latitude/longitude columns + PostGIS geography point to users
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS latitude DECIMAL(10,8),
  ADD COLUMN IF NOT EXISTS longitude DECIMAL(11,8),
  ADD COLUMN IF NOT EXISTS location GEOGRAPHY(POINT, 4326);

-- Create trigger function to keep `location` in sync with lat/long
CREATE OR REPLACE FUNCTION update_user_location()
RETURNS trigger AS $$
BEGIN
  IF NEW.latitude IS NOT NULL AND NEW.longitude IS NOT NULL THEN
    NEW.location = ST_SetSRID(ST_MakePoint(NEW.longitude, NEW.latitude), 4326)::geography;
  ELSE
    NEW.location = NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_update_user_location ON users;
CREATE TRIGGER trg_update_user_location
BEFORE INSERT OR UPDATE ON users
FOR EACH ROW EXECUTE FUNCTION update_user_location();

-- Backfill existing users that already have latitude/longitude set
UPDATE users
SET location = ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography
WHERE latitude IS NOT NULL AND longitude IS NOT NULL;
