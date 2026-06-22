-- Add GST fields to vendor accessories and workshop services
ALTER TABLE vendor_accessories
  ADD COLUMN IF NOT EXISTS gst_percent NUMERIC(6,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gst_included BOOLEAN DEFAULT false;

ALTER TABLE workshop_services
  ADD COLUMN IF NOT EXISTS gst_percent NUMERIC(6,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gst_included BOOLEAN DEFAULT false;

-- Note: variants inherit GST from product by default; if variant-level GST needed, add similar columns to vendor_accessory_variants
