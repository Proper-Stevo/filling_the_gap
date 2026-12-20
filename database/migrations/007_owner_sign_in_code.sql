-- =====================================================================
--  007 — Sign-in code for family owners
--   Owners (the people in charge of a memorial) protect their account with
--   a 6-digit code from an authenticator app, like site support does.
--   * backup_codes: 2 one-time codes for when the phone is lost
--   * code_resets: lost the phone AND the backup codes? Reset by email.
--     It only happens 48 hours after the email link is clicked, the
--     co-owners are told, and the owner gets a link to cancel it, so
--     someone who breaks into the email can't quietly take over.
-- =====================================================================
CREATE TABLE backup_codes (
  id         bigserial PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash  text NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX backup_codes_user_idx ON backup_codes(user_id) WHERE used_at IS NULL;

CREATE TABLE code_resets (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  confirm_hash       text NOT NULL UNIQUE,  -- the link emailed first (works for 1 hour)
  cancel_hash        text NOT NULL UNIQUE,  -- the link to stop it
  requested_at       timestamptz NOT NULL DEFAULT now(),
  confirmed_at       timestamptz,           -- the email link was clicked
  takes_effect_at    timestamptz,           -- confirmed_at + 48 hours
  cancelled_at       timestamptz,
  done_at            timestamptz            -- the code was turned off
);
CREATE INDEX code_resets_user_idx ON code_resets(user_id, requested_at DESC);