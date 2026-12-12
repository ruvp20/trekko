-- RBAC owner_username column & alphanumeric mixed join codes support
-- Safe additive migration paired with runtime idempotent check in functions/api/_db.ts

ALTER TABLE trips ADD COLUMN owner_username TEXT;
CREATE INDEX IF NOT EXISTS idx_trips_owner ON trips (owner_username);
CREATE INDEX IF NOT EXISTS idx_trip_members_username ON trip_members (username);
