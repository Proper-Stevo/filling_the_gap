import { ReactNode, useCallback, useEffect, useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router';
import {
  Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel,
  Link, Radio, RadioGroup, Skeleton, Snackbar, TextField, Typography, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import ArrowBack from '@mui/icons-material/ArrowBack';
import OpenInNew from '@mui/icons-material/OpenInNew';
import { ApiError } from '../../api';
import { FamilyLayout } from '../../components/FamilyLayout';
import { formatDate, timeAgo, yearOf } from '../../dates';
import { CASE_KIND_LABELS, REPORT_REASONS, support, type AdminAction, type CaseDetail as Detail } from '../../supportApi';
import { colors, inscription } from '../../theme';

// What a support person might do next, each with its own confirm dialog.
type Pending =
  | { type: 'make_owner'; userId: string; name: string }
  | { type: 'remove_owner'; userId: string; name: string }
  | { type: 'approve_request'; approvalId: string; description: string }
  | { type: 'hide' }
  | { type: 'close' };

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box component="section" sx={{ mb: 4, p: { xs: 2, sm: 3 }, bgcolor: 'background.paper', border: `1px solid ${colors.mist}`, borderRadius: 2 }}>
      <Typography variant="h3" component="h2" sx={{ mb: 2, fontSize: '1.25rem' }}>{title}</Typography>
      {children}
    </Box>
  );
}

// Plain words for the codes in the memorial's change log.
const ACTIVITY: [RegExp, string][] = [
  [/^memorial\.create$/, 'created the memorial'],
  [/^memorial\.update$/, 'edited the details'],
  [/^memorial\.publishing$/, 'changed publishing'],
  [/^invite\.create$/, 'invited someone'],
  [/^invite\.accept$/, 'accepted an invitation'],
  [/^approval\.requested\./, 'asked the other owner to agree to something'],
  [/^approval\.executed\./, 'carried out an owner request'],
  [/^approval\.rejected\./, 'turned down an owner request'],
  [/^approval\.cancelled\./, 'withdrew an owner request'],
  [/^case\.opened\./, 'asked site support for help'],
  [/^support\./, 'took a support action'],
  [/^successor\.named$/, 'named a backup'],
  [/^successor\.removed$/, 'removed their backup'],
  [/^join\./, 'answered a request to join'],
  [/^member\.update$/, "changed someone's role"],
  [/^member\.remove$/, 'removed someone from the memorial'],
  [/^history\.restore/, 'restored an earlier version or removed item'],
  [/\.(delete|remove)$/, 'removed something'],
  [/\.restore/, 'restored something'],
  [/^tribute\./, 'moderated a memory'],
  [/^media\./, 'changed photos'],
];
const plainActivity = (code: string) => ACTIVITY.find(([re]) => re.test(code))?.[1] ?? code.replace(/[._]/g, ' ');

const EVENT_LABELS: Record<string, string> = {
  opened: 'Opened', note: 'Note', action: 'Action', file: 'File', closed: 'Closed', reopened: 'Reopened',
};

// /admin/cases/:caseId — everything needed to decide one case, and the tools to act.
export function CaseDetail() {
  const { caseId = '' } = useParams();
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [note, setNote] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState('');
  // Dialog fields
  const [replaceId, setReplaceId] = useState('');
  const [keepAsEditor, setKeepAsEditor] = useState(true);
  const [reason, setReason] = useState('');
  const [closeAs, setCloseAs] = useState<'resolved' | 'dismissed'>('resolved');

  const load = useCallback(async () => {
    try {
      setD(await support.caseDetail(caseId));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load this case');
    }
  }, [caseId]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (d) document.title = `Case: ${d.memorial.firstName} ${d.memorial.lastName}`;
  }, [d]);

  function ask(p: Pending) {
    setPending(p);
    setDialogError('');
    setReplaceId('');
    setKeepAsEditor(true);
    setReason('');
    setCloseAs('resolved');
  }

  async function confirm() {
    if (!pending || !d) return;
    setBusy(true);
    setDialogError('');
    try {
      if (pending.type === 'close') {
        await support.close(caseId, { status: closeAs, outcome: reason.trim() || undefined });
        setNotice('Case closed');
      } else {
        let action: AdminAction;
        if (pending.type === 'make_owner') {
          action = { action: 'make_owner', userId: pending.userId, replaceUserId: replaceId || undefined, keepReplacedAsEditor: keepAsEditor };
        } else if (pending.type === 'remove_owner') {
          action = { action: 'remove_owner', userId: pending.userId, keepAsEditor };
        } else if (pending.type === 'approve_request') {
          action = { action: 'approve_request', approvalId: pending.approvalId };
        } else {
          action = { action: 'hide', reason: reason.trim() };
        }
        const r = await support.act(caseId, action);
        setNotice(r.done);
      }
      setPending(null);
      await load();
    } catch (e) {
      setDialogError(e instanceof ApiError ? e.message : 'That did not work');
    } finally {
      setBusy(false);
    }
  }

  async function simple(work: () => Promise<unknown>, done: string) {
    try {
      await work();
      setNotice(done);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'That did not work');
    }
  }

  if (error && !d) return <FamilyLayout width="lg"><Alert severity="error">{error}</Alert></FamilyLayout>;
  if (!d) return <FamilyLayout width="lg"><Skeleton height={60} width="50%" /><Skeleton variant="rounded" height={400} sx={{ mt: 3 }} /></FamilyLayout>;

  const c = d.case;
  const m = d.memorial;
  const open = c.status === 'open';
  const owners = d.members.filter((x) => x.role === 'owner');
  const backupOf = (userId: string) =>
    d.successors.filter((s) => s.successorId === userId).map((s) => d.members.find((x) => x.userId === s.ownerId)?.fullName).filter(Boolean);
  const openerIsMember = d.members.some((x) => x.userId === c.openedBy);
  const years = [yearOf(m.birthDate), yearOf(m.deathDate)].filter(Boolean).join(' – ');

  return (
    <FamilyLayout width="lg">
      <Button component={RouterLink} to="/admin" startIcon={<ArrowBack />} size="small" color="inherit" sx={{ mb: 2, ml: -1 }}>
        All cases
      </Button>

      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, alignItems: 'center', mb: 1 }}>
        <Typography variant="h2" component="h1" sx={{ fontSize: { xs: '1.6rem', sm: '2rem' } }}>{CASE_KIND_LABELS[c.kind]}</Typography>
        <Chip label={open ? 'Open' : c.status === 'resolved' ? 'Resolved' : 'Dismissed'} color={open ? 'warning' : 'default'} size="small" />
      </Box>
      <Typography sx={{ color: 'text.secondary', mb: 4 }}>
        Opened {timeAgo(c.createdAt)} by {c.openedByName ?? c.contactName ?? 'a visitor'}
      </Typography>
      {error && <Alert severity="error" sx={{ mb: 3 }} onClose={() => setError('')}>{error}</Alert>}

      <Box sx={{ display: 'grid', gap: { xs: 0, md: 4 }, gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 3fr) minmax(0, 2fr)' } }}>
        {/* Left: the request and its history */}
        <Box>
          <Panel title="The request">
            {c.reason && <Typography sx={{ fontWeight: 600, mb: 1 }}>{REPORT_REASONS[c.reason]}</Typography>}
            <Typography sx={{ whiteSpace: 'pre-line', mb: 2 }}>{c.message}</Typography>
            <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'max-content 1fr', columnGap: 2, rowGap: 0.5, '& dt': { color: 'text.secondary' }, '& dd': { m: 0, overflowWrap: 'anywhere' } }}>
              <dt>From</dt>
              <dd>{c.openedByName ?? c.contactName ?? 'A visitor (no name given)'}</dd>
              {(c.openedByEmail || c.contactEmail) && (<><dt>Email</dt><dd><Link href={`mailto:${c.openedByEmail ?? c.contactEmail}`}>{c.openedByEmail ?? c.contactEmail}</Link></dd></>)}
              {c.relationship && (<><dt>Relationship</dt><dd>{c.relationship}</dd></>)}
              {c.aboutUserName && (<><dt>About</dt><dd>{c.aboutUserName}</dd></>)}
            </Box>
            {d.files.length > 0 && (
              <Box sx={{ mt: 2 }}>
                <Typography sx={{ fontWeight: 600, mb: 0.5 }}>Proof</Typography>
                {d.files.map((f) => (
                  <Box key={f.id}>
                    {f.url ? (
                      <Link href={f.url} target="_blank" rel="noopener">{f.fileName}</Link>
                    ) : (
                      <Typography component="span">{f.fileName} (storage is not set up, so it can't be opened)</Typography>
                    )}
                    <Typography component="span" variant="body2" sx={{ color: 'text.secondary' }}> {Math.ceil(f.sizeBytes / 1024)} KB</Typography>
                  </Box>
                ))}
              </Box>
            )}
          </Panel>

          <Panel title="History">
            <Box component="ol" sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {d.events.map((e) => (
                <Box component="li" key={e.id} sx={{ py: 1.25, borderTop: `1px solid ${colors.mist}`, '&:first-of-type': { borderTop: 0, pt: 0 } }}>
                  <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                    {EVENT_LABELS[e.kind] ?? e.kind}, {e.userName ?? 'visitor'}, {timeAgo(e.createdAt)}
                  </Typography>
                  <Typography sx={{ whiteSpace: 'pre-line' }}>{e.body}</Typography>
                </Box>
              ))}
            </Box>
            <Box sx={{ display: 'grid', gap: 1, mt: 2 }}>
              <TextField label="Add a note (only support sees it)" multiline minRows={2} value={note} onChange={(e) => setNote(e.target.value)} />
              <Box>
                <Button size="small" variant="outlined" disabled={!note.trim()}
                  onClick={() => simple(async () => { await support.addNote(caseId, note.trim()); setNote(''); }, 'Note added')}>
                  Add note
                </Button>
              </Box>
            </Box>
          </Panel>

          {d.activity.length > 0 && (
            <Panel title="Recent changes on the memorial">
              <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
                {d.activity.map((a, i) => (
                  <Box component="li" key={i} sx={{ display: 'flex', gap: 2, justifyContent: 'space-between', py: 0.5 }}>
                    <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }} title={a.action}>{a.userName ?? 'Someone'} {plainActivity(a.action)}</Typography>
                    <Typography variant="body2" sx={{ color: 'text.secondary', flexShrink: 0 }}>{timeAgo(a.createdAt)}</Typography>
                  </Box>
                ))}
              </Box>
            </Panel>
          )}
        </Box>

        {/* Right: the memorial, its people, and what support can do */}
        <Box>
          <Panel title="Memorial">
            <Typography sx={{ fontFamily: inscription, fontSize: '1.4rem', lineHeight: 1.2 }}>{m.firstName} {m.lastName}</Typography>
            {years && <Typography sx={{ fontFamily: inscription, color: colors.bronze }}>{years}</Typography>}
            <Typography variant="body2" sx={{ color: 'text.secondary', mt: 1 }}>
              {m.deletedAt ? 'Taken down' : m.status === 'published' ? `Published, ${m.visibility === 'public' ? 'public' : 'link only'}` : 'Draft'}
            </Typography>
            {m.hiddenAt && (
              <Alert severity="error" sx={{ mt: 1.5 }}>Hidden from visitors {timeAgo(m.hiddenAt)}: {m.hiddenReason}</Alert>
            )}
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 2 }}>
              {m.status === 'published' && !m.hiddenAt && !m.deletedAt && (
                <Button size="small" href={`/m/${m.slug}`} target="_blank" rel="noopener" endIcon={<OpenInNew />}>View page</Button>
              )}
              {open && !m.deletedAt && (m.hiddenAt ? (
                <Button size="small" variant="outlined" onClick={() => simple(() => support.act(caseId, { action: 'unhide' }), 'The page is back on the site')}>
                  Put back on the site
                </Button>
              ) : (
                <Button size="small" variant="outlined" color="error" onClick={() => ask({ type: 'hide' })}>Hide from visitors</Button>
              ))}
            </Box>
          </Panel>

          <Panel title="People">
            <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {d.members.map((p) => {
                const backup = backupOf(p.userId);
                return (
                  <Box component="li" key={p.userId} sx={{ py: 1.5, borderTop: `1px solid ${colors.mist}`, '&:first-of-type': { borderTop: 0, pt: 0 } }}>
                    <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                      <Typography sx={{ fontWeight: 600 }}>{p.fullName}</Typography>
                      <Chip size="small" variant="outlined" label={p.role === 'owner' ? 'Owner' : 'Editor'} color={p.role === 'owner' ? 'primary' : 'default'} />
                      {p.userId === c.openedBy && <Chip size="small" label="Asked for help" />}
                      {p.userId === c.aboutUserId && <Chip size="small" label="Case is about them" />}
                    </Box>
                    <Typography variant="body2" sx={{ color: 'text.secondary', overflowWrap: 'anywhere' }}>
                      {[p.relationship, p.email].filter(Boolean).join(', ')}
                    </Typography>
                    <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                      {p.lastLoginAt ? `Last active ${timeAgo(p.lastLoginAt)}` : 'No activity recorded'}
                      {backup.length ? `. Backup for ${backup.join(' and ')}` : ''}
                    </Typography>
                    {open && (
                      <Box sx={{ mt: 1 }}>
                        {p.role === 'owner' ? (
                          <Button size="small" color="inherit" variant="outlined" disabled={owners.length < 2}
                            onClick={() => ask({ type: 'remove_owner', userId: p.userId, name: p.fullName })}>
                            Remove as owner
                          </Button>
                        ) : (
                          <Button size="small" variant="outlined" onClick={() => ask({ type: 'make_owner', userId: p.userId, name: p.fullName })}>
                            Make owner
                          </Button>
                        )}
                      </Box>
                    )}
                  </Box>
                );
              })}
              {c.openedBy && !openerIsMember && (
                <Box component="li" sx={{ py: 1.5, borderTop: `1px solid ${colors.mist}` }}>
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                    <Typography sx={{ fontWeight: 600 }}>{c.openedByName}</Typography>
                    <Chip size="small" label="Asked for help" />
                  </Box>
                  <Typography variant="body2" sx={{ color: 'text.secondary', overflowWrap: 'anywhere' }}>
                    {[c.relationship, c.openedByEmail].filter(Boolean).join(', ')}. Not on the memorial yet.
                  </Typography>
                  {open && (
                    <Button size="small" variant="outlined" sx={{ mt: 1 }} onClick={() => ask({ type: 'make_owner', userId: c.openedBy!, name: c.openedByName ?? 'them' })}>
                      Make owner
                    </Button>
                  )}
                </Box>
              )}
            </Box>
            {owners.length < 2 && open && (
              <Typography variant="body2" sx={{ color: 'text.secondary', mt: 1 }}>The only owner can't be removed. Make someone else an owner first.</Typography>
            )}
          </Panel>

          {d.pendingApprovals.length > 0 && (
            <Panel title="Waiting for an owner's answer">
              {d.pendingApprovals.map((a) => (
                <Box key={a.id} sx={{ mb: 2 }}>
                  <Typography sx={{ fontWeight: 600 }}>{a.requestedByName} asked to {a.description}</Typography>
                  <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                    {timeAgo(a.requestedAt)}{a.reason ? `: “${a.reason}”` : ''}
                  </Typography>
                  {open && (
                    <Button size="small" variant="outlined" sx={{ mt: 1 }} onClick={() => ask({ type: 'approve_request', approvalId: a.id, description: a.description })}>
                      Approve on the other owner's behalf
                    </Button>
                  )}
                </Box>
              ))}
            </Panel>
          )}

          <Panel title={open ? 'Finish' : 'Outcome'}>
            {open ? (
              <>
                <Typography variant="body2" sx={{ color: 'text.secondary', mb: 2 }}>
                  When you've decided, close the case. {c.openedBy ? 'The person who asked gets your message in their notifications.' : c.contactEmail ? 'Reply to the visitor by email yourself.' : 'The visitor left no email.'}
                </Typography>
                <Button variant="contained" onClick={() => ask({ type: 'close' })}>Close the case</Button>
              </>
            ) : (
              <>
                <Typography>{c.outcome || 'No message was sent.'}</Typography>
                <Typography variant="body2" sx={{ color: 'text.secondary', mt: 1 }}>
                  {c.status === 'resolved' ? 'Resolved' : 'Dismissed'} by {c.closedByName ?? 'support'}{c.closedAt ? ` on ${formatDate(c.closedAt.slice(0, 10))}` : ''}.
                </Typography>
                <Button size="small" sx={{ mt: 2 }} onClick={() => simple(() => support.reopen(caseId), 'Case reopened')}>Reopen</Button>
              </>
            )}
          </Panel>

          {d.otherCases.length > 0 && (
            <Panel title="Other cases on this memorial">
              {d.otherCases.map((o) => (
                <Box key={o.id}>
                  <Link component={RouterLink} to={`/admin/cases/${o.id}`}>{CASE_KIND_LABELS[o.kind]}</Link>
                  <Typography component="span" variant="body2" sx={{ color: 'text.secondary' }}> {o.status}, {timeAgo(o.createdAt)}</Typography>
                </Box>
              ))}
            </Panel>
          )}
        </Box>
      </Box>

      {/* One dialog for every action, so nothing happens by accident */}
      <Dialog open={pending !== null} onClose={() => !busy && setPending(null)} fullWidth maxWidth="sm" fullScreen={phone}>
        <DialogTitle>
          {pending?.type === 'make_owner' && `Make ${pending.name} an owner`}
          {pending?.type === 'remove_owner' && `Remove ${pending.name} as owner`}
          {pending?.type === 'approve_request' && 'Approve the waiting request'}
          {pending?.type === 'hide' && 'Hide this page from visitors'}
          {pending?.type === 'close' && 'Close the case'}
        </DialogTitle>
        <DialogContent sx={{ display: 'grid', gap: 2, pt: '4px !important' }}>
          {pending?.type === 'make_owner' && (owners.length >= 2 ? (
            <>
              <Typography>This memorial already has two owners. Whose place does {pending.name} take?</Typography>
              <RadioGroup value={replaceId} onChange={(e) => setReplaceId(e.target.value)}>
                {owners.map((o) => <FormControlLabel key={o.userId} value={o.userId} control={<Radio />} label={o.fullName} />)}
              </RadioGroup>
              <FormControlLabel control={<Checkbox checked={keepAsEditor} onChange={(e) => setKeepAsEditor(e.target.checked)} />} label="Keep them on as an editor" />
            </>
          ) : (
            <>
              <Typography>{pending.name} will share full control of the memorial{owners[0] ? ` with ${owners[0].fullName}` : ''}.</Typography>
              {owners[0] && (
                <>
                  <Typography variant="body2" sx={{ color: 'text.secondary' }}>Or choose to have them take {owners[0].fullName}'s place instead:</Typography>
                  <FormControlLabel
                    control={<Checkbox checked={replaceId === owners[0].userId} onChange={(e) => setReplaceId(e.target.checked ? owners[0].userId : '')} />}
                    label={`Replace ${owners[0].fullName}`}
                  />
                  {replaceId && (
                    <FormControlLabel control={<Checkbox checked={keepAsEditor} onChange={(e) => setKeepAsEditor(e.target.checked)} />} label={`Keep ${owners[0].fullName} on as an editor`} />
                  )}
                </>
              )}
            </>
          ))}
          {pending?.type === 'remove_owner' && (
            <>
              <Typography>{pending.name} loses owner rights. Everyone on the memorial is told.</Typography>
              <FormControlLabel control={<Checkbox checked={keepAsEditor} onChange={(e) => setKeepAsEditor(e.target.checked)} />} label="Keep them on as an editor" />
            </>
          )}
          {pending?.type === 'approve_request' && (
            <Typography>The request to {pending.description} will be carried out now, as if the other owner had agreed. Everyone on the memorial is told.</Typography>
          )}
          {pending?.type === 'hide' && (
            <>
              <Typography>Visitors and the QR code will show "not available" until you put it back. The family can still edit it and sees your reason.</Typography>
              <TextField label="Reason (the family sees this)" required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="A report says the dates are wrong" />
            </>
          )}
          {pending?.type === 'close' && (
            <>
              <RadioGroup value={closeAs} onChange={(e) => setCloseAs(e.target.value as 'resolved' | 'dismissed')}>
                <FormControlLabel value="resolved" control={<Radio />} label="Resolved: I made a change or settled it" />
                <FormControlLabel value="dismissed" control={<Radio />} label="Dismissed: no change needed" />
              </RadioGroup>
              <TextField
                label={c.openedBy ? 'Message to the person who asked' : 'Note for the record'}
                multiline
                minRows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="You are now an owner of the memorial."
              />
              {m.hiddenAt && <Alert severity="warning">The page is still hidden from visitors.</Alert>}
            </>
          )}
          {dialogError && <Alert severity="error">{dialogError}</Alert>}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button color="inherit" onClick={() => setPending(null)} disabled={busy}>Cancel</Button>
          <Button
            variant="contained"
            color={pending?.type === 'hide' || pending?.type === 'remove_owner' ? 'error' : 'primary'}
            disabled={busy || (pending?.type === 'hide' && reason.trim().length < 3) || (pending?.type === 'make_owner' && owners.length >= 2 && !replaceId)}
            onClick={confirm}
          >
            {busy ? 'Working…' : pending?.type === 'close' ? 'Close the case' : 'Confirm'}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar open={Boolean(notice)} autoHideDuration={3500} onClose={() => setNotice('')} message={notice} />
    </FamilyLayout>
  );
}