import { PoolClient } from 'pg';

type Db = Pick<PoolClient, 'query'>;
export type TargetType = 'memorial' | 'chapters' | 'timeline' | 'facts' | 'relationships' | 'media';

// Which database table holds each kind of thing, and which of its columns are
// "content" worth keeping earlier versions of.
export const TARGETS: Record<TargetType, { table: string; columns: string[] }> = {
  memorial: {
    table: 'memorials',
    columns: [
      'first_name', 'middle_name', 'last_name', 'maiden_name', 'nickname', 'suffix',
      'birth_date', 'death_date', 'birth_place', 'death_place', 'epitaph', 'summary',
      'cemetery_name', 'cemetery_address', 'plot_location', 'latitude', 'longitude',
      'cover_media_id', 'allow_tributes', 'tributes_owners_only', 'theme',
    ],
  },
  chapters: { table: 'life_chapters', columns: ['title', 'start_year', 'end_year', 'body'] },
  timeline: { table: 'timeline_events', columns: ['chapter_id', 'event_date', 'date_precision', 'title', 'description', 'location'] },
  facts: { table: 'memorial_facts', columns: ['label', 'value'] },
  relationships: { table: 'relationships', columns: ['person_name', 'relationship', 'related_memorial_id', 'is_living'] },
  media: { table: 'media', columns: ['caption', 'taken_on', 'taken_precision', 'chapter_id', 'event_id'] },
};

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// Call BEFORE updating something. Saves the current values of the columns that
// are about to change. Does nothing if nothing is actually changing.
export async function saveVersion(
  db: Db,
  args: {
    memorialId: string;
    targetType: TargetType;
    before: Record<string, any>;      // the current database row
    changes: Record<string, unknown>; // column -> new value
    userId: string;
  },
) {
  const { columns } = TARGETS[args.targetType];
  const changed = Object.keys(args.changes).filter((c) => columns.includes(c) && !same(args.before[c], args.changes[c]));
  if (changed.length === 0) return;
  const snapshot = Object.fromEntries(changed.map((c) => [c, args.before[c] ?? null]));
  await db.query(
    `INSERT INTO content_versions (memorial_id, target_type, target_id, snapshot, changed_fields, changed_by)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [args.memorialId, args.targetType, args.before.id, snapshot, changed, args.userId],
  );
}