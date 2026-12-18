CREATE TABLE IF NOT EXISTS trip_write_guard (
  snapshot_valid INTEGER NOT NULL CHECK (snapshot_valid = 1)
);
