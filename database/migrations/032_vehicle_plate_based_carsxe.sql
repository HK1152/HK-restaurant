-- ============================================================
-- Migration 032: vehicles table -> plate-based with CarsXE data
-- Safe upgrade path for existing databases.
-- ============================================================

CREATE TABLE IF NOT EXISTS vehicles (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  registration_no VARCHAR(20) NOT NULL,
  country         CHAR(2)     NOT NULL DEFAULT 'IN',
  description     TEXT,
  brand           VARCHAR(100),
  model           VARCHAR(100),
  trim            VARCHAR(100),
  year            VARCHAR(10),
  fuel_type       VARCHAR(30),
  color           VARCHAR(50),
  vin             VARCHAR(25),
  engine_size     VARCHAR(30),
  body_style      VARCHAR(50),
  transmission    VARCHAR(50),
  drive_type      VARCHAR(30),
  vehicle_type    VARCHAR(20) DEFAULT 'car',
  raw_api_data    JSONB,
  is_primary      BOOLEAN     NOT NULL DEFAULT false,
  deleted_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Add missing columns for existing databases.
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS country CHAR(2) DEFAULT 'IN';
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS trim VARCHAR(100);
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS vin VARCHAR(25);
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS engine_size VARCHAR(30);
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS body_style VARCHAR(50);
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS transmission VARCHAR(50);
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS drive_type VARCHAR(30);
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS raw_api_data JSONB;

-- Remove legacy strict constraints from initial schema before type updates.
ALTER TABLE vehicles DROP CONSTRAINT IF EXISTS vehicles_vehicle_type_check;
ALTER TABLE vehicles DROP CONSTRAINT IF EXISTS vehicles_fuel_type_check;
ALTER TABLE vehicles DROP CONSTRAINT IF EXISTS vehicles_year_check;
ALTER TABLE vehicles DROP CONSTRAINT IF EXISTS vehicles_brand_not_null;
ALTER TABLE vehicles DROP CONSTRAINT IF EXISTS vehicles_model_not_null;
ALTER TABLE vehicles DROP CONSTRAINT IF EXISTS vehicles_vehicle_type_not_null;

-- Relax and align column types with decoded CarsXE payload shape.
ALTER TABLE vehicles ALTER COLUMN brand TYPE VARCHAR(100);
ALTER TABLE vehicles ALTER COLUMN model TYPE VARCHAR(100);
ALTER TABLE vehicles ALTER COLUMN trim TYPE VARCHAR(100);
ALTER TABLE vehicles ALTER COLUMN year TYPE VARCHAR(10) USING year::text;
ALTER TABLE vehicles ALTER COLUMN fuel_type TYPE VARCHAR(30);
ALTER TABLE vehicles ALTER COLUMN color TYPE VARCHAR(50);
ALTER TABLE vehicles ALTER COLUMN vehicle_type TYPE VARCHAR(20);

ALTER TABLE vehicles ALTER COLUMN brand DROP NOT NULL;
ALTER TABLE vehicles ALTER COLUMN model DROP NOT NULL;
ALTER TABLE vehicles ALTER COLUMN vehicle_type DROP NOT NULL;

-- Make plate and country robust for existing rows before NOT NULL.
UPDATE vehicles
SET registration_no = CONCAT('UNREGISTERED-', LEFT(id::text, 8))
WHERE registration_no IS NULL OR BTRIM(registration_no) = '';

UPDATE vehicles
SET country = 'IN'
WHERE country IS NULL OR BTRIM(country) = '';

UPDATE vehicles
SET vehicle_type = 'car'
WHERE vehicle_type IS NULL OR BTRIM(vehicle_type) = '';

ALTER TABLE vehicles ALTER COLUMN registration_no SET NOT NULL;
ALTER TABLE vehicles ALTER COLUMN country SET NOT NULL;
ALTER TABLE vehicles ALTER COLUMN country SET DEFAULT 'IN';
ALTER TABLE vehicles ALTER COLUMN vehicle_type SET DEFAULT 'car';
ALTER TABLE vehicles ALTER COLUMN is_primary SET DEFAULT false;
ALTER TABLE vehicles ALTER COLUMN is_primary SET NOT NULL;

-- Old schema had global unique(registration_no). Replace with per-user soft-delete aware unique index.
ALTER TABLE vehicles DROP CONSTRAINT IF EXISTS vehicles_registration_no_key;
DROP INDEX IF EXISTS vehicles_registration_no_key;

CREATE UNIQUE INDEX IF NOT EXISTS vehicles_user_plate_uidx
  ON vehicles (user_id, UPPER(registration_no))
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS vehicles_user_id_idx
  ON vehicles (user_id)
  WHERE deleted_at IS NULL;

-- updated_at trigger.
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS vehicles_set_updated_at ON vehicles;
CREATE TRIGGER vehicles_set_updated_at
  BEFORE UPDATE ON vehicles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
