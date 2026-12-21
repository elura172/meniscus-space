-- Hardening & performance migration:
-- 1. Expand bookings.status to include 'pending_approval' and payment_provider to include 'request'/'interac'
-- 2. Add partial index for pinned Matrix prescriptions/audio plates
-- 3. Add rate_limits table for globally consistent D1 sliding-window rate limiting

CREATE TABLE IF NOT EXISTS bookings_v2 (
  id TEXT PRIMARY KEY,
  reference_code TEXT NOT NULL UNIQUE,
  ics_uid TEXT NOT NULL UNIQUE,
  ics_sequence INTEGER NOT NULL DEFAULT 0,
  session_id TEXT NOT NULL,
  session_title TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('online', 'in_person')),
  duration_minutes INTEGER NOT NULL,
  buffer_minutes INTEGER NOT NULL DEFAULT 30,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'CAD',
  start_utc TEXT NOT NULL,
  end_utc TEXT NOT NULL,
  client_timezone TEXT NOT NULL,
  client_name TEXT NOT NULL,
  client_email TEXT NOT NULL,
  client_phone TEXT NOT NULL DEFAULT '',
  intake_intention TEXT NOT NULL,
  intake_care_notes TEXT NOT NULL DEFAULT '',
  agreed_policy_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending_payment', 'pending_approval', 'confirmed', 'cancelled')),
  hold_expires_at TEXT,
  payment_provider TEXT NOT NULL CHECK (payment_provider IN ('stripe', 'request', 'interac', 'sandbox')),
  payment_intent_id TEXT UNIQUE,
  manage_token_hash TEXT,
  email_delivery_status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO bookings_v2 SELECT * FROM bookings;
DROP TABLE bookings;
ALTER TABLE bookings_v2 RENAME TO bookings;

CREATE INDEX IF NOT EXISTS idx_bookings_window
  ON bookings (status, start_utc, end_utc);

CREATE INDEX IF NOT EXISTS idx_bookings_manage_token
  ON bookings (manage_token_hash);

CREATE INDEX IF NOT EXISTS idx_matrix_messages_pinned
  ON matrix_messages (thread_id, created_at DESC)
  WHERE is_pinned = 1 OR msg_type = 'prescription';

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);
