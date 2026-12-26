-- Adds "My kitchen" to a database made with an earlier schema.sql. Keeps all data and is safe to run twice.
CREATE TABLE IF NOT EXISTS kitchen_items (
  user_id       INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ingredient_id INT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  quantity      NUMERIC(10,2) NOT NULL CHECK (quantity > 0),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, ingredient_id)
);
ALTER TABLE meal_plans ADD COLUMN IF NOT EXISTS kitchen JSONB NOT NULL DEFAULT '[]';
ALTER TABLE meal_plans ADD COLUMN IF NOT EXISTS kitchen_used JSONB NOT NULL DEFAULT '[]';
ALTER TABLE meal_plans ADD COLUMN IF NOT EXISTS kitchen_saving NUMERIC(8,3) NOT NULL DEFAULT 0;
ALTER TABLE meal_plans ADD COLUMN IF NOT EXISTS kitchen_taken_at TIMESTAMPTZ;
