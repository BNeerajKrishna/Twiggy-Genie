-- Plain English: this file describes every table in the database, like the
-- column headings of a set of spreadsheets. Running it twice is safe
-- ("IF NOT EXISTS"), so `npm run db:setup` can be repeated.

-- People who use Twiggy. Eval users (made by POST /api/eval/token) have no
-- email or password: they can only use their bearer token.
CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT UNIQUE,
  password_hash TEXT,
  name          TEXT NOT NULL,
  address       TEXT NOT NULL,
  city          TEXT NOT NULL,
  lat           DOUBLE PRECISION NOT NULL,
  lng           DOUBLE PRECISION NOT NULL,
  diet          TEXT NOT NULL CHECK (diet IN ('veg', 'jain', 'eggetarian', 'nonveg')),
  allergens     TEXT[] NOT NULL DEFAULT '{}',
  budget        INTEGER NOT NULL CHECK (budget > 0),
  is_eval       BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Bearer tokens for MCP clients (Claude Desktop, Cursor, eval tests).
-- Only a SHA-256 hash is stored, never the token itself.
CREATE TABLE IF NOT EXISTS api_tokens (
  token_hash   TEXT PRIMARY KEY,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label        TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS api_tokens_user_idx ON api_tokens (user_id);

-- The dataset: 120 restaurants and 3,000 dishes, ids kept exactly as given.
CREATE TABLE IF NOT EXISTS restaurants (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  city        TEXT NOT NULL,
  cuisine     TEXT NOT NULL,
  description TEXT NOT NULL,
  lat         DOUBLE PRECISION NOT NULL,
  lng         DOUBLE PRECISION NOT NULL,
  rating      REAL NOT NULL,
  open_hours  TEXT NOT NULL,
  is_open     BOOLEAN NOT NULL,
  price_band  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS dishes (
  id            TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  name          TEXT NOT NULL,
  veg_type      TEXT NOT NULL CHECK (veg_type IN ('veg', 'egg', 'nonveg')),
  jain_friendly BOOLEAN NOT NULL,
  spice_level   INTEGER NOT NULL,
  allergens     TEXT[] NOT NULL DEFAULT '{}',
  price         INTEGER NOT NULL,
  prep_minutes  INTEGER NOT NULL,
  rating        REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS dishes_restaurant_idx ON dishes (restaurant_id);

-- Each user's cart: one row per dish. A cart only ever holds dishes from one
-- restaurant (checked in code).
CREATE TABLE IF NOT EXISTS cart_items (
  user_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dish_id  TEXT NOT NULL REFERENCES dishes(id),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, dish_id)
);

-- A preview is a snapshot of the cart the user was shown. Its id is the
-- "confirmation id" that place_order requires. It expires, works only once,
-- and only for the same user and the same unchanged cart.
CREATE TABLE IF NOT EXISTS order_previews (
  id                   TEXT PRIMARY KEY,
  user_id              UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id        TEXT NOT NULL REFERENCES restaurants(id),
  cart_fingerprint     TEXT NOT NULL,
  items                JSONB NOT NULL,
  total                INTEGER NOT NULL,
  prep_minutes         INTEGER NOT NULL,
  travel_minutes       INTEGER NOT NULL,
  needs_reconfirmation BOOLEAN NOT NULL,
  expires_at           TIMESTAMPTZ NOT NULL,
  used_at              TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_previews_user_idx ON order_previews (user_id);

-- Placed orders. The status timeline is fixed when the order is placed (the
-- simulator), so the current status is just "the latest time that has passed".
-- preview_id is UNIQUE, so one confirmation id can never create two orders.
CREATE TABLE IF NOT EXISTS orders (
  id                   TEXT PRIMARY KEY,
  user_id              UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  preview_id           TEXT NOT NULL UNIQUE REFERENCES order_previews(id),
  restaurant_id        TEXT NOT NULL REFERENCES restaurants(id),
  items                JSONB NOT NULL,
  total                INTEGER NOT NULL,
  delivery_address     TEXT NOT NULL,
  eta_minutes          INTEGER NOT NULL,
  placed_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  accepted_at          TIMESTAMPTZ NOT NULL,
  preparing_at         TIMESTAMPTZ NOT NULL,
  out_for_delivery_at  TIMESTAMPTZ NOT NULL,
  delivered_at         TIMESTAMPTZ NOT NULL,
  cancelled_at         TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS orders_user_idx ON orders (user_id, placed_at DESC);
