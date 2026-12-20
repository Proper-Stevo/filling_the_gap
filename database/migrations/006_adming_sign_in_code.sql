-- =====================================================================
--  006 — Sign-in code for site support
--   Site staff sign in with their password plus a 6-digit code from an
--   authenticator app (Google Authenticator, Authy, 1Password, iPhone
--   Passwords...). These columns hold that app's shared secret.
-- =====================================================================
ALTER TABLE users
  ADD COLUMN totp_secret      text,          -- set when setup starts
  ADD COLUMN totp_enabled_at  timestamptz,   -- set once the first code is confirmed
  ADD COLUMN totp_last_step   bigint;        -- the last code used, so it can't be used twice