-- ============================================================
-- COMPANY COSTS FK FIX (company_id -> users)
-- ============================================================

-- The initial 008 migration created company_costs.company_id as FK to workshops.
-- This migration updates it to FK to users (vendor business account).

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.table_constraints
    WHERE constraint_name = 'company_costs_company_id_fkey'
  ) THEN
    ALTER TABLE company_costs
      DROP CONSTRAINT company_costs_company_id_fkey;
  END IF;
END $$;

ALTER TABLE company_costs
  ADD CONSTRAINT company_costs_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES users(id) ON DELETE CASCADE;

