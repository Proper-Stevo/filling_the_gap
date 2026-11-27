-- =====================================================================
--  Filling in the Dash — Memorial Web App
--  Database schema (PostgreSQL 15+)
--
--  Core ideas:
--   * Each memorial is a "life page" anyone can open from a QR code.
--   * Every memorial has up to TWO co-owners with equal admin rights,
--     plus any number of invited editors.
--   * Big, irreversible actions (deleting the memorial, removing an
--     owner, handing ownership to someone else) need BOTH owners to
--     approve. If only one owner exists, that owner can act alone.
--   * Photos/videos live in cloud storage (S3 / R2); the database only
--     keeps the storage key and metadata.
--   * Visitor tributes wait for owner/editor approval before showing.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS citext;     -- case-insensitive emails

-- ---------------------------------------------------------------------
--  Enumerated types
-- ---------------------------------------------------------------------
CREATE TYPE member_role       AS ENUM ('owner', 'editor');
CREATE TYPE memorial_status   AS ENUM ('draft', 'published', 'archived');
CREATE TYPE memorial_visibility AS ENUM ('public', 'unlisted', 'private');
    -- public   = anyone, search engines may index
    -- unlisted = anyone with the QR code / link, not indexed
    -- private  = only owners and editors (while building the page)
CREATE TYPE media_kind        AS ENUM ('photo', 'video', 'audio', 'document');
CREATE TYPE date_precision    AS ENUM ('day', 'month', 'year', 'decade');
CREATE TYPE tribute_status    AS ENUM ('pending', 'approved', 'rejected');
CREATE TYPE approval_action   AS ENUM ('delete_memorial', 'remove_owner',
                                       'transfer_ownership', 'change_slug');
CREATE TYPE approval_status   AS ENUM ('pending', 'approved', 'rejected',
                                       'cancelled', 'expired', 'executed');

-- ---------------------------------------------------------------------
--  Shared helper: keep updated_at current
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- =====================================================================
--  1. USERS  (family members who log in; visitors never need an account)
-- =====================================================================
CREATE TABLE users (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email             citext NOT NULL UNIQUE,
  password_hash     text,                    -- null if using magic-link / OAuth only
  full_name         text NOT NULL,
  phone             text,
  email_verified_at timestamptz,
  last_login_at     timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz              -- soft delete
);
CREATE TRIGGER users_touch BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- One-time tokens: email verification, password reset, magic login
CREATE TABLE auth_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('verify_email','reset_password','magic_link')),
  token_hash  text NOT NULL UNIQUE,          -- store only a hash, never the raw token
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_tokens_user_idx ON auth_tokens(user_id);

-- =====================================================================
--  2. MEMORIALS  (one life page per person)
-- =====================================================================
CREATE TABLE memorials (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Addresses
  slug            text NOT NULL UNIQUE        -- readable URL: /m/maria-lopez-1948
                  CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  short_code      text NOT NULL UNIQUE        -- permanent QR target: /q/7KX2P9
                  CHECK (short_code ~ '^[A-Z0-9]{6,10}$'),
                  -- The QR code always points to short_code, so the slug
                  -- can change later without reprinting the headstone plate.

  -- Name
  first_name      text NOT NULL,
  middle_name     text,
  last_name       text NOT NULL,
  maiden_name     text,
  nickname        text,
  suffix          text,                       -- Jr., Sr., III

  -- The two dates on the stone…
  birth_date      date,
  death_date      date,
  birth_place     text,
  death_place     text,

  -- …and the dash in between
  epitaph         text,                       -- short line shown under the name
  summary         text,                       -- opening paragraph of the life story
  cover_media_id  uuid,                       -- FK added after media table exists
  theme           text NOT NULL DEFAULT 'classic',

  -- Resting place
  cemetery_name   text,
  cemetery_address text,
  plot_location   text,                       -- section / row / plot
  latitude        numeric(9,6),
  longitude       numeric(9,6),

  -- Publishing
  status          memorial_status     NOT NULL DEFAULT 'draft',
  visibility      memorial_visibility NOT NULL DEFAULT 'private',
  allow_tributes  boolean NOT NULL DEFAULT true,
  published_at    timestamptz,

  created_by      uuid NOT NULL REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz,                -- soft delete; hard purge after grace period

  CHECK (death_date IS NULL OR birth_date IS NULL OR death_date >= birth_date),
  CHECK ((latitude IS NULL) = (longitude IS NULL))
);
CREATE TRIGGER memorials_touch BEFORE UPDATE ON memorials
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE INDEX memorials_name_idx ON memorials (lower(last_name), lower(first_name));

-- =====================================================================
--  3. MEMBERSHIP  (two co-owners + any number of editors)
-- =====================================================================
CREATE TABLE memorial_members (
  memorial_id  uuid NOT NULL REFERENCES memorials(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id)     ON DELETE CASCADE,
  role         member_role NOT NULL,
  relationship text,                          -- "son", "granddaughter", "close friend"
  invited_by   uuid REFERENCES users(id),
  joined_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (memorial_id, user_id)
);
CREATE INDEX memorial_members_user_idx ON memorial_members(user_id);

-- Rule: never more than two owners on one memorial.
CREATE OR REPLACE FUNCTION enforce_max_two_owners() RETURNS trigger AS $$
DECLARE owner_count int;
BEGIN
  IF NEW.role = 'owner' THEN
    PERFORM pg_advisory_xact_lock(hashtext(NEW.memorial_id::text));
    SELECT count(*) INTO owner_count
      FROM memorial_members
     WHERE memorial_id = NEW.memorial_id
       AND role = 'owner'
       AND user_id <> NEW.user_id;
    IF owner_count >= 2 THEN
      RAISE EXCEPTION 'A memorial can have at most two owners';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER memorial_members_max_owners
  BEFORE INSERT OR UPDATE OF role ON memorial_members
  FOR EACH ROW EXECUTE FUNCTION enforce_max_two_owners();

-- Rule: a memorial must always keep at least one owner.
-- (Removing the second-to-last owner goes through owner_approvals.)
CREATE OR REPLACE FUNCTION enforce_min_one_owner() RETURNS trigger AS $$
DECLARE remaining int;
BEGIN
  IF OLD.role = 'owner' AND (TG_OP = 'DELETE' OR NEW.role <> 'owner') THEN
    -- Allow when the whole memorial is being deleted (cascade).
    IF NOT EXISTS (SELECT 1 FROM memorials WHERE id = OLD.memorial_id) THEN
      RETURN COALESCE(NEW, OLD);
    END IF;
    SELECT count(*) INTO remaining
      FROM memorial_members
     WHERE memorial_id = OLD.memorial_id
       AND role = 'owner'
       AND user_id <> OLD.user_id;
    IF remaining = 0 THEN
      RAISE EXCEPTION 'A memorial must keep at least one owner';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER memorial_members_min_owner
  BEFORE DELETE OR UPDATE OF role ON memorial_members
  FOR EACH ROW EXECUTE FUNCTION enforce_min_one_owner();

-- Invitations by email (to add a co-owner or an editor)
CREATE TABLE invitations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  memorial_id  uuid NOT NULL REFERENCES memorials(id) ON DELETE CASCADE,
  email        citext NOT NULL,
  role         member_role NOT NULL,
  relationship text,
  token_hash   text NOT NULL UNIQUE,
  invited_by   uuid NOT NULL REFERENCES users(id),
  expires_at   timestamptz NOT NULL DEFAULT now() + interval '14 days',
  accepted_at  timestamptz,
  revoked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX invitations_memorial_idx ON invitations(memorial_id);
CREATE UNIQUE INDEX invitations_one_open_per_email
  ON invitations(memorial_id, email)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

-- =====================================================================
--  4. DUAL-OWNER APPROVALS  (both owners must agree on big actions)
-- =====================================================================
CREATE TABLE owner_approvals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  memorial_id   uuid NOT NULL REFERENCES memorials(id) ON DELETE CASCADE,
  action        approval_action NOT NULL,
  payload       jsonb NOT NULL DEFAULT '{}'::jsonb,
                -- e.g. {"user_id": "..."} for remove_owner,
                --      {"to_email": "..."} for transfer_ownership,
                --      {"new_slug": "..."} for change_slug
  reason        text,
  requested_by  uuid NOT NULL REFERENCES users(id),
  requested_at  timestamptz NOT NULL DEFAULT now(),
  decided_by    uuid REFERENCES users(id),
  decided_at    timestamptz,
  status        approval_status NOT NULL DEFAULT 'pending',
  expires_at    timestamptz NOT NULL DEFAULT now() + interval '30 days',
  executed_at   timestamptz,

  -- The second owner must be a different person from the requester.
  CHECK (decided_by IS NULL OR decided_by <> requested_by),
  -- Approved or rejected requests must record who decided. ('executed' may
  -- have no decider when the memorial has only one owner, who acts alone.)
  CHECK (status NOT IN ('approved','rejected') OR decided_by IS NOT NULL)
);
-- Only one open request of each kind per memorial at a time.
CREATE UNIQUE INDEX owner_approvals_one_pending
  ON owner_approvals(memorial_id, action) WHERE status = 'pending';

-- Only an owner may request or decide.
CREATE OR REPLACE FUNCTION enforce_approval_by_owners() RETURNS trigger AS $$
BEGIN
  -- Check the requester only when the request is created.
  IF TG_OP = 'INSERT' AND NOT EXISTS (SELECT 1 FROM memorial_members
                  WHERE memorial_id = NEW.memorial_id
                    AND user_id = NEW.requested_by AND role = 'owner') THEN
    RAISE EXCEPTION 'Only an owner can request this action';
  END IF;
  -- Check the decider only when a decision is being recorded, so a request
  -- can still be marked 'executed' after an owner has been removed.
  IF NEW.decided_by IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.decided_by IS DISTINCT FROM OLD.decided_by)
     AND NOT EXISTS (
       SELECT 1 FROM memorial_members
        WHERE memorial_id = NEW.memorial_id
          AND user_id = NEW.decided_by AND role = 'owner') THEN
    RAISE EXCEPTION 'Only the other owner can approve or reject this action';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER owner_approvals_owners_only
  BEFORE INSERT OR UPDATE ON owner_approvals
  FOR EACH ROW EXECUTE FUNCTION enforce_approval_by_owners();

-- =====================================================================
--  5. THE LIFE STORY  (chapters, timeline, people, facts)
-- =====================================================================

-- Chapters: "Growing up in El Paso", "Navy years", "Grandpa Joe"
CREATE TABLE life_chapters (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  memorial_id  uuid NOT NULL REFERENCES memorials(id) ON DELETE CASCADE,
  title        text NOT NULL,
  start_year   smallint,
  end_year     smallint,
  body         text,                          -- rich text / markdown
  sort_order   int NOT NULL DEFAULT 0,
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (end_year IS NULL OR start_year IS NULL OR end_year >= start_year)
);
CREATE TRIGGER life_chapters_touch BEFORE UPDATE ON life_chapters
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE INDEX life_chapters_memorial_idx ON life_chapters(memorial_id, sort_order);

-- Timeline events: graduated, married, first child, retired…
CREATE TABLE timeline_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  memorial_id     uuid NOT NULL REFERENCES memorials(id) ON DELETE CASCADE,
  chapter_id      uuid REFERENCES life_chapters(id) ON DELETE SET NULL,
  event_date      date,
  date_precision  date_precision NOT NULL DEFAULT 'day',  -- "sometime in 1972"
  title           text NOT NULL,
  description     text,
  location        text,
  sort_order      int NOT NULL DEFAULT 0,
  created_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER timeline_events_touch BEFORE UPDATE ON timeline_events
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE INDEX timeline_events_memorial_idx ON timeline_events(memorial_id, event_date);

-- People in their life: spouse, children, parents, best friend.
-- Can link to another memorial so families connect (Grandma → Grandpa).
CREATE TABLE relationships (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  memorial_id         uuid NOT NULL REFERENCES memorials(id) ON DELETE CASCADE,
  person_name         text NOT NULL,
  relationship        text NOT NULL,          -- "wife", "son", "brother"
  related_memorial_id uuid REFERENCES memorials(id) ON DELETE SET NULL,
  is_living           boolean,
  sort_order          int NOT NULL DEFAULT 0,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (related_memorial_id IS NULL OR related_memorial_id <> memorial_id)
);
CREATE INDEX relationships_memorial_idx ON relationships(memorial_id);

-- Quick facts box, like the sidebar on a Wikipedia page:
-- Occupation, Military service, Faith, Hobbies, Favorite song…
CREATE TABLE memorial_facts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  memorial_id  uuid NOT NULL REFERENCES memorials(id) ON DELETE CASCADE,
  label        text NOT NULL,
  value        text NOT NULL,
  sort_order   int NOT NULL DEFAULT 0
);
CREATE INDEX memorial_facts_memorial_idx ON memorial_facts(memorial_id, sort_order);

-- =====================================================================
--  6. MEDIA  (files in S3 / R2; only metadata here)
-- =====================================================================
CREATE TABLE media (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  memorial_id     uuid NOT NULL REFERENCES memorials(id) ON DELETE CASCADE,
  kind            media_kind NOT NULL,
  storage_key     text NOT NULL UNIQUE,       -- path in the bucket
  thumbnail_key   text,
  mime_type       text NOT NULL,
  size_bytes      bigint NOT NULL CHECK (size_bytes > 0),
  width           int,
  height          int,
  duration_secs   numeric(8,2),
  caption         text,
  taken_on        date,
  taken_precision date_precision,
  chapter_id      uuid REFERENCES life_chapters(id)   ON DELETE SET NULL,
  event_id        uuid REFERENCES timeline_events(id) ON DELETE SET NULL,
  sort_order      int NOT NULL DEFAULT 0,
  uploaded_by     uuid REFERENCES users(id),  -- null when it came from a visitor tribute
  upload_complete boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz
);
CREATE INDEX media_memorial_idx ON media(memorial_id, sort_order);

ALTER TABLE memorials
  ADD CONSTRAINT memorials_cover_media_fk
  FOREIGN KEY (cover_media_id) REFERENCES media(id) ON DELETE SET NULL;

-- =====================================================================
--  7. GUESTBOOK / TRIBUTES  (visitors, no login, moderated)
-- =====================================================================
CREATE TABLE tributes (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  memorial_id    uuid NOT NULL REFERENCES memorials(id) ON DELETE CASCADE,
  author_name    text NOT NULL,
  author_email   citext,                      -- never shown publicly
  relationship   text,                        -- "coworker at Boeing, 1980–1995"
  message        text NOT NULL CHECK (length(message) BETWEEN 1 AND 5000),
  media_id       uuid REFERENCES media(id) ON DELETE SET NULL,
  status         tribute_status NOT NULL DEFAULT 'pending',
  moderated_by   uuid REFERENCES users(id),
  moderated_at   timestamptz,
  ip_hash        text,                        -- hashed, for spam rate-limiting only
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tributes_memorial_status_idx ON tributes(memorial_id, status, created_at DESC);

-- =====================================================================
--  8. QR / VISITS  (light analytics so families see the page is visited)
-- =====================================================================
CREATE TABLE page_visits (
  id           bigserial PRIMARY KEY,
  memorial_id  uuid NOT NULL REFERENCES memorials(id) ON DELETE CASCADE,
  via_qr       boolean NOT NULL DEFAULT false,
  visited_at   timestamptz NOT NULL DEFAULT now()
  -- deliberately no IP / device data stored
);
CREATE INDEX page_visits_memorial_idx ON page_visits(memorial_id, visited_at);

-- =====================================================================
--  9. AUDIT LOG  (who changed what — important with shared ownership)
-- =====================================================================
CREATE TABLE audit_log (
  id           bigserial PRIMARY KEY,
  memorial_id  uuid REFERENCES memorials(id) ON DELETE SET NULL,
  user_id      uuid REFERENCES users(id)     ON DELETE SET NULL,
  action       text NOT NULL,                 -- "media.upload", "tribute.approve", "owner.add"
  target_type  text,
  target_id    uuid,
  details      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_memorial_idx ON audit_log(memorial_id, created_at DESC);

-- =====================================================================
--  10. PUBLIC VIEW  (what a visitor is allowed to see)
-- =====================================================================
CREATE VIEW public_memorials AS
SELECT id, slug, short_code,
       first_name, middle_name, last_name, maiden_name, nickname, suffix,
       birth_date, death_date, birth_place, death_place,
       epitaph, summary, cover_media_id, theme,
       cemetery_name, plot_location, latitude, longitude,
       visibility, allow_tributes, published_at
  FROM memorials
 WHERE status = 'published'
   AND visibility IN ('public', 'unlisted')
   AND deleted_at IS NULL;