-- =========================================================
-- Brand notes (Dec 2026): remarks and urgent items per brand, shown on the Overview page.
-- Run this once in Supabase SQL Editor (Dashboard → SQL → New query). Safe to run again.
-- The same statements are at the end of db/schema.sql for new installs.
-- =========================================================

CREATE TABLE IF NOT EXISTS brand_notes (
  id           UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  brand        TEXT NOT NULL,                       -- brand name as shown in the app
  brand_key    TEXT NOT NULL,                       -- lower-case, trimmed brand name (lookups ignore case)
  body         TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  urgent       BOOLEAN NOT NULL DEFAULT false,
  author_id    UUID REFERENCES admin_users(id) ON DELETE SET NULL,
  author_name  TEXT NOT NULL DEFAULT '',            -- name or email at the time of writing (kept if the user is removed)
  hidden          BOOLEAN NOT NULL DEFAULT false,   -- true = hidden by an admin: only admins see it
  hidden_by       UUID REFERENCES admin_users(id) ON DELETE SET NULL,
  hidden_by_name  TEXT,
  hidden_at       TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Urgent first, then newest first, per brand
CREATE INDEX IF NOT EXISTS idx_brand_notes_brand ON brand_notes (brand_key, urgent DESC, created_at DESC);

-- No policies: only the server's service-role key (which bypasses RLS) can read or write, same as kv_store.
-- The browser never talks to Supabase directly; logins and brand access are checked by the Express server.
ALTER TABLE brand_notes ENABLE ROW LEVEL SECURITY;

-- If you already ran an earlier copy of this file (without the hide columns), these add them:
ALTER TABLE brand_notes ADD COLUMN IF NOT EXISTS hidden         BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE brand_notes ADD COLUMN IF NOT EXISTS hidden_by      UUID REFERENCES admin_users(id) ON DELETE SET NULL;
ALTER TABLE brand_notes ADD COLUMN IF NOT EXISTS hidden_by_name TEXT;
ALTER TABLE brand_notes ADD COLUMN IF NOT EXISTS hidden_at      TIMESTAMPTZ;
