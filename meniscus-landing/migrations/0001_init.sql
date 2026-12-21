-- Meniscus Healing Practice & Booking Schema (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS bookings (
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

CREATE INDEX IF NOT EXISTS idx_bookings_window
  ON bookings (status, start_utc, end_utc);

CREATE INDEX IF NOT EXISTS idx_bookings_manage_token
  ON bookings (manage_token_hash);

CREATE TABLE IF NOT EXISTS inquiries (
  id TEXT PRIMARY KEY,
  sender_name TEXT NOT NULL DEFAULT '',
  sender_email TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  inquiry_token_hash TEXT,
  created_at TEXT NOT NULL
);

-- Matrix UI Wrapper: Thread & Room Mapping (1:1 Bookings, 03 Inquiries, 04 Nejang Sanctuary)
CREATE TABLE IF NOT EXISTS matrix_threads (
  id TEXT PRIMARY KEY,
  channel_type TEXT NOT NULL CHECK (channel_type IN ('booking', 'inquiry', 'sanctuary')),
  context_id TEXT NOT NULL UNIQUE,
  token_hash TEXT,
  title TEXT NOT NULL DEFAULT '',
  participant_name TEXT NOT NULL DEFAULT '',
  participant_email TEXT NOT NULL DEFAULT '',
  client_matrix_id TEXT NOT NULL DEFAULT '',
  matrix_room_id TEXT NOT NULL DEFAULT '',
  matrix_root_event_id TEXT NOT NULL DEFAULT '',
  dedicated_matrix_room_id TEXT NOT NULL DEFAULT '',
  live_room_slug TEXT NOT NULL DEFAULT '',
  diagnosis_json TEXT NOT NULL DEFAULT '',
  last_synced_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_matrix_threads_token
  ON matrix_threads (token_hash);

CREATE INDEX IF NOT EXISTS idx_matrix_threads_channel
  ON matrix_threads (channel_type, context_id);

-- Matrix UI Wrapper: Edge-Mirrored Messages, Audio Transmissions (mxc://) & Pinned !rx Prescriptions
CREATE TABLE IF NOT EXISTS matrix_messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  matrix_event_id TEXT UNIQUE,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('practitioner', 'client', 'member', 'system')),
  sender_name TEXT NOT NULL DEFAULT '',
  sender_matrix_id TEXT NOT NULL DEFAULT '',
  msg_type TEXT NOT NULL CHECK (msg_type IN ('text', 'prescription', 'audio', 'announcement', 'diagnosis')),
  rx_category TEXT NOT NULL DEFAULT '',
  rx_title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  media_url TEXT NOT NULL DEFAULT '',
  media_mime TEXT NOT NULL DEFAULT '',
  media_duration_ms INTEGER NOT NULL DEFAULT 0,
  is_pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_matrix_messages_thread
  ON matrix_messages (thread_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_matrix_messages_pinned
  ON matrix_messages (thread_id, created_at DESC)
  WHERE is_pinned = 1 OR msg_type = 'prescription';

-- Practitioner Element Commands: !block YYYY-MM-DD / !unblock YYYY-MM-DD
CREATE TABLE IF NOT EXISTS schedule_overrides (
  date_ymd TEXT PRIMARY KEY,
  is_blocked INTEGER NOT NULL DEFAULT 1,
  reason TEXT NOT NULL DEFAULT '',
  source_event_id TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

-- Sliding-window API rate limits keyed on SHA-256(salt + routeGroup + trustedIp)
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

-- Structured 1:1 Session Waitlist
CREATE TABLE IF NOT EXISTS waitlist_entries (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('online', 'in_person')),
  client_name TEXT NOT NULL,
  client_email TEXT NOT NULL,
  client_phone TEXT NOT NULL DEFAULT '',
  preferred_days TEXT NOT NULL DEFAULT '',
  preferred_time TEXT NOT NULL DEFAULT 'flexible',
  date_window TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'contacted', 'booked', 'closed')),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_waitlist_status_created
  ON waitlist_entries (status, created_at DESC);
