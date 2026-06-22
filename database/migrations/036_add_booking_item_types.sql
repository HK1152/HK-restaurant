-- Add unified booking type and polymorphic line-item fields

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS booking_type VARCHAR(20) NOT NULL DEFAULT 'service'
    CHECK (booking_type IN ('service', 'accessory'));

ALTER TABLE booking_services
  ADD COLUMN IF NOT EXISTS item_type VARCHAR(20) NOT NULL DEFAULT 'service'
    CHECK (item_type IN ('service', 'accessory')),
  ADD COLUMN IF NOT EXISTS workshop_product_id UUID,
  ADD COLUMN IF NOT EXISTS product_id UUID,
  ADD COLUMN IF NOT EXISTS item_name VARCHAR(200),
  ADD COLUMN IF NOT EXISTS category VARCHAR(100),
  ADD COLUMN IF NOT EXISTS brand VARCHAR(100),
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS image_url TEXT,
  ADD COLUMN IF NOT EXISTS specs JSONB,
  ADD COLUMN IF NOT EXISTS original_price DECIMAL(10,2),
  ADD COLUMN IF NOT EXISTS gst_percent DECIMAL(6,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gst_included BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS tax_amount DECIMAL(10,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS line_total DECIMAL(10,2) DEFAULT 0;
