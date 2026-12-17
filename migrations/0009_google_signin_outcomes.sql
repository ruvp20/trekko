CREATE TABLE IF NOT EXISTS google_signin_outcomes (
  state TEXT PRIMARY KEY REFERENCES google_signin_flows(state) ON DELETE CASCADE,
  stage TEXT NOT NULL,
  detail TEXT,
  recorded_at INTEGER NOT NULL
);
