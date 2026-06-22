-- ============================================================
-- Job completion lock + commission tracking + vendor settlement
-- ============================================================

-- Job completion lock fields (final amount is frozen after completion)
ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS final_amount DECIMAL(10,2),
  ADD COLUMN IF NOT EXISTS completion_time TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS final_amount_locked_at TIMESTAMPTZ;

-- Razorpay linked account (vendor) + vendor commission flag (optional)
ALTER TABLE workshops
  ADD COLUMN IF NOT EXISTS razorpay_account_id VARCHAR(120),
  ADD COLUMN IF NOT EXISTS commission_blocked BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS commission_blocked_reason TEXT;

-- Admin-stored commission percentage (singleton row)
CREATE TABLE IF NOT EXISTS platform_commission_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  commission_percentage DECIMAL(5,2) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO platform_commission_settings (id, commission_percentage)
VALUES (1, 0)
ON CONFLICT (id)
DO NOTHING;

-- Extend payments to store payment/commission tracking metadata
ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS payment_type VARCHAR(10)
    CHECK (payment_type IN ('ONLINE', 'COD')) DEFAULT 'ONLINE',
  ADD COLUMN IF NOT EXISTS payment_status VARCHAR(20)
    CHECK (payment_status IN ('PENDING', 'SUCCESS', 'FAILED')) DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS commission_status VARCHAR(20)
    CHECK (commission_status IN ('PAID', 'UNPAID')) DEFAULT 'UNPAID',
  ADD COLUMN IF NOT EXISTS transaction_id VARCHAR(200),
  ADD COLUMN IF NOT EXISTS gateway_response JSONB DEFAULT '{}'::jsonb;

-- Per-job commission tracking (core financial entity)
CREATE TABLE IF NOT EXISTS commissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID UNIQUE NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  vendor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  total_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
  commission_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
  vendor_earning_amount DECIMAL(10,2) NOT NULL DEFAULT 0,

  -- Filled when payment is created/confirmed
  payment_type VARCHAR(10) CHECK (payment_type IN ('ONLINE', 'COD')),
  commission_status VARCHAR(20) NOT NULL DEFAULT 'UNPAID'
    CHECK (commission_status IN ('PAID', 'UNPAID')),

  -- Used for partial vendor payments (optional, but supports accurate mapping)
  paid_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
  paid_at TIMESTAMPTZ,

  commission_created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- updated_at helper for commissions
DROP TRIGGER IF EXISTS trg_commissions_updated_at ON commissions;
CREATE TRIGGER trg_commissions_updated_at
  BEFORE UPDATE ON commissions
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at();

CREATE INDEX IF NOT EXISTS idx_commissions_vendor_status_created
  ON commissions (vendor_id, commission_status, commission_created_at DESC);

-- Vendor settlement tracking (no wallet/balance logic)
CREATE TABLE IF NOT EXISTS vendor_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount_paid DECIMAL(10,2) NOT NULL CHECK (amount_paid >= 0),
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reference_no VARCHAR(120),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_vendor_payments_updated_at ON vendor_payments;
CREATE TRIGGER trg_vendor_payments_updated_at
  BEFORE UPDATE ON vendor_payments
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at();

CREATE INDEX IF NOT EXISTS idx_vendor_payments_vendor_paid_at
  ON vendor_payments (vendor_id, paid_at DESC);

-- Allocation mapping between a vendor payment and unpaid commissions
CREATE TABLE IF NOT EXISTS vendor_payment_commission_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_payment_id UUID NOT NULL REFERENCES vendor_payments(id) ON DELETE CASCADE,
  commission_id UUID NOT NULL REFERENCES commissions(id) ON DELETE CASCADE,
  allocated_amount DECIMAL(10,2) NOT NULL CHECK (allocated_amount >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (vendor_payment_id, commission_id)
);

CREATE INDEX IF NOT EXISTS idx_vendor_payment_commission_allocations_commission
  ON vendor_payment_commission_allocations (commission_id);

