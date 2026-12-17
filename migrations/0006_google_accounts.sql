CREATE TABLE IF NOT EXISTS google_accounts (
  subject TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE
);
