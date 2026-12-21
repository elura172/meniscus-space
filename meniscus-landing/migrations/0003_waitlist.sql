-- Structured 1:1 Session Waitlist (Cloudflare D1 / SQLite)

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
