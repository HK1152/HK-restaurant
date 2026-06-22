-- ============================================================
-- VENDOR ACCESSORIES SYSTEM (MOTNIC)
-- ============================================================

CREATE TABLE IF NOT EXISTS vendor_accessory_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workshop_id UUID NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  slug VARCHAR(120) NOT NULL,
  description TEXT,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(workshop_id, slug)
);

CREATE TABLE IF NOT EXISTS vendor_accessory_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workshop_id UUID NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  category_id UUID REFERENCES vendor_accessory_categories(id) ON DELETE SET NULL,
  name VARCHAR(150) NOT NULL,
  slug VARCHAR(180) NOT NULL,
  description TEXT,
  vehicle_types TEXT[] DEFAULT '{}',
  compatible_vehicle_models TEXT[] DEFAULT '{}',
  tags TEXT[] DEFAULT '{}',
  media JSONB DEFAULT '{"images":[],"videos":[]}'::jsonb,
  mrp DECIMAL(10,2) NOT NULL CHECK (mrp >= 0),
  selling_price DECIMAL(10,2) NOT NULL CHECK (selling_price >= 0),
  discount_type VARCHAR(10) CHECK (discount_type IN ('percent','flat')),
  discount_value DECIMAL(10,2) DEFAULT 0,
  is_featured BOOLEAN DEFAULT false,
  is_trending BOOLEAN DEFAULT false,
  low_stock_threshold INT DEFAULT 5,
  stock INT NOT NULL DEFAULT 0,
  is_active BOOLEAN DEFAULT true,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(workshop_id, slug)
);

CREATE TABLE IF NOT EXISTS vendor_accessory_variants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES vendor_accessory_products(id) ON DELETE CASCADE,
  sku VARCHAR(80) NOT NULL,
  size VARCHAR(50),
  color VARCHAR(50),
  compatibility JSONB DEFAULT '{}'::jsonb,
  mrp DECIMAL(10,2) NOT NULL,
  selling_price DECIMAL(10,2) NOT NULL,
  stock INT NOT NULL DEFAULT 0,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(product_id, sku)
);

CREATE TABLE IF NOT EXISTS vendor_inventory_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workshop_id UUID NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES vendor_accessory_products(id) ON DELETE CASCADE,
  variant_id UUID REFERENCES vendor_accessory_variants(id) ON DELETE SET NULL,
  movement_type VARCHAR(30) NOT NULL
    CHECK (movement_type IN ('restock','sale','adjustment','order_cancel','manual','damage')),
  quantity INT NOT NULL CHECK (quantity > 0),
  stock_before INT NOT NULL,
  stock_after INT NOT NULL,
  unit_cost DECIMAL(10,2),
  notes TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vendor_product_service_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workshop_id UUID NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES vendor_accessory_products(id) ON DELETE CASCADE,
  variant_id UUID REFERENCES vendor_accessory_variants(id) ON DELETE CASCADE,
  is_mandatory BOOLEAN DEFAULT false,
  recommended_qty INT DEFAULT 1,
  rule_config JSONB DEFAULT '{}'::jsonb,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vendor_accessory_bundles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workshop_id UUID NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  service_id UUID REFERENCES services(id) ON DELETE SET NULL,
  name VARCHAR(150) NOT NULL,
  description TEXT,
  bundle_price DECIMAL(10,2) NOT NULL,
  is_featured BOOLEAN DEFAULT false,
  is_active BOOLEAN DEFAULT true,
  rule_config JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vendor_accessory_bundle_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bundle_id UUID NOT NULL REFERENCES vendor_accessory_bundles(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES vendor_accessory_products(id) ON DELETE CASCADE,
  variant_id UUID REFERENCES vendor_accessory_variants(id) ON DELETE SET NULL,
  quantity INT NOT NULL DEFAULT 1,
  override_price DECIMAL(10,2),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vendor_recommendation_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workshop_id UUID NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  rule_type VARCHAR(40) NOT NULL
    CHECK (rule_type IN ('vehicle_based','history_based','issue_based','frequently_bought_with','manual_override')),
  service_id UUID REFERENCES services(id) ON DELETE SET NULL,
  product_id UUID NOT NULL REFERENCES vendor_accessory_products(id) ON DELETE CASCADE,
  trigger_config JSONB DEFAULT '{}'::jsonb,
  recommendation_config JSONB DEFAULT '{}'::jsonb,
  priority INT DEFAULT 100,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vendor_accessory_promotions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workshop_id UUID NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  name VARCHAR(150) NOT NULL,
  promo_type VARCHAR(20) NOT NULL CHECK (promo_type IN ('percent','flat','combo','limited_time')),
  scope_type VARCHAR(20) NOT NULL CHECK (scope_type IN ('product','bundle','category','order')),
  scope_id UUID,
  min_order_amount DECIMAL(10,2) DEFAULT 0,
  discount_value DECIMAL(10,2) NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  config JSONB DEFAULT '{}'::jsonb,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vendor_accessory_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workshop_id UUID NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
  bundle_id UUID REFERENCES vendor_accessory_bundles(id) ON DELETE SET NULL,
  order_no VARCHAR(30) UNIQUE NOT NULL,
  order_type VARCHAR(30) NOT NULL CHECK (order_type IN ('product_only','product_service')),
  status VARCHAR(30) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','confirmed','packed','out_for_delivery','ready_pickup','installed','completed','cancelled')),
  payment_status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN ('pending','paid','failed','refunded')),
  subtotal_amount DECIMAL(10,2) DEFAULT 0,
  discount_amount DECIMAL(10,2) DEFAULT 0,
  tax_amount DECIMAL(10,2) DEFAULT 0,
  total_amount DECIMAL(10,2) DEFAULT 0,
  delivery_mode VARCHAR(20) DEFAULT 'pickup' CHECK (delivery_mode IN ('pickup','delivery','service_visit')),
  installation_required BOOLEAN DEFAULT false,
  mechanic_staff_id UUID REFERENCES staff(id) ON DELETE SET NULL,
  scheduled_installation_at TIMESTAMPTZ,
  shipping_address TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vendor_accessory_order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES vendor_accessory_orders(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES vendor_accessory_products(id) ON DELETE CASCADE,
  variant_id UUID REFERENCES vendor_accessory_variants(id) ON DELETE SET NULL,
  quantity INT NOT NULL CHECK (quantity > 0),
  unit_price DECIMAL(10,2) NOT NULL,
  mrp DECIMAL(10,2) NOT NULL,
  discount_amount DECIMAL(10,2) DEFAULT 0,
  line_total DECIMAL(10,2) NOT NULL,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vendor_accessory_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id UUID REFERENCES vendor_accessory_order_items(id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES vendor_accessory_products(id) ON DELETE CASCADE,
  rating INT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  review_text TEXT,
  is_verified_purchase BOOLEAN DEFAULT false,
  is_visible BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vendor_accessory_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES vendor_accessory_products(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  answer_text TEXT,
  answered_by_vendor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  answered_at TIMESTAMPTZ,
  is_visible BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vendor_subscription_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workshop_id UUID NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  name VARCHAR(150) NOT NULL,
  product_id UUID NOT NULL REFERENCES vendor_accessory_products(id) ON DELETE CASCADE,
  variant_id UUID REFERENCES vendor_accessory_variants(id) ON DELETE SET NULL,
  interval_days INT NOT NULL,
  price_per_cycle DECIMAL(10,2) NOT NULL,
  reminder_days_before INT DEFAULT 3,
  metadata JSONB DEFAULT '{}'::jsonb,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vendor_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id UUID NOT NULL REFERENCES vendor_subscription_plans(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workshop_id UUID NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  status VARCHAR(20) DEFAULT 'active' CHECK (status IN ('active','paused','cancelled','expired')),
  next_renewal_at TIMESTAMPTZ NOT NULL,
  last_renewal_at TIMESTAMPTZ,
  total_cycles INT DEFAULT 0,
  loyalty_points INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vendor_product_views (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workshop_id UUID NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES vendor_accessory_products(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  session_id VARCHAR(120),
  viewed_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_vendor_accessory_products_workshop ON vendor_accessory_products(workshop_id);
CREATE INDEX IF NOT EXISTS idx_vendor_accessory_products_featured ON vendor_accessory_products(workshop_id, is_featured);
CREATE INDEX IF NOT EXISTS idx_vendor_accessory_products_category ON vendor_accessory_products(category_id);
CREATE INDEX IF NOT EXISTS idx_vendor_accessory_orders_workshop ON vendor_accessory_orders(workshop_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vendor_accessory_orders_status ON vendor_accessory_orders(workshop_id, status);
CREATE INDEX IF NOT EXISTS idx_vendor_inventory_movements_product ON vendor_inventory_movements(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vendor_recommendation_rules_workshop ON vendor_recommendation_rules(workshop_id, is_active, priority);
CREATE INDEX IF NOT EXISTS idx_vendor_reviews_product ON vendor_accessory_reviews(product_id, is_visible);
CREATE INDEX IF NOT EXISTS idx_vendor_questions_product ON vendor_accessory_questions(product_id, is_visible);
CREATE INDEX IF NOT EXISTS idx_vendor_subscriptions_workshop ON vendor_subscriptions(workshop_id, status, next_renewal_at);

DROP TRIGGER IF EXISTS trg_vendor_accessory_categories_updated_at ON vendor_accessory_categories;
CREATE TRIGGER trg_vendor_accessory_categories_updated_at
BEFORE UPDATE ON vendor_accessory_categories
FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS trg_vendor_accessory_products_updated_at ON vendor_accessory_products;
CREATE TRIGGER trg_vendor_accessory_products_updated_at
BEFORE UPDATE ON vendor_accessory_products
FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS trg_vendor_accessory_variants_updated_at ON vendor_accessory_variants;
CREATE TRIGGER trg_vendor_accessory_variants_updated_at
BEFORE UPDATE ON vendor_accessory_variants
FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS trg_vendor_product_service_links_updated_at ON vendor_product_service_links;
CREATE TRIGGER trg_vendor_product_service_links_updated_at
BEFORE UPDATE ON vendor_product_service_links
FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS trg_vendor_accessory_bundles_updated_at ON vendor_accessory_bundles;
CREATE TRIGGER trg_vendor_accessory_bundles_updated_at
BEFORE UPDATE ON vendor_accessory_bundles
FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS trg_vendor_recommendation_rules_updated_at ON vendor_recommendation_rules;
CREATE TRIGGER trg_vendor_recommendation_rules_updated_at
BEFORE UPDATE ON vendor_recommendation_rules
FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS trg_vendor_accessory_promotions_updated_at ON vendor_accessory_promotions;
CREATE TRIGGER trg_vendor_accessory_promotions_updated_at
BEFORE UPDATE ON vendor_accessory_promotions
FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS trg_vendor_accessory_orders_updated_at ON vendor_accessory_orders;
CREATE TRIGGER trg_vendor_accessory_orders_updated_at
BEFORE UPDATE ON vendor_accessory_orders
FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS trg_vendor_accessory_questions_updated_at ON vendor_accessory_questions;
CREATE TRIGGER trg_vendor_accessory_questions_updated_at
BEFORE UPDATE ON vendor_accessory_questions
FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS trg_vendor_subscription_plans_updated_at ON vendor_subscription_plans;
CREATE TRIGGER trg_vendor_subscription_plans_updated_at
BEFORE UPDATE ON vendor_subscription_plans
FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS trg_vendor_subscriptions_updated_at ON vendor_subscriptions;
CREATE TRIGGER trg_vendor_subscriptions_updated_at
BEFORE UPDATE ON vendor_subscriptions
FOR EACH ROW EXECUTE FUNCTION update_updated_at();
