-- =====================================================================
--  005 — Limits on wrong passwords
--   Every sign-in try is written down. Too many wrong ones in 15 minutes
--   pauses sign-in for that email (5 tries) or that connection (20 tries).
--   Old rows are cleared out by the clean-up job after a day.
-- =====================================================================
CREATE TABLE login_attempts (
  id          bigserial PRIMARY KEY,
  email       citext NOT NULL,
  ip_hash     text NOT NULL,
  succeeded   boolean NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_attempts_email_idx ON login_attempts(email, created_at DESC);
CREATE INDEX login_attempts_ip_idx ON login_attempts(ip_hash, created_at DESC);