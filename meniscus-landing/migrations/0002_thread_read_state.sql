-- Track per-thread client read state and practitioner reply email notification deduplication
ALTER TABLE matrix_threads ADD COLUMN client_last_read_at TEXT;
ALTER TABLE matrix_threads ADD COLUMN client_last_notified_at TEXT;
