-- =====================================================================
--  003 — Support: disputes, reports and recovery
--   * Site staff (just the admin for now, a support team later)
--   * One queue of support cases:
--       co_owner     an owner says the other owner is missing or blocking
--       next_of_kin  a close relative asks to manage the memorial
--       successor    a named backup asks to take over for an owner
--       report       a visitor reports something on the page
--   * Proof files attached to a case (kept private)
--   * A history of every note and decision on a case
--   * Each owner can name a backup (successor)
--   * Support can hide a page while a report is reviewed
-- =====================================================================

-- ---------- site staff ----------
-- NULL for everyone else. 'support' is for a future team.
ALTER TABLE users ADD COLUMN site_role text CHECK (site_role IN ('admin', 'support'));

-- ---------- hidden while support reviews it ----------
ALTER TABLE memorials
  ADD COLUMN hidden_at     timestamptz,
  ADD COLUMN hidden_reason text,
  ADD COLUMN hidden_by     uuid REFERENCES users(id) ON DELETE SET NULL;

CREATE OR REPLACE VIEW public_memorials AS
SELECT id, slug, short_code,
       first_name, middle_name, last_name, maiden_name, nickname, suffix,
       birth_date, death_date, birth_place, death_place,
       epitaph, summary, cover_media_id, theme,
       cemetery_name, plot_location, latitude, longitude,
       visibility, allow_tributes, published_at
  FROM memorials
 WHERE status = 'published'
   AND visibility IN ('public', 'unlisted')
   AND deleted_at IS NULL
   AND hidden_at IS NULL;

-- ---------- backups (successors) ----------
-- Each owner may name one person already on the memorial. If either of them
-- leaves the memorial, the choice goes away by itself.
CREATE TABLE owner_successors (
  memorial_id   uuid NOT NULL,
  owner_id      uuid NOT NULL,
  successor_id  uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (memorial_id, owner_id),
  CHECK (owner_id <> successor_id),
  FOREIGN KEY (memorial_id, owner_id)     REFERENCES memorial_members(memorial_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (memorial_id, successor_id) REFERENCES memorial_members(memorial_id, user_id) ON DELETE CASCADE
);
CREATE INDEX owner_successors_successor_idx ON owner_successors(successor_id);

-- ---------- support cases ----------
CREATE TABLE support_cases (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind           text NOT NULL CHECK (kind IN ('co_owner', 'next_of_kin', 'successor', 'report')),
  memorial_id    uuid NOT NULL REFERENCES memorials(id) ON DELETE CASCADE,
  opened_by      uuid REFERENCES users(id) ON DELETE SET NULL,   -- NULL for a visitor's report
  contact_name   text,                                            -- visitor reports
  contact_email  citext,                                          -- visitor reports, never shown publicly
  about_user_id  uuid REFERENCES users(id) ON DELETE SET NULL,    -- the owner the case is about
  approval_id    uuid REFERENCES owner_approvals(id) ON DELETE SET NULL, -- a request left unanswered
  reason         text,                                            -- reports: false, hurtful, privacy, spam, other
  relationship   text,
  message        text NOT NULL CHECK (length(message) BETWEEN 1 AND 5000),
  status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  assigned_to    uuid REFERENCES users(id) ON DELETE SET NULL,    -- for a support team later
  outcome        text,                                            -- what the people involved were told
  closed_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  closed_at      timestamptz,
  ip_hash        text,                                            -- visitor reports, for rate limiting
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER support_cases_touch BEFORE UPDATE ON support_cases
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE INDEX support_cases_queue_idx ON support_cases(status, created_at);
CREATE INDEX support_cases_memorial_idx ON support_cases(memorial_id, created_at DESC);
-- A person can have only one open case of each kind per memorial.
CREATE UNIQUE INDEX support_cases_one_open
  ON support_cases(memorial_id, opened_by, kind)
  WHERE status = 'open' AND opened_by IS NOT NULL;

-- Proof: a death certificate, an obituary, a court paper…
CREATE TABLE case_files (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id          uuid NOT NULL REFERENCES support_cases(id) ON DELETE CASCADE,
  storage_key      text NOT NULL UNIQUE,
  file_name        text NOT NULL,
  mime_type        text NOT NULL,
  size_bytes       bigint NOT NULL CHECK (size_bytes > 0),
  upload_complete  boolean NOT NULL DEFAULT false,
  uploaded_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX case_files_case_idx ON case_files(case_id);

-- Everything that happened on a case, in order.
CREATE TABLE case_events (
  id          bigserial PRIMARY KEY,
  case_id     uuid NOT NULL REFERENCES support_cases(id) ON DELETE CASCADE,
  user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  kind        text NOT NULL CHECK (kind IN ('opened', 'note', 'action', 'file', 'closed', 'reopened')),
  body        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX case_events_case_idx ON case_events(case_id, id);