-- MOTNIC DATABASE SCHEMA — Migration 006: Add user saved locations

CREATE TABLE IF NOT EXISTS user_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label VARCHAR(150),
  address_line VARCHAR(500),
  city VARCHAR(100),
  state VARCHAR(100),
  pincode VARCHAR(20),
  phone VARCHAR(20),
  note TEXT,
  latitude DECIMAL(10,8),
  longitude DECIMAL(11,8),
  location GEOGRAPHY(POINT, 4326),
  type VARCHAR(20) NOT NULL DEFAULT 'manual' CHECK (type IN ('manual','auto')),
  is_default BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Update location field when lat/lng change
CREATE OR REPLACE FUNCTION update_user_location_entry()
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

DROP TRIGGER IF EXISTS trg_update_user_location_entry ON user_locations;
CREATE TRIGGER trg_update_user_location_entry
BEFORE INSERT OR UPDATE ON user_locations
FOR EACH ROW EXECUTE FUNCTION update_user_location_entry();
