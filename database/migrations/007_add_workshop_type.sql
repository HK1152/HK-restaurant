-- ============================================================
-- MOTNIC DATABASE SCHEMA — Migration 007: Add workshop_type to workshops
-- ============================================================

ALTER TABLE workshops
ADD COLUMN IF NOT EXISTS workshop_type VARCHAR(20) NOT NULL DEFAULT 'authorize'
  CHECK (workshop_type IN ('authorize', 'local'));
