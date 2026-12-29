-- Multi-stage pre-session email reminder tracking (Cloudflare D1 / SQLite)

ALTER TABLE bookings ADD COLUMN reminder_24h_sent_at TEXT;
ALTER TABLE bookings ADD COLUMN reminder_1h_sent_at TEXT;

CREATE INDEX IF NOT EXISTS idx_bookings_reminders
  ON bookings (status, start_utc, reminder_24h_sent_at, reminder_1h_sent_at);
