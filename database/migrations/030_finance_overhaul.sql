-- 1. Add Bank Account details to Workshops
ALTER TABLE workshops
  ADD COLUMN IF NOT EXISTS bank_account_name VARCHAR(150),
  ADD COLUMN IF NOT EXISTS bank_account_no VARCHAR(50),
  ADD COLUMN IF NOT EXISTS bank_ifsc_code VARCHAR(20),
  ADD COLUMN IF NOT EXISTS bank_name VARCHAR(100);

-- Note: We won't drop razorpay_account_id yet just in case we need rollback, but we will ignore it.

-- 2. Create Dynamic Charges table for Admin
CREATE TABLE IF NOT EXISTS admin_dynamic_charges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(100) NOT NULL, -- e.g., "Monsoon Charge", "Night Shift Surcharge"
  charge_type VARCHAR(20) NOT NULL CHECK (charge_type IN ('flat', 'percentage')),
  amount DECIMAL(10,2) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Extend platform_commission_settings with Platform Fee and GST settings
ALTER TABLE platform_commission_settings
  ADD COLUMN IF NOT EXISTS platform_fee_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS platform_fee_type VARCHAR(20) NOT NULL DEFAULT 'flat' CHECK (platform_fee_type IN ('flat', 'percentage')),
  ADD COLUMN IF NOT EXISTS platform_gst_percent DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS vendor_gst_percent DECIMAL(5,2) NOT NULL DEFAULT 0;

-- 4. Extend bookings to capture applied fees at the time of booking
ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS applied_platform_fee DECIMAL(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS applied_dynamic_charges JSONB DEFAULT '[]'::jsonb, -- Store snapshot of charges applied
  ADD COLUMN IF NOT EXISTS total_dynamic_charges DECIMAL(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS applied_gst_amount DECIMAL(10,2) NOT NULL DEFAULT 0;

-- 5. Extend commissions to split out exactly who owes what
ALTER TABLE commissions
  ADD COLUMN IF NOT EXISTS platform_fee_deducted DECIMAL(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS dynamic_charges_deducted DECIMAL(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS platform_gst_deducted DECIMAL(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS net_admin_owes_vendor DECIMAL(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS net_vendor_owes_admin DECIMAL(10,2) NOT NULL DEFAULT 0;
