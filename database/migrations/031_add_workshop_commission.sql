-- 1. Add commission_percentage override to workshops
ALTER TABLE workshops
  ADD COLUMN IF NOT EXISTS commission_percentage DECIMAL(5,2);

-- 2. Add vendor_commission_deducted to bookings and commissions
ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS applied_vendor_commission DECIMAL(10,2) NOT NULL DEFAULT 0;

ALTER TABLE commissions
  ADD COLUMN IF NOT EXISTS vendor_commission_deducted DECIMAL(10,2) NOT NULL DEFAULT 0;
