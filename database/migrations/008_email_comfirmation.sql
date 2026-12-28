-- =====================================================================
--  008 — Confirm the email on new accounts
--   New accounts get a link by email. Until they click it, they can look
--   around and help as editors, but can't create a memorial.
-- =====================================================================
ALTER TABLE users ADD COLUMN email_verified_at timestamptz;

-- Everyone who already has an account counts as confirmed.
UPDATE users SET email_verified_at = now();

CREATE TABLE email_confirmations (
  id          bigserial PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE,   -- we email the link and keep only its hash
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_confirmations_user_idx ON email_confirmations(user_id, created_at DESC);