-- Job card support for booking-linked workflow
-- Safe to run multiple times

CREATE TABLE IF NOT EXISTS booking_complaints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  complaint TEXT NOT NULL,
  workshop_finding TEXT,
  action TEXT NOT NULL DEFAULT 'addressed_now',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_booking_complaints_booking
  ON booking_complaints(booking_id);

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS advisor_name TEXT,
  ADD COLUMN IF NOT EXISTS supervisor_name TEXT,
  ADD COLUMN IF NOT EXISTS delivery_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS customer_type TEXT DEFAULT 'own',
  ADD COLUMN IF NOT EXISTS chassis_no TEXT,
  ADD COLUMN IF NOT EXISTS engine_no TEXT,
  ADD COLUMN IF NOT EXISTS km_driven NUMERIC;
