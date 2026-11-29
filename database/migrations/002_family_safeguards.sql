-- =====================================================================
--  002 — Family safeguards
--   * Deleted story pieces go to "recently removed" for 30 days first
--   * Earlier versions of every edit are kept so they can be restored
--   * In-app notifications (the bell)
--   * Requests to join an existing memorial
--   * Option: only owners approve visitors' memories
-- =====================================================================

-- ---------- recently removed (soft delete) ----------
ALTER TABLE life_chapters   ADD COLUMN deleted_at timestamptz, ADD COLUMN deleted_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE timeline_events ADD COLUMN deleted_at timestamptz, ADD COLUMN deleted_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE memorial_facts  ADD COLUMN deleted_at timestamptz, ADD COLUMN deleted_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE relationships   ADD COLUMN deleted_at timestamptz, ADD COLUMN deleted_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE media           ADD COLUMN deleted_by uuid REFERENCES users(id) ON DELETE SET NULL;

-- ---------- earlier versions ----------
-- Before any piece of the story is changed, its old values are saved here.
CREATE TABLE content_versions (
  id              bigserial PRIMARY KEY,
  memorial_id     uuid NOT NULL REFERENCES memorials(id) ON DELETE CASCADE,
  target_type     text NOT NULL CHECK (target_type IN ('memorial','chapters','timeline','facts','relationships','media')),
  target_id       uuid NOT NULL,
  snapshot        jsonb NOT NULL,          -- the values BEFORE the change
  changed_fields  text[] NOT NULL,
  changed_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX content_versions_memorial_idx ON content_versions(memorial_id, created_at DESC);
CREATE INDEX content_versions_target_idx   ON content_versions(target_type, target_id, created_at DESC);

-- ---------- notifications ----------
CREATE TABLE notifications (
  id           bigserial PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  memorial_id  uuid REFERENCES memorials(id) ON DELETE CASCADE,
  kind         text NOT NULL,              -- "item.removed", "approval.requested", …
  message      text NOT NULL,
  link         text,                       -- where clicking it goes, e.g. /family/m/<id>?tab=history
  read_at      timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications(user_id, created_at DESC);
CREATE INDEX notifications_unread_idx ON notifications(user_id) WHERE read_at IS NULL;

-- ---------- requests to join an existing memorial ----------
CREATE TABLE join_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  memorial_id   uuid NOT NULL REFERENCES memorials(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  relationship  text,
  message       text CHECK (message IS NULL OR length(message) <= 2000),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined','cancelled')),
  decided_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX join_requests_one_pending ON join_requests(memorial_id, user_id) WHERE status = 'pending';

-- ---------- only owners approve memories (optional) ----------
ALTER TABLE memorials ADD COLUMN tributes_owners_only boolean NOT NULL DEFAULT false;