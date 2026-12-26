-- EatEase V2 database schema (PostgreSQL 14+)
-- Run: psql "$DATABASE_URL" -f db/schema.sql   (drops and recreates everything)

DROP TABLE IF EXISTS activity_log, favorites, kitchen_items, shopping_list_items, plan_meals, meal_plans,
  shopper_preferences, recipe_ingredients, recipes, products, ingredients, supermarkets, users CASCADE;
DROP TYPE IF EXISTS user_role, store_status, meal_type, animal_type CASCADE;

CREATE TYPE user_role    AS ENUM ('shopper', 'supermarket', 'admin');
CREATE TYPE store_status AS ENUM ('pending', 'active', 'suspended');
CREATE TYPE meal_type    AS ENUM ('breakfast', 'main');
CREATE TYPE animal_type  AS ENUM ('none', 'dairy', 'egg', 'meat', 'fish');

CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  full_name     VARCHAR(100) NOT NULL,
  email         VARCHAR(160) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          user_role NOT NULL DEFAULT 'shopper',
  phone         VARCHAR(30),
  city          VARCHAR(60) NOT NULL DEFAULT 'Amman',
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE supermarkets (
  id         SERIAL PRIMARY KEY,
  owner_id   INT UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  name       VARCHAR(80) NOT NULL,
  branch     VARCHAR(80) NOT NULL,
  city       VARCHAR(60) NOT NULL DEFAULT 'Amman',
  address    VARCHAR(160),
  phone      VARCHAR(30),
  status     store_status NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (name, branch)
);

CREATE TABLE ingredients (
  id            SERIAL PRIMARY KEY,
  name          VARCHAR(80) NOT NULL UNIQUE,
  category      VARCHAR(40) NOT NULL,
  base_unit     VARCHAR(3) NOT NULL CHECK (base_unit IN ('g', 'ml', 'pc')),
  allergens     TEXT[] NOT NULL DEFAULT '{}',
  animal        animal_type NOT NULL DEFAULT 'none',
  substitute_id INT REFERENCES ingredients(id) ON DELETE SET NULL
);

CREATE TABLE products (
  id             SERIAL PRIMARY KEY,
  supermarket_id INT NOT NULL REFERENCES supermarkets(id) ON DELETE CASCADE,
  ingredient_id  INT REFERENCES ingredients(id) ON DELETE SET NULL,
  name           VARCHAR(120) NOT NULL,
  brand          VARCHAR(60),
  category       VARCHAR(40) NOT NULL,
  pack_label     VARCHAR(30) NOT NULL,
  pack_qty       NUMERIC(10,2) NOT NULL CHECK (pack_qty > 0),
  price_jod      NUMERIC(8,3) NOT NULL CHECK (price_jod >= 0),
  stock          INT NOT NULL DEFAULT 0 CHECK (stock >= 0),
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (supermarket_id, name)
);

CREATE TABLE recipes (
  id           SERIAL PRIMARY KEY,
  title        VARCHAR(120) NOT NULL UNIQUE,
  meal_type    meal_type NOT NULL,
  cuisine      VARCHAR(40) NOT NULL DEFAULT 'Jordanian',
  prep_minutes INT NOT NULL CHECK (prep_minutes BETWEEN 1 AND 600),
  servings     INT NOT NULL DEFAULT 4 CHECK (servings BETWEEN 1 AND 20),
  description  TEXT,
  instructions TEXT[] NOT NULL DEFAULT '{}',
  image_url    TEXT,
  source       VARCHAR(20) NOT NULL DEFAULT 'eatease' CHECK (source IN ('eatease', 'themealdb', 'spoonacular')),
  external_id  VARCHAR(40),
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  created_by   INT REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE recipe_ingredients (
  recipe_id     INT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  ingredient_id INT NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
  quantity      NUMERIC(10,2) NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (recipe_id, ingredient_id)
);

CREATE TABLE shopper_preferences (
  user_id                  INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  household_size           INT NOT NULL DEFAULT 2 CHECK (household_size BETWEEN 1 AND 12),
  budget_jod               NUMERIC(8,2) NOT NULL DEFAULT 30 CHECK (budget_jod > 0),
  period_days              INT NOT NULL DEFAULT 7 CHECK (period_days BETWEEN 1 AND 14),
  meals_per_day            INT NOT NULL DEFAULT 2 CHECK (meals_per_day BETWEEN 1 AND 3),
  diet                     VARCHAR(20) NOT NULL DEFAULT 'none' CHECK (diet IN ('none', 'vegetarian', 'vegan', 'pescatarian')),
  allergies                TEXT[] NOT NULL DEFAULT '{}',
  disliked                 TEXT[] NOT NULL DEFAULT '{}',
  max_prep_minutes         INT NOT NULL DEFAULT 90,
  cuisines                 TEXT[] NOT NULL DEFAULT '{}',
  leftovers                BOOLEAN NOT NULL DEFAULT TRUE,
  preferred_supermarket_id INT REFERENCES supermarkets(id) ON DELETE SET NULL,
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE meal_plans (
  id             SERIAL PRIMARY KEY,
  user_id        INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  supermarket_id INT REFERENCES supermarkets(id) ON DELETE SET NULL,
  name           VARCHAR(100) NOT NULL,
  budget_jod     NUMERIC(8,2) NOT NULL,
  period_days    INT NOT NULL,
  household_size INT NOT NULL,
  meals_per_day  INT NOT NULL,
  preferences    JSONB NOT NULL DEFAULT '{}',
  substitutions  JSONB NOT NULL DEFAULT '[]',
  total_cost     NUMERIC(8,3) NOT NULL DEFAULT 0,
  kitchen        JSONB NOT NULL DEFAULT '[]', -- food at home when the plan was made
  kitchen_used   JSONB NOT NULL DEFAULT '[]', -- the part of it these meals use
  kitchen_saving NUMERIC(8,3) NOT NULL DEFAULT 0,
  kitchen_taken_at TIMESTAMPTZ,               -- set once the used food is taken out of the kitchen
  status         VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE plan_meals (
  id          SERIAL PRIMARY KEY,
  plan_id     INT NOT NULL REFERENCES meal_plans(id) ON DELETE CASCADE,
  day_index   INT NOT NULL CHECK (day_index >= 0),
  slot        VARCHAR(10) NOT NULL CHECK (slot IN ('breakfast', 'lunch', 'dinner')),
  recipe_id   INT NOT NULL REFERENCES recipes(id) ON DELETE RESTRICT,
  servings    INT NOT NULL,
  cost_jod    NUMERIC(8,3) NOT NULL DEFAULT 0,
  is_leftover BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (plan_id, day_index, slot)
);

CREATE TABLE shopping_list_items (
  id              SERIAL PRIMARY KEY,
  plan_id         INT NOT NULL REFERENCES meal_plans(id) ON DELETE CASCADE,
  ingredient_id   INT REFERENCES ingredients(id) ON DELETE SET NULL,
  product_id      INT REFERENCES products(id) ON DELETE SET NULL,
  product_name    VARCHAR(120) NOT NULL,
  category        VARCHAR(40) NOT NULL,
  pack_label      VARCHAR(30) NOT NULL,
  quantity_needed NUMERIC(10,2) NOT NULL,
  unit            VARCHAR(3) NOT NULL,
  packs           INT NOT NULL CHECK (packs > 0),
  unit_price      NUMERIC(8,3) NOT NULL,
  line_cost       NUMERIC(8,3) NOT NULL,
  checked         BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE favorites (
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipe_id  INT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, recipe_id)
);

CREATE TABLE kitchen_items (
  user_id       INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ingredient_id INT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  quantity      NUMERIC(10,2) NOT NULL CHECK (quantity > 0),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, ingredient_id)
);

CREATE TABLE activity_log (
  id         SERIAL PRIMARY KEY,
  actor_id   INT REFERENCES users(id) ON DELETE SET NULL,
  action     VARCHAR(60) NOT NULL,
  details    TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_products_store      ON products (supermarket_id);
CREATE INDEX idx_products_ingredient ON products (ingredient_id);
CREATE INDEX idx_plans_user          ON meal_plans (user_id, created_at DESC);
CREATE INDEX idx_plan_meals_plan     ON plan_meals (plan_id);
CREATE INDEX idx_items_plan          ON shopping_list_items (plan_id);
CREATE INDEX idx_activity_created    ON activity_log (created_at DESC);
