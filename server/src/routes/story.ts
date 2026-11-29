import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../auth';
import { audit, pool, query, queryOne, transaction } from '../db';
import { badRequest, notFound } from '../errors';
import { manageLink, nameOf, notifyFamily } from '../notify';
import { camel, camelAll, idParam, isoDate, optionalText } from '../util';
import { saveVersion, type TargetType } from '../versions';

// What each piece is called in messages: "the chapter “Growing up”"
export function describeItem(kindName: string, row: Record<string, any>): string {
  switch (kindName) {
    case 'chapters': return `the chapter “${row.title}”`;
    case 'timeline': return `the moment “${row.title}”`;
    case 'facts': return `the fact “${row.label}”`;
    case 'relationships': return `${row.person_name} from Family and friends`;
    case 'media': return row.caption ? `the photo “${row.caption}”` : `a ${row.kind ?? 'photo'}`;
    default: return 'an item';
  }
}

// The life story is made of four kinds of pieces. They all work the same way:
//   GET    /api/memorials/:id/<kind>            list
//   POST   /api/memorials/:id/<kind>            add
//   PATCH  /api/memorials/:id/<kind>/:itemId    edit
//   DELETE /api/memorials/:id/<kind>/:itemId    remove
//   PUT    /api/memorials/:id/<kind>/order      save a new order (drag and drop)
// Owners and editors can all do this.

type Kind = {
  table: string;
  columns: Record<string, string>; // website field -> database column
  schema: z.ZodObject<any>;
  orderBy: string;
  hasCreatedBy: boolean;
};

const year = z.number().int().min(1000).max(2200);

const kinds: Record<string, Kind> = {
  chapters: {
    table: 'life_chapters',
    columns: { title: 'title', startYear: 'start_year', endYear: 'end_year', body: 'body', sortOrder: 'sort_order' },
    schema: z.object({
      title: z.string().trim().min(1).max(200),
      startYear: year.nullable().optional(),
      endYear: year.nullable().optional(),
      body: optionalText(50000),
      sortOrder: z.number().int().optional(),
    }),
    orderBy: 'sort_order, start_year NULLS LAST, created_at',
    hasCreatedBy: true,
  },
  timeline: {
    table: 'timeline_events',
    columns: {
      chapterId: 'chapter_id', eventDate: 'event_date', datePrecision: 'date_precision',
      title: 'title', description: 'description', location: 'location', sortOrder: 'sort_order',
    },
    schema: z.object({
      chapterId: z.uuid().nullable().optional(),
      eventDate: isoDate.nullable().optional(),
      // For "sometime in 1972" send eventDate 1972-01-01 with datePrecision "year".
      datePrecision: z.enum(['day', 'month', 'year', 'decade']).optional(),
      title: z.string().trim().min(1).max(200),
      description: optionalText(5000),
      location: optionalText(200),
      sortOrder: z.number().int().optional(),
    }),
    orderBy: 'event_date NULLS LAST, sort_order, created_at',
    hasCreatedBy: true,
  },
  facts: {
    table: 'memorial_facts',
    columns: { label: 'label', value: 'value', sortOrder: 'sort_order' },
    schema: z.object({
      label: z.string().trim().min(1).max(80),   // "Occupation"
      value: z.string().trim().min(1).max(500),  // "Machinist at Boeing for 31 years"
      sortOrder: z.number().int().optional(),
    }),
    orderBy: 'sort_order, label',
    hasCreatedBy: false,
  },
  relationships: {
    table: 'relationships',
    columns: {
      personName: 'person_name', relationship: 'relationship',
      relatedMemorialId: 'related_memorial_id', isLiving: 'is_living', sortOrder: 'sort_order',
    },
    schema: z.object({
      personName: z.string().trim().min(1).max(120),
      relationship: z.string().trim().min(1).max(80),     // "wife", "son"
      relatedMemorialId: z.uuid().nullable().optional(), // link to their own memorial
      isLiving: z.boolean().nullable().optional(),
      sortOrder: z.number().int().optional(),
    }),
    orderBy: 'sort_order, created_at',
    hasCreatedBy: false,
  },
};

// Extra checks that need the database.
async function checkLinks(kindName: string, memorialId: string, data: Record<string, any>) {
  if (kindName === 'chapters' && data.startYear && data.endYear && data.endYear < data.startYear) {
    throw badRequest('The end year cannot be before the start year');
  }
  if (kindName === 'timeline' && data.chapterId) {
    const ok = await queryOne(`SELECT 1 FROM life_chapters WHERE id = $1 AND memorial_id = $2 AND deleted_at IS NULL`, [data.chapterId, memorialId]);
    if (!ok) throw badRequest('That chapter is not part of this memorial');
  }
  if (kindName === 'relationships' && data.relatedMemorialId) {
    if (data.relatedMemorialId === memorialId) throw badRequest('A memorial cannot be linked to itself');
    const ok = await queryOne(`SELECT 1 FROM memorials WHERE id = $1 AND deleted_at IS NULL`, [data.relatedMemorialId]);
    if (!ok) throw badRequest('The linked memorial was not found');
  }
}

function pick(kind: Kind, data: Record<string, unknown>) {
  const cols: string[] = [];
  const values: unknown[] = [];
  for (const [field, column] of Object.entries(kind.columns)) {
    if (data[field] !== undefined) {
      cols.push(column);
      values.push(data[field]);
    }
  }
  return { cols, values };
}

export const storyRouter = Router({ mergeParams: true });
storyRouter.use(requireAuth);

for (const [kindName, kind] of Object.entries(kinds)) {
  const base = `/${kindName}`;

  storyRouter.get(base, async (req, res) => {
    const memorialId = idParam(req);
    await requireRole(memorialId, req.user!.id);
    const rows = await query(`SELECT * FROM ${kind.table} WHERE memorial_id = $1 AND deleted_at IS NULL ORDER BY ${kind.orderBy}`, [memorialId]);
    res.json({ items: camelAll(rows) });
  });

  storyRouter.post(base, async (req, res) => {
    const memorialId = idParam(req);
    await requireRole(memorialId, req.user!.id);
    const data = kind.schema.parse(req.body);
    await checkLinks(kindName, memorialId, data);

    const { cols, values } = pick(kind, data);
    cols.unshift('memorial_id');
    values.unshift(memorialId);
    if (kind.hasCreatedBy) {
      cols.push('created_by');
      values.push(req.user!.id);
    }
    const row = await queryOne(
      `INSERT INTO ${kind.table} (${cols.join(', ')})
       VALUES (${values.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
      values,
    );
    await audit(pool, { memorialId, userId: req.user!.id, action: `${kindName}.create`, targetType: kindName, targetId: row.id });
    res.status(201).json({ item: camel(row) });
  });

  // Registered before /:itemId so "order" isn't mistaken for an id.
  storyRouter.put(`${base}/order`, async (req, res) => {
    const memorialId = idParam(req);
    await requireRole(memorialId, req.user!.id);
    const { ids } = z.object({ ids: z.array(z.uuid()).max(500) }).parse(req.body);
    await transaction(async (db) => {
      for (let i = 0; i < ids.length; i++) {
        await db.query(`UPDATE ${kind.table} SET sort_order = $3 WHERE id = $1 AND memorial_id = $2`, [ids[i], memorialId, i]);
      }
    });
    res.status(204).end();
  });

  storyRouter.patch(`${base}/:itemId`, async (req, res) => {
    const memorialId = idParam(req);
    const itemId = idParam(req, 'itemId');
    await requireRole(memorialId, req.user!.id);
    const data = kind.schema.partial().parse(req.body);

    const existing = await queryOne(
      `SELECT * FROM ${kind.table} WHERE id = $1 AND memorial_id = $2 AND deleted_at IS NULL`,
      [itemId, memorialId],
    );
    if (!existing) throw notFound();
    await checkLinks(kindName, memorialId, { ...camel(existing), ...data });

    const { cols, values } = pick(kind, data);
    if (!cols.length) throw badRequest('Nothing to update');
    const row = await transaction(async (db) => {
      // Keep the earlier version so it can be restored from the History tab.
      await saveVersion(db, {
        memorialId,
        targetType: kindName as TargetType,
        before: existing,
        changes: Object.fromEntries(cols.map((c, i) => [c, values[i]])),
        userId: req.user!.id,
      });
      const { rows } = await db.query(
        `UPDATE ${kind.table} SET ${cols.map((c, i) => `${c} = $${i + 3}`).join(', ')}
          WHERE id = $1 AND memorial_id = $2 RETURNING *`,
        [itemId, memorialId, ...values],
      );
      return rows[0];
    });
    await audit(pool, { memorialId, userId: req.user!.id, action: `${kindName}.update`, targetType: kindName, targetId: itemId });
    res.json({ item: camel(row) });
  });

  storyRouter.delete(`${base}/:itemId`, async (req, res) => {
    const memorialId = idParam(req);
    const itemId = idParam(req, 'itemId');
    await requireRole(memorialId, req.user!.id);
    // Not deleted for good: it goes to "recently removed" for 30 days, where an
    // owner can restore it. The other owners are told.
    await transaction(async (db) => {
      const { rows } = await db.query(
        `UPDATE ${kind.table} SET deleted_at = now(), deleted_by = $3
          WHERE id = $1 AND memorial_id = $2 AND deleted_at IS NULL RETURNING *`,
        [itemId, memorialId, req.user!.id],
      );
      if (!rows[0]) throw notFound();
      await audit(db, { memorialId, userId: req.user!.id, action: `${kindName}.delete`, targetType: kindName, targetId: itemId });
      await notifyFamily(db, memorialId, {
        kind: 'item.removed',
        message: `${await nameOf(db, req.user!.id)} removed ${describeItem(kindName, rows[0])}. You can restore it for 30 days.`,
        link: manageLink(memorialId, 'history'),
      }, { except: req.user!.id });
    });
    res.status(204).end();
  });
}