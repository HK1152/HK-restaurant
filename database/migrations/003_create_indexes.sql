-- ============================================================
-- MOTNIC DATABASE SCHEMA — Migration 003: Create Indexes
-- ============================================================

-- Users indexes
CREATE INDEX IF NOT EXISTS idx_users_mobile ON users(mobile) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_users_google ON users(google_id) WHERE google_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_active ON users(is_active) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_users_name_search ON users USING gin(name gin_trgm_ops);

-- Sessions indexes
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON user_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_refresh ON user_sessions(refresh_token);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON user_sessions(expires_at);

-- OTP indexes
CREATE INDEX IF NOT EXISTS idx_otp_mobile ON otp_store(mobile);
CREATE INDEX IF NOT EXISTS idx_otp_expires ON otp_store(expires_at);
CREATE INDEX IF NOT EXISTS idx_otp_mobile_purpose ON otp_store(mobile, purpose, is_used);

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

-- Staff indexes
CREATE INDEX IF NOT EXISTS idx_staff_workshop ON staff(workshop_id);

-- Audit logs indexes
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs(actor_id);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);