import { useEffect, useState } from 'react';
import { Alert, Box, Button, Skeleton, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { ApiError, family, type PendingTribute } from '../../../api';
import { colors } from '../../../theme';
import type { TabProps } from '../Manage';

type Status = 'pending' | 'approved' | 'rejected';
const EMPTY: Record<Status, string> = {
  pending: 'Nothing is waiting. New memories from visitors will show up here for you to approve.',
  approved: 'No approved memories yet.',
  rejected: 'Nothing has been turned down.',
};

// Memories visitors left in the guestbook. Nothing appears on the page until
// someone in the family approves it.
export function MemoriesTab({ data, reload }: TabProps) {
  const id = data.memorial.id;
  const [status, setStatus] = useState<Status>('pending');
  const [list, setList] = useState<PendingTribute[] | null>(null);
  const [error, setError] = useState('');
  const canModerate = data.myRole === 'owner' || !data.memorial.tributesOwnersOnly;

  async function load(s = status) {
    setList(null);
    try {
      setList((await family.tributes(id, s)).tributes);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load memories');
    }
  }

  useEffect(() => {
    load(status);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  async function decide(t: PendingTribute, decision: 'approve' | 'reject') {
    await family.decideTribute(id, t.id, decision);
    await Promise.all([load(), reload()]);
  }

  async function remove(t: PendingTribute) {
    if (!window.confirm('Delete this memory for good?')) return;
    await family.deleteTribute(id, t.id);
    await Promise.all([load(), reload()]);
  }

  return (
    <Box sx={{ maxWidth: 760 }}>
      <Typography variant="h3" component="h2" sx={{ mb: 1 }}>Memories from visitors</Typography>
      {!canModerate && (
        <Alert severity="info" sx={{ mb: 2 }}>The owners have chosen to approve memories themselves. You can read them here.</Alert>
      )}
      {!data.memorial.allowTributes && (
        <Alert severity="info" sx={{ mb: 2 }}>The guestbook is turned off, so visitors can't share new memories. You can turn it on under Details.</Alert>
      )}

      <ToggleButtonGroup exclusive size="small" value={status} onChange={(_, v) => v && setStatus(v)} sx={{ my: 2 }}>
        <ToggleButton value="pending" sx={{ textTransform: 'none' }}>
          Waiting{data.pendingTributeCount ? ` (${data.pendingTributeCount})` : ''}
        </ToggleButton>
        <ToggleButton value="approved" sx={{ textTransform: 'none' }}>On the page</ToggleButton>
        <ToggleButton value="rejected" sx={{ textTransform: 'none' }}>Turned down</ToggleButton>
      </ToggleButtonGroup>

      {error && <Alert severity="error">{error}</Alert>}
      {!list && !error && <Skeleton variant="rounded" height={120} />}
      {list?.length === 0 && <Typography sx={{ color: 'text.secondary', py: 3 }}>{EMPTY[status]}</Typography>}

      {list && list.length > 0 && (
        <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {list.map((t) => (
            <Box component="li" key={t.id} sx={{ py: 3, borderTop: `1px solid ${colors.mist}` }}>
              <Typography sx={{ whiteSpace: 'pre-line' }}>{t.message}</Typography>
              <Typography variant="body2" sx={{ mt: 1, color: 'text.secondary' }}>
                <Box component="span" sx={{ fontWeight: 600, color: 'text.primary' }}>{t.authorName}</Box>
                {t.relationship && `, ${t.relationship}`}
                {t.authorEmail && ` (${t.authorEmail})`}
              </Typography>
              {canModerate && <Box sx={{ display: 'flex', gap: 1, mt: 2, flexWrap: 'wrap' }}>
                {status !== 'approved' && <Button variant="contained" size="small" onClick={() => decide(t, 'approve')}>Approve</Button>}
                {status !== 'rejected' && <Button variant="outlined" size="small" onClick={() => decide(t, 'reject')}>{status === 'approved' ? 'Take down' : 'Turn down'}</Button>}
                <Button size="small" color="inherit" onClick={() => remove(t)}>Delete</Button>
              </Box>}
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}