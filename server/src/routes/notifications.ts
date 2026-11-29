import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth';
import { query, queryOne } from '../db';
import { camelAll } from '../util';

// The bell in the family area.
//   GET  /api/notifications        latest 30, plus how many are unread
//   POST /api/notifications/read   mark them read (all, or { ids: [...] })
export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

notificationsRouter.get('/', async (req, res) => {
  const [rows, unread] = await Promise.all([
    query(
      `SELECT n.id, n.kind, n.message, n.link, n.read_at, n.created_at, n.memorial_id,
              m.first_name || ' ' || m.last_name AS memorial_name
         FROM notifications n LEFT JOIN memorials m ON m.id = n.memorial_id
        WHERE n.user_id = $1
        ORDER BY n.created_at DESC
        LIMIT 30`,
      [req.user!.id],
    ),
    queryOne(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL`, [req.user!.id]),
  ]);
  res.json({ notifications: camelAll(rows), unread: unread?.n ?? 0 });
});

notificationsRouter.post('/read', async (req, res) => {
  const { ids } = z.object({ ids: z.array(z.number().int()).max(200).optional() }).parse(req.body ?? {});
  await query(
    `UPDATE notifications SET read_at = now()
      WHERE user_id = $1 AND read_at IS NULL AND ($2::bigint[] IS NULL OR id = ANY($2::bigint[]))`,
    [req.user!.id, ids ?? null],
  );
  res.status(204).end();
});