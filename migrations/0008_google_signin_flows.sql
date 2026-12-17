CREATE TABLE IF NOT EXISTS google_signin_flows (
  state TEXT PRIMARY KEY,
  verifier TEXT NOT NULL,
  proof_hash TEXT NOT NULL,
  join_code TEXT,
  expires_at INTEGER NOT NULL,
  username TEXT,
  display_name TEXT
);
CREATE INDEX IF NOT EXISTS idx_google_signin_flows_expiry ON google_signin_flows (expires_at);
