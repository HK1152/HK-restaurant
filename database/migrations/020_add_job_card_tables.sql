CREATE TABLE IF NOT EXISTS booking_staff_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (booking_id, staff_id)
);

CREATE INDEX IF NOT EXISTS idx_booking_staff_assignments_booking
  ON booking_staff_assignments(booking_id);

CREATE INDEX IF NOT EXISTS idx_booking_staff_assignments_staff
  ON booking_staff_assignments(staff_id);

CREATE TABLE IF NOT EXISTS booking_job_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  media_type VARCHAR(20) NOT NULL CHECK (media_type IN ('before', 'after')),
  media_urls TEXT[] NOT NULL,
  caption TEXT,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_booking_job_media_booking
  ON booking_job_media(booking_id);

CREATE INDEX IF NOT EXISTS idx_booking_job_media_type
  ON booking_job_media(media_type);
