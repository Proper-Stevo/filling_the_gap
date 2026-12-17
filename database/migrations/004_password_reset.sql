-- =====================================================================
--  004 — Password reset
--   * token_version: goes up by one when a password is reset, which signs
--     the account out on every phone and computer that was logged in.
--   (One-time reset links use the auth_tokens table from schema.sql.)
-- =====================================================================
ALTER TABLE users ADD COLUMN token_version integer NOT NULL DEFAULT 0;

CREATE INDEX auth_tokens_purpose_idx ON auth_tokens(user_id, purpose, created_at DESC);