-- =========================================================
-- Product photos (Dec 2026): one photo per (brand, product), shown in the Overview Products shelf.
-- Run this once in Supabase SQL Editor (Dashboard → SQL → New query). Safe to run again.
-- The image files live in the private Storage bucket "product-photos"; this table says which file belongs to which product.
-- A photo is removed (row + file) when its product no longer appears in any stored report of its brand
-- (stock, sales or monthly sales), for example after that report or the whole brand is deleted.
-- =========================================================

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

-- No policies: only the server's service-role key (which bypasses RLS) reads or writes, same as kv_store and brand_notes.
ALTER TABLE product_photos ENABLE ROW LEVEL SECURITY;

-- The private bucket for the files (the server also creates it on first upload if it is missing).
INSERT INTO storage.buckets (id, name, public)
VALUES ('product-photos', 'product-photos', false)
ON CONFLICT (id) DO NOTHING;
