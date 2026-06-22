-- ============================================================
-- PAYMENT + INVOICE FINANCE BREAKDOWN
-- ============================================================

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS captured_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS platform_fee_rate DECIMAL(5,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS platform_fee_amount DECIMAL(10,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS vendor_net_amount DECIMAL(10,2) DEFAULT 0;

ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS payment_method VARCHAR(30),
  ADD COLUMN IF NOT EXISTS payment_status VARCHAR(20) DEFAULT 'pending'
    CHECK (payment_status IN ('pending', 'captured', 'failed', 'refunded')),
  ADD COLUMN IF NOT EXISTS platform_fee_rate DECIMAL(5,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS platform_fee_amount DECIMAL(10,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS vendor_net_amount DECIMAL(10,2) DEFAULT 0;
