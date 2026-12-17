-- PostgreSQL schema for Mismatchify.
-- The Render service also creates this table automatically on startup.

CREATE TABLE IF NOT EXISTS mismatches (
  code VARCHAR(32) PRIMARY KEY,
  owner_json JSONB NOT NULL,
  guest_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
