-- ============================================================
-- MOTNIC DATABASE SCHEMA — Migration 001: Create Tables
-- ============================================================

-- ─── ADMIN USERS ─────────────────────────────────────────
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

-- ─── USERS ───────────────────────────────────────────────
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

-- ─── SESSIONS ────────────────────────────────────────────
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

-- ─── OTP STORE ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS otp_store (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mobile         VARCHAR(15) NOT NULL,
  otp_hash       VARCHAR(200) NOT NULL,
  purpose        VARCHAR(30) NOT NULL DEFAULT 'login' CHECK (purpose IN ('login','register','vendor_reg')),
  attempt_count  INT DEFAULT 0,
  is_used        BOOLEAN DEFAULT false,
  expires_at     TIMESTAMPTZ NOT NULL,
  created_at     TIMESTAMPTZ DEFAULT NOW()
);

-- ─── VEHICLES ────────────────────────────────────────────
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

-- ─── WORKSHOPS ───────────────────────────────────────────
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
  latitude            DECIMAL(10,8) NOT NULL,
  longitude           DECIMAL(11,8) NOT NULL,
  owner_photo         VARCHAR(500),
  workshop_photo      VARCHAR(500),
  vehicle_types       TEXT[] DEFAULT '{}',
  supports_pickup     BOOLEAN DEFAULT false,
  supports_emergency  BOOLEAN DEFAULT false,
  supports_tow        BOOLEAN DEFAULT false,
  workshop_type       VARCHAR(20) DEFAULT 'authorize' CHECK (workshop_type IN ('authorize','local')),
  aadhaar_last4       VARCHAR(4),
  aadhaar_hash        VARCHAR(200),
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

-- ─── SERVICES ────────────────────────────────────────────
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
  price           DECIMAL(10,2) NOT NULL,
  duration_mins   INT,
  is_available    BOOLEAN DEFAULT true,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(workshop_id, service_id)
);

-- ─── COUPONS ─────────────────────────────────────────────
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

-- ─── BOOKINGS ────────────────────────────────────────────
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

-- ─── PAYMENTS ────────────────────────────────────────────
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
  status               VARCHAR(20) DEFAULT 'pending'
                         CHECK (status IN ('pending','captured','failed','refunded')),
  failure_reason       TEXT,
  refund_id            VARCHAR(200),
  refunded_at          TIMESTAMPTZ,
  created_at           TIMESTAMPTZ DEFAULT NOW()
);

-- ─── RATINGS & REVIEWS ───────────────────────────────────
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

-- ─── STAFF ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS staff (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workshop_id  UUID NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  name         VARCHAR(100) NOT NULL,
  mobile       VARCHAR(15),
  role         VARCHAR(50),
  is_active    BOOLEAN DEFAULT true,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

-- ─── AUDIT LOGS ──────────────────────────────────────────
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