import { query, queryOne } from './db';
import { mediaUrl } from './storage';
import { camel, camelAll } from './util';

// Gathers everything on one life page: the person, their chapters, timeline,
// quick facts, the people in their life, photos/videos and approved memories.
// Used by both the public page and the family's editing screen.
export async function loadStory(memorialId: string) {
  const [memorial, chapters, events, facts, relationships, media, tributes] = await Promise.all([
    queryOne(`SELECT * FROM memorials WHERE id = $1`, [memorialId]),
    query(
      `SELECT id, title, start_year, end_year, body, sort_order
         FROM life_chapters WHERE memorial_id = $1 AND deleted_at IS NULL
        ORDER BY sort_order, start_year NULLS LAST, created_at`,
      [memorialId],
    ),
    query(
      `SELECT id, chapter_id, event_date, date_precision, title, description, location, sort_order
         FROM timeline_events WHERE memorial_id = $1 AND deleted_at IS NULL
        ORDER BY event_date NULLS LAST, sort_order, created_at`,
      [memorialId],
    ),
    query(
      `SELECT id, label, value, sort_order
         FROM memorial_facts WHERE memorial_id = $1 AND deleted_at IS NULL
        ORDER BY sort_order, label`,
      [memorialId],
    ),
    query(
      `SELECT r.id, r.person_name, r.relationship, r.is_living, r.sort_order,
              r.related_memorial_id,
              -- only link to the other memorial if visitors are allowed to see it
              CASE WHEN pm.id IS NOT NULL THEN pm.slug END AS related_slug
         FROM relationships r
         LEFT JOIN public_memorials pm ON pm.id = r.related_memorial_id
        WHERE r.memorial_id = $1 AND r.deleted_at IS NULL
        ORDER BY r.sort_order, r.created_at`,
      [memorialId],
    ),
    query(
      `SELECT id, kind, storage_key, thumbnail_key, mime_type, width, height,
              duration_secs, caption, taken_on, taken_precision, chapter_id, event_id, sort_order
         FROM media
        WHERE memorial_id = $1 AND upload_complete AND deleted_at IS NULL
        ORDER BY sort_order, taken_on NULLS LAST, created_at`,
      [memorialId],
    ),
    query(
      `SELECT id, author_name, relationship, message, created_at
         FROM tributes
        WHERE memorial_id = $1 AND status = 'approved'
        ORDER BY created_at DESC`,
      [memorialId],
    ),
  ]);
  if (!memorial) return null;

  const mediaOut = media.map(({ storage_key, thumbnail_key, ...rest }) => ({
    ...camel(rest),
    url: mediaUrl(storage_key),
    thumbnailUrl: mediaUrl(thumbnail_key ?? storage_key),
  }));
  const cover = mediaOut.find((m) => m.id === memorial.cover_media_id) ?? null;

  return {
    memorial: { ...camel(memorial), coverUrl: cover?.url ?? null },
    chapters: camelAll(chapters),
    timeline: camelAll(events),
    facts: camelAll(facts),
    relationships: camelAll(relationships),
    media: mediaOut,
    tributes: camelAll(tributes),
  };
}

// Fields a visitor may see. Everything else on the memorial row stays private.
const PUBLIC_FIELDS = [
  'id', 'slug', 'shortCode', 'firstName', 'middleName', 'lastName', 'maidenName',
  'nickname', 'suffix', 'birthDate', 'deathDate', 'birthPlace', 'deathPlace',
  'epitaph', 'summary', 'coverUrl', 'theme', 'cemeteryName', 'cemeteryAddress',
  'plotLocation', 'latitude', 'longitude', 'visibility', 'allowTributes', 'publishedAt',
] as const;

export function toPublic(story: NonNullable<Awaited<ReturnType<typeof loadStory>>>) {
  const m: Record<string, any> = story.memorial;
  const memorial = Object.fromEntries(PUBLIC_FIELDS.map((f) => [f, m[f] ?? null]));
  return {
    ...story,
    memorial,
    relationships: story.relationships.map(({ relatedMemorialId, ...r }: any) => r),
  };
}