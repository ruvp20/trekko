CREATE TABLE IF NOT EXISTS password_attempts (
  bucket TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_password_attempts_window ON password_attempts (window_start);
