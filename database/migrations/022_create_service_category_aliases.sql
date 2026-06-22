-- 022_create_service_category_aliases.sql
-- DB-driven category mapping with IDs

BEGIN;

CREATE TABLE IF NOT EXISTS service_category_config (
  id               SERIAL PRIMARY KEY,
  category_key     TEXT NOT NULL UNIQUE,
  label            TEXT NOT NULL,
  icon             TEXT NOT NULL DEFAULT '🔧',
  color            TEXT NOT NULL DEFAULT '#3B82F6',
  type             TEXT NOT NULL DEFAULT 'service' CHECK (type IN ('product', 'service')),
  description      TEXT,
  suggested_brands TEXT[] NOT NULL DEFAULT '{}',
  spec_fields      JSONB NOT NULL DEFAULT '[]',
  display_order    INT NOT NULL DEFAULT 0,
  is_active        BOOLEAN NOT NULL DEFAULT true,
  created_at       TIMESTAMPTZ DEFAULT NOW(),
  updated_at       TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO service_category_config (category_key, label, icon, color, type, description, suggested_brands, spec_fields, display_order)
VALUES
  ('general', 'General', '🔧', '#3B82F6', 'service', 'Oil changes, engine work, brakes, suspension, etc.', '{}', '[]', 1),
  ('tyres_wheels', 'Wheels', '🔵', '#10B981', 'product', 'Tyre brands, sizes, fitting charges, alignment',
    ARRAY['Apollo', 'MRF', 'CEAT', 'Bridgestone', 'Michelin', 'JK Tyre', 'TVS', 'Yokohama'],
    '[{"key":"size","label":"Size","placeholder":"e.g. 155/80 R13","required":true},
      {"key":"warranty","label":"Warranty","placeholder":"e.g. 5 years","required":false},
      {"key":"tubeless","label":"Tubeless","type":"boolean","required":false},
      {"key":"fitting_included","label":"Fitting Included","type":"boolean","required":false}]',
    2),
  ('accessories', 'Accessories', '🪄', '#8B5CF6', 'product', 'Car accessories, mats, seat covers, etc.',
    ARRAY['3M', 'Bosch', 'Minda', 'Lumax', 'AutoKit'],
    '[{"key":"compatibility","label":"Compatibility","placeholder":"e.g. Universal","required":false},
      {"key":"material","label":"Material","placeholder":"e.g. Rubber, Leather","required":false},
      {"key":"color","label":"Color","placeholder":"e.g. Black","required":false}]',
    3),
  ('batteries', 'Batteries', '🔋', '#F59E0B', 'product', 'Car/bike batteries by brand, ampere rating, layout',
    ARRAY['Amaron', 'Exide', 'Luminous', 'SF Sonic', 'Tata Green'],
    '[{"key":"ampere","label":"Ampere (Ah)","placeholder":"e.g. 40","required":true},
      {"key":"warranty_months","label":"Warranty (months)","placeholder":"e.g. 72","required":false},
      {"key":"layout","label":"Layout","placeholder":"e.g. Left / Right","required":false},
      {"key":"free_installation","label":"Free Installation","type":"boolean","required":false},
      {"key":"old_battery_price","label":"Old Battery Exchange Price","placeholder":"e.g. 500","required":false}]',
    4),
  ('ac_wiring', 'AC Wiring', '❄️', '#06B6D4', 'service', 'AC servicing, gas refill, wiring and electrical repairs', '{}', '[]', 5),
  ('washer', 'Washer', '🫧', '#6366F1', 'service', 'Car wash, deep cleaning, interior/exterior detailing', '{}', '[]', 6),
  ('dent_paint', 'Dent & Paint', '🎨', '#EC4899', 'service', 'Dent removal, scratch repair, body painting', '{}', '[]', 7)
ON CONFLICT (category_key) DO UPDATE SET
  label = EXCLUDED.label,
  icon = EXCLUDED.icon,
  color = EXCLUDED.color,
  type = EXCLUDED.type,
  description = EXCLUDED.description,
  suggested_brands = EXCLUDED.suggested_brands,
  spec_fields = EXCLUDED.spec_fields,
  display_order = EXCLUDED.display_order,
  is_active = true,
  updated_at = NOW();

CREATE TABLE IF NOT EXISTS service_category_aliases (
  id          BIGSERIAL PRIMARY KEY,
  category_id INT NOT NULL REFERENCES service_category_config(id) ON DELETE CASCADE,
  alias_key   TEXT NOT NULL,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  updated_at  TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (category_id, alias_key)
);

WITH alias_seed(alias_key, category_key) AS (
  VALUES
    ('general', 'general'),
    ('maintenance', 'general'),
    ('brakes', 'general'),
    ('engine', 'general'),
    ('suspension', 'general'),
    ('transmission', 'general'),
    ('lighting', 'general'),
    ('fuel', 'general'),
    ('wheels', 'tyres_wheels'),
    ('tyres_wheels', 'tyres_wheels'),
    ('tyers_wheels', 'tyres_wheels'),
    ('accessories', 'accessories'),
    ('electrical', 'batteries'),
    ('batteries', 'batteries'),
    ('cooling', 'ac_wiring'),
    ('ac_wiring', 'ac_wiring'),
    ('washing', 'washer'),
    ('washer', 'washer'),
    ('body', 'dent_paint'),
    ('dent_paint', 'dent_paint')
)
INSERT INTO service_category_aliases (category_id, alias_key)
SELECT scc.id, alias_seed.alias_key
FROM alias_seed
JOIN service_category_config scc ON scc.category_key = alias_seed.category_key
ON CONFLICT (category_id, alias_key) DO UPDATE SET
  is_active = true,
  updated_at = NOW();

CREATE INDEX IF NOT EXISTS idx_service_category_aliases_alias_key
  ON service_category_aliases(alias_key)
  WHERE is_active = true;

COMMIT;
