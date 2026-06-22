
-- ============================================================
-- MOTNIC DATABASE SCHEMA — Complete Setup
-- ============================================================

-- Enable PostGIS (required for location features)
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ============================================================
-- TABLE CREATION
-- ============================================================

-- ADMIN USERS
CREATE TABLE IF NOT EXISTS admin_users (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        VARCHAR(100) NOT NULL,
  email       VARCHAR(150) UNIQUE NOT NULL,
  password    VARCHAR(200) NOT NULL,
  role        VARCHAR(30) NOT NULL DEFAULT 'admin' CHECK (role IN ('admin','super_admin')),
  is_active   BOOLEAN DEFAULT true,
  last_login  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  updated_at  TIMESTAMPTZ DEFAULT NOW()
);

-- USERS
CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mobile        VARCHAR(15) UNIQUE,
  name          VARCHAR(100),
  email         VARCHAR(150),
  profile_photo VARCHAR(500),
  google_id     VARCHAR(200) UNIQUE,
  role          VARCHAR(20) NOT NULL DEFAULT 'user' CHECK (role IN ('user','vendor')),
  is_verified   BOOLEAN DEFAULT false,
  is_active     BOOLEAN DEFAULT true,
  deleted_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  updated_at    TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT users_mobile_or_google CHECK (mobile IS NOT NULL OR google_id IS NOT NULL)
);

-- SESSIONS
CREATE TABLE IF NOT EXISTS user_sessions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role           VARCHAR(20) NOT NULL CHECK (role IN ('user','vendor','admin')),
  refresh_token  TEXT NOT NULL UNIQUE,
  device_info    JSONB,
  ip_address     INET,
  expires_at     TIMESTAMPTZ NOT NULL,
  created_at     TIMESTAMPTZ DEFAULT NOW()
);

-- OTP STORE
CREATE TABLE IF NOT EXISTS otp_store (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mobile         VARCHAR(15) NOT NULL,
  otp            VARCHAR(6),
  otp_hash       VARCHAR(200) NOT NULL,
  purpose        VARCHAR(30) NOT NULL DEFAULT 'login' CHECK (purpose IN ('login','register','vendor_reg','vendor_login')),
  attempt_count  INT DEFAULT 0,
  is_used        BOOLEAN DEFAULT false,
  expires_at     TIMESTAMPTZ NOT NULL,
  created_at     TIMESTAMPTZ DEFAULT NOW()
);

-- VEHICLES
CREATE TABLE IF NOT EXISTS vehicles (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vehicle_type     VARCHAR(30) NOT NULL CHECK (vehicle_type IN ('car','bike','truck','ev','scooter')),
  brand            VARCHAR(80) NOT NULL,
  model            VARCHAR(80) NOT NULL,
  year             INT CHECK (year BETWEEN 1980 AND 2030),
  registration_no  VARCHAR(20) UNIQUE,
  fuel_type        VARCHAR(20) CHECK (fuel_type IN ('petrol','diesel','electric','cng','hybrid')),
  color            VARCHAR(30),
  is_primary       BOOLEAN DEFAULT false,
  deleted_at       TIMESTAMPTZ,
  created_at       TIMESTAMPTZ DEFAULT NOW(),
  updated_at       TIMESTAMPTZ DEFAULT NOW()
);

-- WORKSHOPS
CREATE TABLE IF NOT EXISTS workshops (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id            UUID NOT NULL REFERENCES users(id),
  name                VARCHAR(150) NOT NULL,
  category            VARCHAR(50),
  description         TEXT,
  address             TEXT NOT NULL,
  city                VARCHAR(80),
  state               VARCHAR(80),
  pincode             VARCHAR(10),
  latitude            DECIMAL(10,8),
  longitude           DECIMAL(11,8),
  location            GEOGRAPHY(POINT, 4326),
  owner_photo         VARCHAR(500),
  workshop_photo      VARCHAR(500),
  vehicle_types       TEXT[] DEFAULT '{}',
  supports_pickup     BOOLEAN DEFAULT false,
  supports_emergency  BOOLEAN DEFAULT false,
  supports_tow        BOOLEAN DEFAULT false,
  working_hours_start_time TIME,
  working_hours_close_time TIME,
  leave_day           VARCHAR(15),
  workshop_type       VARCHAR(20) DEFAULT 'authorize' CHECK (workshop_type IN ('authorize','local')),
  aadhaar_last4       VARCHAR(4),
  aadhaar_hash        VARCHAR(200),
  aadhaar_front       VARCHAR(500),
  aadhaar_back        VARCHAR(500),
  aadhaar_verified    BOOLEAN DEFAULT false,
  approval_status     VARCHAR(20) DEFAULT 'pending'
                        CHECK (approval_status IN ('pending','approved','rejected','suspended')),
  rejection_reason    TEXT,
  approved_by         UUID REFERENCES admin_users(id),
  approved_at         TIMESTAMPTZ,
  rating_avg          DECIMAL(3,2) DEFAULT 0.00,
  total_reviews       INT DEFAULT 0,
  is_active           BOOLEAN DEFAULT false,
  deleted_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ DEFAULT NOW(),
  updated_at          TIMESTAMPTZ DEFAULT NOW()
);

-- SERVICES
CREATE TABLE IF NOT EXISTS services (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          VARCHAR(150) NOT NULL,
  slug          VARCHAR(150) UNIQUE NOT NULL,
  category      VARCHAR(80) NOT NULL,
  description   TEXT,
  vehicle_types TEXT[] DEFAULT '{}',
  base_price    DECIMAL(10,2),
  is_active     BOOLEAN DEFAULT true,
  created_by    UUID REFERENCES admin_users(id),
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workshop_services (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workshop_id     UUID NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  service_id      UUID NOT NULL REFERENCES services(id),
  base_price      DECIMAL(10,2),
  selling_price   DECIMAL(10,2),
  discount_price  DECIMAL(10,2),
  discount_percent DECIMAL(6,2),
  price           DECIMAL(10,2) NOT NULL,
  duration_mins   INT,
  is_available    BOOLEAN DEFAULT true,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(workshop_id, service_id)
);

-- COUPONS
CREATE TABLE IF NOT EXISTS coupons (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code            VARCHAR(30) UNIQUE NOT NULL,
  discount_type   VARCHAR(10) NOT NULL CHECK (discount_type IN ('percent','flat')),
  discount_value  DECIMAL(10,2) NOT NULL,
  min_order       DECIMAL(10,2) DEFAULT 0,
  max_discount    DECIMAL(10,2),
  usage_limit     INT,
  used_count      INT DEFAULT 0,
  valid_from      TIMESTAMPTZ,
  valid_until     TIMESTAMPTZ,
  is_active       BOOLEAN DEFAULT true,
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

-- BOOKINGS
CREATE TABLE IF NOT EXISTS bookings (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_no         VARCHAR(25) UNIQUE NOT NULL,
  user_id            UUID NOT NULL REFERENCES users(id),
  vehicle_id         UUID NOT NULL REFERENCES vehicles(id),
  workshop_id        UUID REFERENCES workshops(id),
  service_type       VARCHAR(30) NOT NULL CHECK (service_type IN ('emergency','pickup','self')),
  status             VARCHAR(40) NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending','workshop_assigned','vehicle_picked',
                         'in_progress','service_completed','ready_for_delivery','delivered','cancelled')),
  issue_description  TEXT,
  issue_images       TEXT[],
  pickup_address     TEXT,
  pickup_latitude    DECIMAL(10,8),
  pickup_longitude   DECIMAL(11,8),
  scheduled_at       TIMESTAMPTZ,
  service_total      DECIMAL(10,2) DEFAULT 0,
  pickup_charge      DECIMAL(10,2) DEFAULT 0,
  emergency_charge   DECIMAL(10,2) DEFAULT 0,
  discount_amount    DECIMAL(10,2) DEFAULT 0,
  tax_amount         DECIMAL(10,2) DEFAULT 0,
  total_amount       DECIMAL(10,2) DEFAULT 0,
  coupon_id          UUID REFERENCES coupons(id),
  notes              TEXT,
  cancelled_by       VARCHAR(20),
  cancel_reason      TEXT,
  deleted_at         TIMESTAMPTZ,
  created_at         TIMESTAMPTZ DEFAULT NOW(),
  updated_at         TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS booking_services (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id           UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  service_id           UUID NOT NULL REFERENCES services(id),
  workshop_service_id  UUID REFERENCES workshop_services(id),
  service_name         VARCHAR(150),
  price                DECIMAL(10,2) NOT NULL,
  quantity             INT DEFAULT 1,
  created_at           TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS booking_status_logs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id    UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  status        VARCHAR(40) NOT NULL,
  changed_by    UUID,
  changed_role  VARCHAR(20),
  notes         TEXT,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

-- PAYMENTS
CREATE TABLE IF NOT EXISTS payments (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id           UUID NOT NULL REFERENCES bookings(id),
  user_id              UUID NOT NULL REFERENCES users(id),
  amount               DECIMAL(10,2) NOT NULL,
  currency             VARCHAR(5) DEFAULT 'INR',
  payment_method       VARCHAR(30),
  gateway              VARCHAR(30) DEFAULT 'razorpay',
  gateway_order_id     VARCHAR(200) UNIQUE,
  gateway_payment_id   VARCHAR(200),
  gateway_signature    VARCHAR(500),
  captured_at          TIMESTAMPTZ,
  platform_fee_rate    DECIMAL(5,2) DEFAULT 0,
  platform_fee_amount  DECIMAL(10,2) DEFAULT 0,
  vendor_net_amount    DECIMAL(10,2) DEFAULT 0,
  status               VARCHAR(20) DEFAULT 'pending'
                         CHECK (status IN ('pending','captured','failed','refunded')),
  failure_reason       TEXT,
  refund_id            VARCHAR(200),
  refunded_at          TIMESTAMPTZ,
  created_at           TIMESTAMPTZ DEFAULT NOW()
);

-- RATINGS & REVIEWS
CREATE TABLE IF NOT EXISTS ratings_reviews (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id   UUID UNIQUE NOT NULL REFERENCES bookings(id),
  user_id      UUID NOT NULL REFERENCES users(id),
  workshop_id  UUID NOT NULL REFERENCES workshops(id),
  rating       INT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  review_text  TEXT,
  images       TEXT[],
  is_visible   BOOLEAN DEFAULT true,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

-- APP REVIEWS
CREATE TABLE IF NOT EXISTS app_reviews (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  rating       INT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  review_text  TEXT,
  app_version  VARCHAR(50),
  is_visible   BOOLEAN DEFAULT true,
  created_at   TIMESTAMPTZ DEFAULT NOW(),
  updated_at   TIMESTAMPTZ DEFAULT NOW()
);

-- STAFF
CREATE TABLE IF NOT EXISTS staff (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workshop_id  UUID NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  name         VARCHAR(100) NOT NULL,
  mobile       VARCHAR(15),
  role         VARCHAR(50),
  is_active    BOOLEAN DEFAULT true,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

-- AUDIT LOGS
CREATE TABLE IF NOT EXISTS audit_logs (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id     UUID,
  actor_role   VARCHAR(20),
  action       VARCHAR(80) NOT NULL,
  entity_type  VARCHAR(50),
  entity_id    UUID,
  old_value    JSONB,
  new_value    JSONB,
  ip_address   INET,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- INVOICES + COMPANY COSTS
-- ============================================================

-- Invoices: generated when payment is captured.
CREATE TABLE IF NOT EXISTS invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_no VARCHAR(30) UNIQUE NOT NULL,
  booking_id UUID NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
  payment_id UUID UNIQUE REFERENCES payments(id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES users(id),
  workshop_id UUID REFERENCES workshops(id),

  status VARCHAR(20) NOT NULL DEFAULT 'issued'
    CHECK (status IN ('issued','paid','cancelled','refunded')),

  payment_method VARCHAR(30),
  payment_status VARCHAR(20) DEFAULT 'pending'
    CHECK (payment_status IN ('pending','captured','failed','refunded')),

  currency VARCHAR(5) DEFAULT 'INR',

  service_total DECIMAL(10,2) DEFAULT 0,
  pickup_charge DECIMAL(10,2) DEFAULT 0,
  emergency_charge DECIMAL(10,2) DEFAULT 0,
  discount_amount DECIMAL(10,2) DEFAULT 0,
  tax_amount DECIMAL(10,2) DEFAULT 0,
  subtotal_amount DECIMAL(10,2) DEFAULT 0,
  total_amount DECIMAL(10,2) DEFAULT 0,

  platform_fee_rate DECIMAL(5,2) DEFAULT 0,
  platform_fee_amount DECIMAL(10,2) DEFAULT 0,
  vendor_net_amount DECIMAL(10,2) DEFAULT 0,

  notes TEXT,

  issued_at TIMESTAMPTZ DEFAULT NOW(),
  paid_at TIMESTAMPTZ,

  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS invoice_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  service_id UUID REFERENCES services(id),
  workshop_service_id UUID REFERENCES workshop_services(id),
  description VARCHAR(200),
  unit_price DECIMAL(10,2) NOT NULL DEFAULT 0,
  quantity INT NOT NULL DEFAULT 1,
  line_total DECIMAL(10,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Company costs (company == workshop)
CREATE TABLE IF NOT EXISTS company_costs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  staff_id UUID REFERENCES staff(id) ON DELETE SET NULL,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,

  category VARCHAR(100) NOT NULL,
  description TEXT,
  amount DECIMAL(10,2) NOT NULL CHECK (amount >= 0),
  currency VARCHAR(5) DEFAULT 'INR',

  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

-- ============================================================
-- FUNCTIONS AND TRIGGERS
-- ============================================================

-- UPDATE TIMESTAMP FUNCTION
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- WORKSHOP LOCATION FUNCTION
CREATE OR REPLACE FUNCTION update_workshop_location()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.latitude IS NOT NULL AND NEW.longitude IS NOT NULL THEN
    NEW.location = ST_SetSRID(ST_MakePoint(NEW.longitude, NEW.latitude), 4326)::geography;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Create triggers
DROP TRIGGER IF EXISTS trg_users_updated_at ON users;
CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS trg_vehicles_updated_at ON vehicles;
CREATE TRIGGER trg_vehicles_updated_at BEFORE UPDATE ON vehicles FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS trg_workshops_updated_at ON workshops;
CREATE TRIGGER trg_workshops_updated_at BEFORE UPDATE ON workshops FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS trg_workshops_location ON workshops;
CREATE TRIGGER trg_workshops_location
  BEFORE INSERT OR UPDATE OF latitude, longitude ON workshops
  FOR EACH ROW
  EXECUTE FUNCTION update_workshop_location();

DROP TRIGGER IF EXISTS trg_bookings_updated_at ON bookings;
CREATE TRIGGER trg_bookings_updated_at BEFORE UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ============================================================
-- INDEXES
-- ============================================================

-- OTP indexes
CREATE INDEX IF NOT EXISTS idx_otp_mobile ON otp_store(mobile);
CREATE INDEX IF NOT EXISTS idx_otp_expires ON otp_store(expires_at);
CREATE INDEX IF NOT EXISTS idx_otp_mobile_purpose ON otp_store(mobile, purpose, is_used);

-- Users indexes
CREATE INDEX IF NOT EXISTS idx_users_mobile ON users(mobile) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_users_google ON users(google_id) WHERE google_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_active ON users(is_active) WHERE deleted_at IS NULL;

-- Sessions indexes
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON user_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_refresh ON user_sessions(refresh_token);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON user_sessions(expires_at);

-- Vehicles indexes
CREATE INDEX IF NOT EXISTS idx_vehicles_user ON vehicles(user_id) WHERE deleted_at IS NULL;

-- Workshops indexes
CREATE INDEX IF NOT EXISTS idx_workshops_location ON workshops USING GIST(location);
CREATE INDEX IF NOT EXISTS idx_workshops_status ON workshops(approval_status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_workshops_owner ON workshops(owner_id);
CREATE INDEX IF NOT EXISTS idx_workshops_active ON workshops(is_active, approval_status) WHERE deleted_at IS NULL;

-- Services indexes
CREATE INDEX IF NOT EXISTS idx_services_category ON services(category);
CREATE INDEX IF NOT EXISTS idx_services_slug ON services(slug);
CREATE INDEX IF NOT EXISTS idx_ws_workshop ON workshop_services(workshop_id);
CREATE INDEX IF NOT EXISTS idx_ws_service ON workshop_services(service_id);

-- Coupons indexes
CREATE INDEX IF NOT EXISTS idx_coupons_code ON coupons(code);

-- Bookings indexes
CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_workshop ON bookings(workshop_id);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);
CREATE INDEX IF NOT EXISTS idx_bookings_no ON bookings(booking_no);
CREATE INDEX IF NOT EXISTS idx_bookings_user_status ON bookings(user_id, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_bookings_workshop_status ON bookings(workshop_id, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_bookings_created ON bookings(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_booking_services_booking ON booking_services(booking_id);
CREATE INDEX IF NOT EXISTS idx_status_logs_booking ON booking_status_logs(booking_id);

-- Payments indexes
CREATE INDEX IF NOT EXISTS idx_payments_booking ON payments(booking_id);
CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id);
CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(gateway_order_id);

-- Reviews indexes
CREATE INDEX IF NOT EXISTS idx_reviews_workshop ON ratings_reviews(workshop_id) WHERE is_visible = true;
CREATE INDEX IF NOT EXISTS idx_reviews_user ON ratings_reviews(user_id);
CREATE INDEX IF NOT EXISTS idx_app_reviews_user ON app_reviews(user_id);
CREATE INDEX IF NOT EXISTS idx_app_reviews_visible ON app_reviews(created_at DESC) WHERE is_visible = true;

-- Staff indexes
CREATE INDEX IF NOT EXISTS idx_staff_workshop ON staff(workshop_id);

-- Audit logs indexes
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs(actor_id);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);

-- Invoices indexes
CREATE INDEX IF NOT EXISTS idx_invoices_user ON invoices(user_id);
CREATE INDEX IF NOT EXISTS idx_invoices_workshop ON invoices(workshop_id);
CREATE INDEX IF NOT EXISTS idx_invoices_created_at ON invoices(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON invoice_items(invoice_id);

-- Company costs indexes
CREATE INDEX IF NOT EXISTS idx_company_costs_company ON company_costs(company_id);
CREATE INDEX IF NOT EXISTS idx_company_costs_created_at ON company_costs(created_at DESC);

-- ============================================================
-- AUTOMATIC SEED DATA
-- ============================================================

-- Seed Professional Services (Global Services Available to All Workshops)
INSERT INTO services (name, slug, category, description, vehicle_types, base_price, is_active)
VALUES
  ('Oil Change', 'oil-change', 'maintenance', 'Regular engine oil and filter replacement', '{car,bike,truck,ev,scooter}', 499.00, true),
  ('Tire Replacement', 'tire-replacement', 'wheels', 'Replace worn out or damaged tires', '{car,bike,truck,ev}', 599.00, true),
  ('Brake Service', 'brake-service', 'brakes', 'Brake pad replacement and rotor service', '{car,truck,bike}', 799.00, true),
  ('Engine Tune-up', 'engine-tune-up', 'engine', 'Complete engine diagnostic and maintenance', '{car,bike,truck}', 1299.00, true),
  ('Battery Replacement', 'battery-replacement', 'electrical', 'Car/bike battery replacement with warranty', '{car,bike,truck,ev}', 1999.00, true),
  ('Air Conditioning Service', 'ac-service', 'cooling', 'AC gas filling and system maintenance', '{car,truck}', 1499.00, true),
  ('Windshield Replacement', 'windshield-replacement', 'body', 'Complete windshield replacement service', '{car,truck}', 3999.00, true),
  ('Suspension Service', 'suspension-service', 'suspension', 'Suspension repairs and replacements', '{car,truck}', 1799.00, true),
  ('Transmission Service', 'transmission-service', 'transmission', 'Transmission fluid change and service', '{car,truck}', 2499.00, true),
  ('Water Wash', 'water-wash', 'washing', 'Complete exterior and engine wash', '{car,bike,truck,scooter}', 299.00, true),
  ('Bike Oil Change', 'bike-oil-change', 'maintenance', 'Two-wheeler oil and filter change', '{bike,scooter}', 349.00, true),
  ('General Service', 'general-service', 'general', 'Periodic maintenance and inspection', '{car,bike,truck,ev,scooter}', 999.00, true),
  ('Wheel Alignment', 'wheel-alignment', 'wheels', 'Wheel alignment and balancing', '{car,truck}', 899.00, true),
  ('Radiator Service', 'radiator-service', 'cooling', 'Radiator flush and repair', '{car,truck,bike}', 1199.00, true),
  ('Headlight Replacement', 'headlight-replacement', 'lighting', 'Headlight bulb and lens replacement', '{car,bike,truck}', 499.00, true),
  ('Spark Plug Replacement', 'spark-plug-replacement', 'engine', 'Spark plug change for optimal performance', '{car,bike,truck}', 399.00, true),
  ('Air Filter Replacement', 'air-filter-replacement', 'engine', 'Engine air filter replacement', '{car,bike,truck,scooter}', 299.00, true),
  ('Fuel Filter Replacement', 'fuel-filter-replacement', 'fuel', 'Fuel filter replacement', '{car,truck,bike}', 399.00, true),
  ('Clutch Replacement', 'clutch-replacement', 'transmission', 'Clutch plate and bearing replacement', '{car,bike,truck}', 2199.00, true),
  ('Brake Fluid Top-up', 'brake-fluid-topup', 'brakes', 'Brake fluid level check and refill', '{car,bike,truck}', 199.00, true)
ON CONFLICT (slug) DO NOTHING;

-- Seed Default Coupons
INSERT INTO coupons (code, discount_type, discount_value, min_order, max_discount, usage_limit, valid_until, is_active)
VALUES
  ('WELCOME50', 'percent', 50.00, 500.00, 200.00, 1000, NOW() + INTERVAL '90 days', true),
  ('FLAT100', 'flat', 100.00, 300.00, NULL, 500, NOW() + INTERVAL '30 days', true),
  ('SAVE500', 'flat', 500.00, 2000.00, NULL, 200, NOW() + INTERVAL '60 days', true),
  ('MONSOON20', 'percent', 20.00, 800.00, 150.00, 500, NOW() + INTERVAL '45 days', true)
ON CONFLICT (code) DO NOTHING;

-- ============================================================
-- MANUAL INVOICES (Custom Bills)
-- ============================================================
CREATE TABLE IF NOT EXISTS manual_invoices (
  invoice_no VARCHAR(30) PRIMARY KEY,
  invoice_date DATE NOT NULL,
  
  customer_name VARCHAR(150),
  customer_phone VARCHAR(20),
  customer_address TEXT,
  customer_pin VARCHAR(10),
  customer_pan VARCHAR(20),
  customer_gstin VARCHAR(30),
  place_of_supply VARCHAR(100),
  
  shipping_name VARCHAR(150),
  shipping_address TEXT,
  
  subtotal_amount DECIMAL(10,2) DEFAULT 0,
  discount_amount DECIMAL(10,2) DEFAULT 0,
  taxable_amount DECIMAL(10,2) DEFAULT 0,
  cgst_rate DECIMAL(5,2) DEFAULT 0,
  cgst_amount DECIMAL(10,2) DEFAULT 0,
  sgst_rate DECIMAL(5,2) DEFAULT 0,
  sgst_amount DECIMAL(10,2) DEFAULT 0,
  grand_total DECIMAL(10,2) DEFAULT 0,
  
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  hsn_type VARCHAR(10) DEFAULT 'SAC',
  remark TEXT,
  
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
