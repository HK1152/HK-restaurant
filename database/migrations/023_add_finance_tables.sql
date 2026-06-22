-- ============================================================
-- FINANCE, COD, AND SETTLEMENT TABLES
-- ============================================================

CREATE TABLE IF NOT EXISTS finance_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workshop_id UUID NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  vendor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  source_type VARCHAR(40) NOT NULL,
  source_id TEXT,
  entry_type VARCHAR(20) NOT NULL CHECK (entry_type IN ('incoming', 'outgoing', 'commission', 'refund', 'settlement')),
  amount DECIMAL(10,2) NOT NULL CHECK (amount >= 0),
  currency VARCHAR(5) NOT NULL DEFAULT 'INR',
  payment_mode VARCHAR(30),
  status VARCHAR(20) NOT NULL DEFAULT 'posted' CHECK (status IN ('pending', 'posted', 'reversed', 'settled')),
  reference_no VARCHAR(120),
  notes TEXT,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_finance_ledger_workshop_created
  ON finance_ledger(workshop_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_finance_ledger_source
  ON finance_ledger(source_type, source_id);

CREATE INDEX IF NOT EXISTS idx_finance_ledger_status
  ON finance_ledger(status);

CREATE TABLE IF NOT EXISTS cod_collections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workshop_id UUID NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  collected_amount DECIMAL(10,2) NOT NULL CHECK (collected_amount >= 0),
  collected_by UUID REFERENCES users(id) ON DELETE SET NULL,
  collected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  remitted_at TIMESTAMPTZ,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'collected', 'remitted', 'reconciled')),
  notes TEXT,
  reference_no VARCHAR(120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (booking_id)
);

CREATE INDEX IF NOT EXISTS idx_cod_collections_workshop_status
  ON cod_collections(workshop_id, status, collected_at DESC);

CREATE TABLE IF NOT EXISTS settlement_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workshop_id UUID NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  period_from TIMESTAMPTZ NOT NULL,
  period_to TIMESTAMPTZ NOT NULL,
  gross_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
  outgoing_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
  commission_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
  refund_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
  pending_cod_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
  net_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'approved', 'paid', 'cancelled')),
  payout_method VARCHAR(30),
  payout_reference VARCHAR(120),
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  paid_by UUID REFERENCES users(id) ON DELETE SET NULL,
  paid_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_settlement_batches_workshop_period
  ON settlement_batches(workshop_id, period_from DESC, period_to DESC);

CREATE INDEX IF NOT EXISTS idx_settlement_batches_status
  ON settlement_batches(status);

CREATE TABLE IF NOT EXISTS settlement_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_batch_id UUID NOT NULL REFERENCES settlement_batches(id) ON DELETE CASCADE,
  ledger_id UUID REFERENCES finance_ledger(id) ON DELETE SET NULL,
  source_type VARCHAR(40) NOT NULL,
  source_id TEXT,
  item_type VARCHAR(20) NOT NULL CHECK (item_type IN ('incoming', 'outgoing', 'commission', 'refund', 'cod', 'adjustment')),
  amount DECIMAL(10,2) NOT NULL CHECK (amount >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_settlement_items_batch
  ON settlement_items(settlement_batch_id);

CREATE TABLE IF NOT EXISTS payout_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workshop_id UUID NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  requested_amount DECIMAL(10,2) NOT NULL CHECK (requested_amount >= 0),
  approved_amount DECIMAL(10,2),
  status VARCHAR(20) NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'rejected', 'paid')),
  requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  bank_reference VARCHAR(120),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payout_requests_workshop_status
  ON payout_requests(workshop_id, status, created_at DESC);
