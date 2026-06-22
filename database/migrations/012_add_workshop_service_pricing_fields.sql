-- Workshop-owned pricing fields for services
ALTER TABLE workshop_services
  ADD COLUMN IF NOT EXISTS base_price DECIMAL(10,2),
  ADD COLUMN IF NOT EXISTS selling_price DECIMAL(10,2),
  ADD COLUMN IF NOT EXISTS discount_price DECIMAL(10,2),
  ADD COLUMN IF NOT EXISTS discount_percent DECIMAL(6,2);

-- Backfill from existing price column for old data
UPDATE workshop_services
SET
  selling_price = COALESCE(selling_price, price),
  discount_price = COALESCE(discount_price, price),
  base_price = COALESCE(base_price, price),
  discount_percent = COALESCE(discount_percent, 0)
WHERE selling_price IS NULL
   OR discount_price IS NULL
   OR base_price IS NULL
   OR discount_percent IS NULL;
