import { useEffect, useState } from 'react';
import { Alert, Box, Button, Collapse, Skeleton, Snackbar, Typography } from '@mui/material';
import Restore from '@mui/icons-material/Restore';
import { ApiError, family, type RemovedItem, type Version, type VersionTarget } from '../../../api';
import { formatDate, timeAgo } from '../../../dates';
import { colors } from '../../../theme';
import type { TabProps } from '../Manage';

// Plain names for what changed.
const FIELD_LABELS: Record<string, string> = {
  first_name: 'first name', middle_name: 'middle name', last_name: 'last name', maiden_name: 'maiden name',
  nickname: 'what people called them', suffix: 'suffix', birth_date: 'date of birth', death_date: 'date of passing',
  birth_place: 'birthplace', death_place: 'place of passing', epitaph: 'short line under the name',
  summary: 'opening paragraph', cemetery_name: 'cemetery', cemetery_address: 'cemetery address',
  plot_location: 'plot', latitude: 'map location', longitude: 'map location', cover_media_id: 'portrait photo',
  allow_tributes: 'memories from visitors', tributes_owners_only: 'who approves memories', theme: 'look',
  title: 'title', start_year: 'from year', end_year: 'to year', body: 'story', chapter_id: 'chapter',
  event_date: 'date', date_precision: 'how exact the date is', description: 'description', location: 'place',
  label: 'label', value: 'value', person_name: 'name', relationship: 'relationship',
  related_memorial_id: 'linked memorial', is_living: 'passed away', caption: 'caption', taken_on: 'date taken',
  taken_precision: 'how exact the date is', event_id: 'timeline moment',
};

const KIND_LABELS: Record<VersionTarget, string> = {
  memorial: 'Details', chapters: 'Chapter', timeline: 'Timeline moment', facts: 'Quick fact',
  relationships: 'Family and friends', media: 'Photo',
};

const ID_FIELDS = ['cover_media_id', 'chapter_id', 'event_id', 'related_memorial_id'];

function show(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '(empty)';
  if (ID_FIELDS.includes(field)) return 'a different one';
  if (field === 'is_living') return value === false ? 'Yes' : 'No';
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (/_date$|^taken_on$/.test(field) && typeof value === 'string') return formatDate(value);
  return String(value);
}

function describeFields(fields: string[]) {
  const names = [...new Set(fields.map((f) => FIELD_LABELS[f] ?? f))];
  return names.length > 3 ? `${names.slice(0, 3).join(', ')} and more` : names.join(', ');
}

export function HistoryTab({ data, reload }: TabProps) {
  const id = data.memorial.id;
  const isOwner = data.myRole === 'owner';
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [removed, setRemoved] = useState<RemovedItem[]>([]);
  const [openId, setOpenId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    try {
      const h = await family.history(id);
      setVersions(h.versions);
      setRemoved(h.removed);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load the history');
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function run(action: () => Promise<unknown>, done: string) {
    setError('');
    try {
      await action();
      await Promise.all([load(), reload()]);
      setNotice(done);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'That did not work');
    }
  }

  return (
    <Box sx={{ maxWidth: 760 }}>
      <Typography sx={{ color: 'text.secondary', mb: 4 }}>
        Nothing on this memorial is lost by accident. Every change keeps the version before it, and anything
        removed waits here for 30 days. {isOwner ? 'As an owner, you can put either one back.' : 'An owner can put either one back.'}
      </Typography>

      {error && <Alert severity="error" sx={{ mb: 3 }} onClose={() => setError('')}>{error}</Alert>}
      {!versions && !error && <Skeleton variant="rounded" height={200} />}

      {versions && (
        <>
          <Box component="section" sx={{ mb: 7 }}>
            <Typography variant="h3" component="h2" sx={{ mb: 2 }}>Recently removed</Typography>
            {removed.length === 0 ? (
              <Typography sx={{ color: 'text.secondary' }}>Nothing has been removed in the last 30 days.</Typography>
            ) : (
              <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
                {removed.map((r) => (
                  <Box component="li" key={`${r.kind}:${r.id}`} sx={{ display: 'flex', gap: 2, alignItems: 'center', py: 2, borderTop: `1px solid ${colors.mist}` }}>
                    {r.thumbnailUrl && (
                      <Box component="img" src={r.thumbnailUrl} alt="" sx={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 1, flexShrink: 0 }} />
                    )}
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                        {KIND_LABELS[r.kind]}: {r.title}
                      </Typography>
                      <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                        Removed by {r.deletedByName ?? 'someone'} {timeAgo(r.deletedAt)}. Deleted for good on {formatDate(r.purgeAt.slice(0, 10))}.
                      </Typography>
                    </Box>
                    {isOwner && (
                      <Button variant="outlined" size="small" startIcon={<Restore />} sx={{ flexShrink: 0 }}
                        onClick={() => run(() => family.restoreRemoved(id, r.kind, r.id), `${r.title} is back`)}>
                        Restore
                      </Button>
                    )}
                  </Box>
                ))}
              </Box>
            )}
          </Box>

          <Box component="section">
            <Typography variant="h3" component="h2" sx={{ mb: 2 }}>Earlier versions</Typography>
            {versions.length === 0 ? (
              <Typography sx={{ color: 'text.secondary' }}>No changes yet. Earlier versions will appear here once anything is edited.</Typography>
            ) : (
              <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
                {versions.map((v) => {
                  const expanded = openId === v.id;
                  const fields = [...new Set(v.changedFields.filter((f) => f !== 'longitude'))];
                  return (
                    <Box component="li" key={v.id} sx={{ py: 2, borderTop: `1px solid ${colors.mist}` }}>
                      <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                        <Box sx={{ flex: '1 1 260px', minWidth: 0 }}>
                          <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                            {KIND_LABELS[v.targetType]}{v.targetType === 'memorial' ? '' : `: ${v.title}`}
                          </Typography>
                          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                            {v.changedByName ?? 'Someone'} changed the {describeFields(v.changedFields)} {timeAgo(v.createdAt)}
                          </Typography>
                        </Box>
                        <Button size="small" onClick={() => setOpenId(expanded ? null : v.id)} aria-expanded={expanded}>
                          {expanded ? 'Hide' : 'Show the earlier version'}
                        </Button>
                      </Box>

                      <Collapse in={expanded} unmountOnExit>
                        <Box sx={{ mt: 2, p: 2, bgcolor: 'background.paper', border: `1px solid ${colors.mist}`, borderRadius: 1, display: 'grid', gap: 2 }}>
                          {fields.map((f) => (
                            <Box key={f}>
                              <Typography variant="body2" sx={{ color: 'text.secondary', mb: 0.5, textTransform: 'capitalize' }}>
                                {FIELD_LABELS[f] ?? f}
                              </Typography>
                              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
                                <Box>
                                  <Typography variant="body2" sx={{ fontWeight: 600 }}>Earlier</Typography>
                                  <Typography sx={{ whiteSpace: 'pre-line', fontSize: '1rem' }}>{show(f, v.before[f])}</Typography>
                                </Box>
                                <Box>
                                  <Typography variant="body2" sx={{ fontWeight: 600 }}>Now</Typography>
                                  <Typography sx={{ whiteSpace: 'pre-line', fontSize: '1rem', color: 'text.secondary' }}>
                                    {v.now ? show(f, v.now[f]) : '(removed)'}
                                  </Typography>
                                </Box>
                              </Box>
                            </Box>
                          ))}
                          {isOwner && (v.targetRemoved ? (
                            <Alert severity="info">This was removed. Restore it from Recently removed first.</Alert>
                          ) : (
                            <Box>
                              <Button variant="contained" size="small" startIcon={<Restore />}
                                onClick={() => {
                                  if (window.confirm('Put the earlier version back? What is there now will be kept as a version too.')) {
                                    run(() => family.restoreVersion(id, v.id), 'Earlier version restored');
                                  }
                                }}>
                                Restore the earlier version
                              </Button>
                            </Box>
                          ))}
                        </Box>
                      </Collapse>
                    </Box>
                  );
                })}
              </Box>
            )}
          </Box>
        </>
      )}

      <Snackbar open={Boolean(notice)} autoHideDuration={3000} onClose={() => setNotice('')} message={notice} />
    </Box>
  );
}