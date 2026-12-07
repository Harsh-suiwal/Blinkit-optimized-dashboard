-- =========================================================
-- Blinkit Dashboard – Supabase schema
-- Run this in Supabase SQL Editor (Dashboard → SQL → New query)
-- =========================================================

-- 1. Admin users table (for login)
CREATE TABLE IF NOT EXISTS admin_users (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  email       TEXT UNIQUE NOT NULL,
  password    TEXT NOT NULL,           -- bcrypt hash
  role        TEXT NOT NULL DEFAULT 'viewer',   -- 'admin' | 'viewer'
  created_at  TIMESTAMPTZ DEFAULT now()
);

-- 2. Inventory products (replaces data/latest.json → rows[])
CREATE TABLE IF NOT EXISTS inventory_products (
  id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  upload_date         DATE NOT NULL,
  file_name           TEXT,
  item_id             TEXT NOT NULL,
  product_name        TEXT NOT NULL,
  brand_name          TEXT,
  warehouse_id        TEXT NOT NULL,
  warehouse_name      TEXT NOT NULL,
  total_stock_available INTEGER DEFAULT 0,
  units_sold_7        INTEGER DEFAULT 0,
  units_sold_15       INTEGER DEFAULT 0,
  units_sold_30       INTEGER DEFAULT 0,
  units_sold_45       INTEGER,          -- nullable – may not have history
  units_sold_60       INTEGER,          -- nullable
  incoming_inventory  INTEGER DEFAULT 0,
  stock_status        TEXT DEFAULT 'ok', -- 'ok' | 'low' | 'out'
  created_at          TIMESTAMPTZ DEFAULT now()
);

-- 3. Snapshot history (replaces data/history.json)
CREATE TABLE IF NOT EXISTS snapshot_history (
  id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  snapshot_date       DATE NOT NULL,
  item_id             TEXT NOT NULL,
  warehouse_id        TEXT NOT NULL,
  product_name        TEXT,
  warehouse_name      TEXT,
  total_stock_available INTEGER DEFAULT 0,
  incoming_inventory  INTEGER DEFAULT 0,
  units_sold_7        INTEGER DEFAULT 0,
  units_sold_15       INTEGER DEFAULT 0,
  units_sold_30       INTEGER DEFAULT 0,
  created_at          TIMESTAMPTZ DEFAULT now(),

  UNIQUE (snapshot_date, item_id, warehouse_id)
);

-- 4. Upload metadata (tracks latest upload info)
CREATE TABLE IF NOT EXISTS upload_meta (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  upload_date DATE NOT NULL,
  file_name   TEXT,
  row_count   INTEGER DEFAULT 0,
  uploaded_by UUID REFERENCES admin_users(id),
  created_at  TIMESTAMPTZ DEFAULT now()
);

-- Index for fast lookups
CREATE INDEX IF NOT EXISTS idx_inventory_upload_date ON inventory_products (upload_date);
CREATE INDEX IF NOT EXISTS idx_snapshot_item_wh      ON snapshot_history (item_id, warehouse_id, snapshot_date);
CREATE INDEX IF NOT EXISTS idx_snapshot_date         ON snapshot_history (snapshot_date);

-- 5. Key-value store for report data (one JSON document per key, see store/kv.js)
CREATE TABLE IF NOT EXISTS kv_store (
  key         TEXT PRIMARY KEY,
  value       JSONB NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- No policies: only the server's service-role key (which bypasses RLS) can read or write.
ALTER TABLE kv_store ENABLE ROW LEVEL SECURITY;

-- 6. Brand notes: remarks and urgent items per brand (Overview page). Existing installs: run db/brand-notes.sql.
CREATE TABLE IF NOT EXISTS brand_notes (
  id           UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  brand        TEXT NOT NULL,
  brand_key    TEXT NOT NULL,                       -- lower-case, trimmed brand name
  body         TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  urgent       BOOLEAN NOT NULL DEFAULT false,
  author_id    UUID REFERENCES admin_users(id) ON DELETE SET NULL,
  author_name  TEXT NOT NULL DEFAULT '',
  hidden          BOOLEAN NOT NULL DEFAULT false,   -- true = hidden by an admin: only admins see it
  hidden_by       UUID REFERENCES admin_users(id) ON DELETE SET NULL,
  hidden_by_name  TEXT,
  hidden_at       TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_brand_notes_brand ON brand_notes (brand_key, urgent DESC, created_at DESC);
-- No policies: only the server's service-role key (which bypasses RLS) can read or write.
ALTER TABLE brand_notes ENABLE ROW LEVEL SECURITY;

-- Product photos (Dec 2026): see db/product-photos.sql for notes. Same statements, for new installs.
CREATE TABLE IF NOT EXISTS product_photos (
  brand_key      TEXT NOT NULL,                     -- lower-case, trimmed brand name
  product_key    TEXT NOT NULL,                     -- lower-case, trimmed product name
  brand          TEXT NOT NULL,                     -- names as shown in the app
  product_name   TEXT NOT NULL,
  path           TEXT NOT NULL,                     -- object path inside the product-photos bucket
  content_type   TEXT NOT NULL,
  uploaded_by    UUID REFERENCES admin_users(id) ON DELETE SET NULL,
  uploaded_by_name TEXT NOT NULL DEFAULT '',
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (brand_key, product_key)
);

ALTER TABLE product_photos ENABLE ROW LEVEL SECURITY;

INSERT INTO storage.buckets (id, name, public)
VALUES ('product-photos', 'product-photos', false)
ON CONFLICT (id) DO NOTHING;
