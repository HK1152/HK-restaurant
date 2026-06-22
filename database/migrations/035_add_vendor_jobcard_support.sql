-- ============================================================
-- Migration 035: Vendor job-card completion support
-- ============================================================

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS work_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS work_completed_at TIMESTAMPTZ;

ALTER TABLE bookings
  DROP CONSTRAINT IF EXISTS bookings_status_check;

ALTER TABLE bookings
  ADD CONSTRAINT bookings_status_check
  CHECK (status IN (
    'pending',
    'workshop_assigned',
    'vehicle_picked',
    'in_progress',
    'work_completed',
    'payment_pending',
    'service_completed',
    'ready_for_delivery',
    'delivered',
    'cancelled'
  ));

