-- Migration 027: App reviews for user-side application feedback

CREATE TABLE IF NOT EXISTS app_reviews (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  rating       INT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  review_text  TEXT,
  app_version  VARCHAR(50),
  is_visible   BOOLEAN DEFAULT true,
  created_at   TIMESTAMPTZ DEFAULT NOW(),
  updated_at   TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_reviews_user ON app_reviews(user_id);
CREATE INDEX IF NOT EXISTS idx_app_reviews_visible ON app_reviews(created_at DESC) WHERE is_visible = true;