-- Add working hours and leave day to workshops

ALTER TABLE workshops
  ADD COLUMN IF NOT EXISTS working_hours_start_time TIME,
  ADD COLUMN IF NOT EXISTS working_hours_close_time TIME,
  ADD COLUMN IF NOT EXISTS leave_day VARCHAR(15);
