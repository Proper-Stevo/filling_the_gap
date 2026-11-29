import { FormEvent, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, IconButton, InputAdornment, MenuItem, Snackbar, TextField, Tooltip, Typography,
} from '@mui/material';
import ContentCopy from '@mui/icons-material/ContentCopy';
import { ApiError, family, type Approval, type Invitation, type JoinRequest, type Member } from '../../../api';
import { useAuth } from '../../../auth';
import { colors } from '../../../theme';
import type { TabProps } from '../Manage';

// Who helps look after this memorial: the two owners and any editors,
// invitations, and requests that need both owners to agree.

export function describeApproval(a: Approval, members: Member[]) {
  const name = (id?: string) => members.find((m) => m.userId === id)?.fullName ?? 'a former member';
  switch (a.action) {
    case 'delete_memorial': return 'Take down this memorial';
    case 'remove_owner': return `Remove ${name(a.payload.userId)} as an owner`;
    case 'transfer_ownership': return `Hand ${name(a.payload.fromUserId)}'s owner role to ${name(a.payload.toUserId)}`;
    case 'change_slug': return `Change the page address to /m/${a.payload.newSlug}`;
  }
}

export function FamilyTab({ data, reload }: TabProps) {
  const { user } = useAuth();
  const id = data.memorial.id;
  const isOwner = data.myRole === 'owner';
  const owners = data.members.filter((m) => m.role === 'owner');
  const [invites, setInvites] = useState<Invitation[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [joinRequests, setJoinRequests] = useState<JoinRequest[]>([]);
  const [form, setForm] = useState({ email: '', role: 'editor', relationship: '' });
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadOwnerData() {
    if (!isOwner) return;
    const [i, a, j] = await Promise.all([family.invitations(id), family.approvals(id), family.joinRequests(id)]);
    setInvites(i.invitations);
    setApprovals(a.approvals.filter((x) => x.status === 'pending'));
    setJoinRequests(j.requests);
  }

  useEffect(() => {
    loadOwnerData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, isOwner]);

  async function run(action: () => Promise<unknown>, done?: string) {
    setError('');
    try {
      await action();
      await Promise.all([reload(), loadOwnerData()]);
      if (done) setNotice(done);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'That did not work. Please try again.');
    }
  }

  async function invite(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLink('');
    try {
      const res = await family.invite(id, {
        email: form.email.trim(),
        role: form.role as 'owner' | 'editor',
        relationship: form.relationship.trim() || undefined,
      });
      setLink(res.inviteLink);
      setForm({ email: '', role: 'editor', relationship: '' });
      await loadOwnerData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The invitation could not be created');
    }
  }

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setNotice('Link copied');
  };

  return (
    <Box sx={{ maxWidth: 760 }}>
      {error && <Alert severity="error" sx={{ mb: 3 }} onClose={() => setError('')}>{error}</Alert>}

      {/* Requests waiting on an owner */}
      {isOwner && approvals.length > 0 && (
        <Box component="section" sx={{ mb: 6 }}>
          <Typography variant="h3" component="h2" sx={{ mb: 2 }}>Waiting for a decision</Typography>
          {approvals.map((a) => {
            const mine = a.requestedBy === user?.id;
            return (
              <Alert key={a.id} severity="warning" sx={{ mb: 2, '& .MuiAlert-message': { width: '100%' } }}>
                <Typography sx={{ fontWeight: 600 }}>{describeApproval(a, data.members)}</Typography>
                <Typography variant="body2">
                  Asked by {mine ? 'you' : a.requestedByName}{a.reason ? `: “${a.reason}”` : ''}
                </Typography>
                <Box sx={{ display: 'flex', gap: 1, mt: 1.5, flexWrap: 'wrap' }}>
                  {mine ? (
                    <>
                      <Typography variant="body2" sx={{ alignSelf: 'center', mr: 1 }}>Waiting for the other owner.</Typography>
                      <Button size="small" color="inherit" variant="outlined" onClick={() => run(() => family.decideApproval(id, a.id, 'cancel'), 'Request withdrawn')}>
                        Withdraw request
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button size="small" variant="contained" color="warning" onClick={() => {
                        if (window.confirm(`${describeApproval(a, data.members)}? This happens right away.`)) {
                          run(() => family.decideApproval(id, a.id, 'approve'), 'Approved and done');
                        }
                      }}>
                        Approve
                      </Button>
                      <Button size="small" color="inherit" variant="outlined" onClick={() => run(() => family.decideApproval(id, a.id, 'reject'), 'Request turned down')}>
                        Turn down
                      </Button>
                    </>
                  )}
                </Box>
              </Alert>
            );
          })}
        </Box>
      )}

      {/* People asking to join */}
      {isOwner && joinRequests.length > 0 && (
        <Box component="section" sx={{ mb: 6 }}>
          <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>Asking to help</Typography>
          <Typography variant="body2" sx={{ color: 'text.secondary', mb: 2 }}>
            They found this memorial when they tried to create one for the same person. If you add them, they join as an editor.
          </Typography>
          {joinRequests.map((j) => (
            <Box key={j.id} sx={{ py: 2, borderTop: `1px solid ${colors.mist}` }}>
              <Typography sx={{ fontWeight: 600 }}>
                {j.fullName}{j.relationship ? `, ${j.relationship}` : ''}
              </Typography>
              <Typography variant="body2" sx={{ color: 'text.secondary' }}>{j.email}</Typography>
              {j.message && <Typography sx={{ mt: 1, whiteSpace: 'pre-line' }}>“{j.message}”</Typography>}
              <Box sx={{ display: 'flex', gap: 1, mt: 1.5 }}>
                <Button size="small" variant="contained" onClick={() => run(() => family.decideJoin(id, j.id, 'approve'), `${j.fullName} was added as an editor`)}>
                  Add as editor
                </Button>
                <Button size="small" color="inherit" onClick={() => {
                  if (window.confirm(`Decline ${j.fullName}'s request? They will be told.`)) run(() => family.decideJoin(id, j.id, 'decline'), 'Request declined');
                }}>
                  Decline
                </Button>
              </Box>
            </Box>
          ))}
        </Box>
      )}

      {/* People */}
      <Box component="section" sx={{ mb: 6 }}>
        <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>People who look after this memorial</Typography>
        <Typography variant="body2" sx={{ color: 'text.secondary', mb: 2 }}>
          Up to two owners share full control. Editors can add to the story and approve memories.
        </Typography>
        <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {data.members.map((m) => {
            const me = m.userId === user?.id;
            const editors = data.members.filter((x) => x.role === 'editor');
            return (
              <Box component="li" key={m.userId} sx={{ py: 2, borderTop: `1px solid ${colors.mist}` }}>
                <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 }}>
                  <Typography sx={{ fontWeight: 600 }}>{m.fullName}{me ? ' (you)' : ''}</Typography>
                  <Chip size="small" variant="outlined" label={m.role === 'owner' ? 'Owner' : 'Editor'} color={m.role === 'owner' ? 'primary' : 'default'} />
                </Box>
                <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                  {[m.relationship, m.email].filter(Boolean).join(', ')}
                </Typography>

                {isOwner && (
                  <Box sx={{ display: 'flex', gap: 1, mt: 1, flexWrap: 'wrap' }}>
                    {m.role === 'editor' && owners.length < 2 && (
                      <Button size="small" variant="outlined" onClick={() => run(() => family.updateMember(id, m.userId, { role: 'owner' }), `${m.fullName} is now a co-owner`)}>
                        Make co-owner
                      </Button>
                    )}
                    {m.role === 'editor' && (
                      <Button size="small" color="inherit" onClick={() => {
                        if (window.confirm(`Remove ${m.fullName} as an editor?`)) run(() => family.removeMember(id, m.userId), 'Editor removed');
                      }}>
                        Remove
                      </Button>
                    )}
                    {m.role === 'owner' && !me && (
                      <Button size="small" color="inherit" onClick={() => {
                        const reason = window.prompt(`Why should ${m.fullName} stop being an owner? They will be asked to agree.`) ?? undefined;
                        if (reason !== undefined) run(() => family.requestApproval(id, { action: 'remove_owner', payload: { userId: m.userId }, reason: reason || undefined }), 'Request sent to the other owner');
                      }}>
                        Ask to remove as owner
                      </Button>
                    )}
                    {m.role === 'owner' && me && editors.length > 0 && (
                      <TextField
                        select
                        size="small"
                        label="Hand my owner role to…"
                        value=""
                        sx={{ minWidth: 240 }}
                        onChange={(e) => {
                          const to = editors.find((x) => x.userId === e.target.value);
                          if (to && window.confirm(`Hand your owner role to ${to.fullName}? You'll become an editor.${owners.length > 1 ? ' The other owner must agree.' : ''}`)) {
                            run(() => family.requestApproval(id, { action: 'transfer_ownership', payload: { fromUserId: m.userId, toUserId: to.userId } }),
                              owners.length > 1 ? 'Request sent to the other owner' : `${to.fullName} is now an owner`);
                          }
                        }}
                      >
                        {editors.map((x) => <MenuItem key={x.userId} value={x.userId}>{x.fullName}</MenuItem>)}
                      </TextField>
                    )}
                  </Box>
                )}
              </Box>
            );
          })}
        </Box>
        {isOwner && owners.length < 2 && (
          <Alert severity="info" sx={{ mt: 2 }}>
            Add a second owner as a safeguard, so someone else can always look after this memorial.
          </Alert>
        )}
      </Box>

      {/* Invite */}
      {isOwner && (
        <Box component="section" sx={{ mb: 6 }}>
          <Typography variant="h3" component="h2" sx={{ mb: 2 }}>Invite someone</Typography>
          <Box component="form" onSubmit={invite} sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '2fr 1fr' } }}>
            <TextField label="Their email" type="email" required value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
            <TextField select label="As" value={form.role} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}>
              <MenuItem value="editor">Editor</MenuItem>
              <MenuItem value="owner" disabled={owners.length >= 2}>Co-owner</MenuItem>
            </TextField>
            <TextField label="Their relationship to them (optional)" placeholder="daughter, nephew…" sx={{ gridColumn: '1 / -1' }}
              value={form.relationship} onChange={(e) => setForm((f) => ({ ...f, relationship: e.target.value }))} />
            <Box><Button type="submit" variant="contained">Create invitation</Button></Box>
          </Box>

          {link && (
            <Alert severity="success" sx={{ mt: 3, '& .MuiAlert-message': { width: '100%' } }}>
              <Typography sx={{ mb: 1 }}>Invitation ready. Send them this link by text or email. It works for 14 days.</Typography>
              <TextField
                size="small"
                value={link}
                slotProps={{
                  htmlInput: { readOnly: true },
                  input: { endAdornment: <InputAdornment position="end"><IconButton onClick={() => copy(link)} aria-label="Copy link"><ContentCopy /></IconButton></InputAdornment> },
                }}
              />
            </Alert>
          )}

          {invites.length > 0 && (
            <Box sx={{ mt: 4 }}>
              <Typography sx={{ fontWeight: 600, mb: 1 }}>Waiting to be accepted</Typography>
              {invites.map((i) => (
                <Box key={i.id} sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 1, borderTop: `1px solid ${colors.mist}` }}>
                  <Typography sx={{ flex: 1, overflowWrap: 'anywhere' }}>
                    {i.email} <Typography component="span" sx={{ color: 'text.secondary' }}>as {i.role === 'owner' ? 'co-owner' : 'editor'}</Typography>
                  </Typography>
                  <Tooltip title="Cancel invitation">
                    <Button size="small" color="inherit" onClick={() => run(() => family.cancelInvite(id, i.id), 'Invitation cancelled')}>Cancel</Button>
                  </Tooltip>
                </Box>
              ))}
            </Box>
          )}
        </Box>
      )}

      {!isOwner && (
        <Box sx={{ mt: 2 }}>
          <Button color="inherit" onClick={() => {
            if (window.confirm('Stop helping with this memorial? An owner would need to invite you again.')) {
              family.removeMember(id, user!.id)
                .then(() => { window.location.href = '/family'; })
                .catch((e) => setError(e instanceof ApiError ? e.message : 'That did not work'));
            }
          }}>
            Leave this memorial
          </Button>
        </Box>
      )}

      <Snackbar open={Boolean(notice)} autoHideDuration={3000} onClose={() => setNotice('')} message={notice} />
    </Box>
  );
}