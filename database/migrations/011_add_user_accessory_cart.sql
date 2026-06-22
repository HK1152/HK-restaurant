-- ============================================================
-- USER ACCESSORY CART (MOTNIC)
-- ============================================================

CREATE TABLE IF NOT EXISTS user_accessory_cart_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workshop_id UUID NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES vendor_accessory_products(id) ON DELETE CASCADE,
  variant_id UUID REFERENCES vendor_accessory_variants(id) ON DELETE SET NULL,
  quantity INT NOT NULL CHECK (quantity > 0),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_accessory_cart_user ON user_accessory_cart_items(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_accessory_cart_workshop ON user_accessory_cart_items(workshop_id);
CREATE INDEX IF NOT EXISTS idx_user_accessory_cart_product ON user_accessory_cart_items(product_id);

DROP TRIGGER IF EXISTS trg_user_accessory_cart_items_updated_at ON user_accessory_cart_items;
CREATE TRIGGER trg_user_accessory_cart_items_updated_at
BEFORE UPDATE ON user_accessory_cart_items
FOR EACH ROW EXECUTE FUNCTION update_updated_at();
