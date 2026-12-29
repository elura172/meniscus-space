-- Recurring 1:1 Session Series Schema Extension
-- Adds nullable series linkage columns and an index on series_id to bookings.

ALTER TABLE bookings ADD COLUMN series_id TEXT;
ALTER TABLE bookings ADD COLUMN recurrence_rule TEXT;
ALTER TABLE bookings ADD COLUMN series_index INTEGER;

CREATE INDEX IF NOT EXISTS idx_bookings_series
  ON bookings (series_id, series_index);
