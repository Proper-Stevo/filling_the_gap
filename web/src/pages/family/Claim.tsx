import { FormEvent, useEffect, useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router';
import { Alert, Box, Button, Skeleton, TextField, Typography } from '@mui/material';
import { api, ApiError, family, type LifeStory, type MyMemorial } from '../../api';
import { FamilyLayout } from '../../components/FamilyLayout';
import { SupportRequestForm } from '../../components/SupportRequestForm';
import { yearOf } from '../../dates';
import { colors, inscription } from '../../theme';

// /family/claim/:slug — for a relative who wants to help look after a
// memorial someone else made. First, ask the family. If the family won't
// answer, or the closest next of kin should be in charge, ask site support.
export function Claim() {
  const { slug = '' } = useParams();
  const [story, setStory] = useState<LifeStory | null>(null);
  const [mine, setMine] = useState<MyMemorial | null | undefined>(undefined);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'Ask to help look after a memorial';
    Promise.all([api.lifeStory(slug, false), family.me()])
      .then(([s, me]) => {
        setStory(s);
        setMine(me.memorials.find((x) => x.id === s.memorial.id) ?? null);
      })
      .catch((e) => setError(e instanceof ApiError && e.status === 404 ? 'This memorial is not available.' : 'Could not load this memorial.'));
  }, [slug]);

  if (error) {
    return <FamilyLayout width="sm"><Alert severity="error">{error}</Alert></FamilyLayout>;
  }
  if (!story || mine === undefined) {
    return <FamilyLayout width="sm"><Skeleton height={60} /><Skeleton variant="rounded" height={240} sx={{ mt: 3 }} /></FamilyLayout>;
  }

  const m = story.memorial;
  const name = `${m.firstName} ${m.lastName}`;
  const years = [yearOf(m.birthDate), yearOf(m.deathDate)].filter(Boolean).join(' – ');

  return (
    <FamilyLayout width="sm">
      <Typography variant="h2" component="h1">Ask to help look after this memorial</Typography>
      <Box sx={{ my: 3, py: 2, borderTop: `1px solid ${colors.mist}`, borderBottom: `1px solid ${colors.mist}` }}>
        <Typography sx={{ fontFamily: inscription, fontSize: '1.5rem' }}>{name}</Typography>
        {years && <Typography sx={{ fontFamily: inscription, color: colors.bronze }}>{years}</Typography>}
      </Box>

      {mine?.role === 'owner' ? (
        <Alert severity="info" action={<Button component={RouterLink} to={`/family/m/${m.id}`} color="inherit">Open</Button>}>
          You are already an owner of this memorial.
        </Alert>
      ) : (
        <>
          {!mine && <AskFamily memorialId={m.id} />}
          {mine?.role === 'editor' && (
            <Alert severity="info" sx={{ mb: 4 }}>
              You already help with this memorial as an editor. If you believe you should be an owner, ask site support below.
            </Alert>
          )}
          <AskSupport memorialId={m.id} />
        </>
      )}
    </FamilyLayout>
  );
}

// Step 1: a request to the family, who decide themselves.
function AskFamily({ memorialId }: { memorialId: string }) {
  const [relationship, setRelationship] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState('');
  const [error, setError] = useState('');

  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await family.askToJoin(memorialId, { relationship: relationship.trim() || undefined, message: message.trim() || undefined });
      setSent(r.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Your request could not be sent');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box component="section" sx={{ mb: 6 }}>
      <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>Ask the family</Typography>
      <Typography sx={{ color: 'text.secondary', mb: 2 }}>
        Start here. The people who look after this memorial will see your request and can add you as an editor.
      </Typography>
      {sent ? (
        <Alert severity="success">{sent}</Alert>
      ) : (
        <Box component="form" onSubmit={send} sx={{ display: 'grid', gap: 2 }}>
          <TextField label="How you are related to them" value={relationship} onChange={(e) => setRelationship(e.target.value)} placeholder="Granddaughter, nephew, close friend…" />
          <TextField label="A note to the family (optional)" multiline minRows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
          {error && <Alert severity="error">{error}</Alert>}
          <Box><Button type="submit" variant="contained" disabled={busy}>{busy ? 'Sending…' : 'Send to the family'}</Button></Box>
        </Box>
      )}
    </Box>
  );
}

// Step 2: when the family won't answer, or the next of kin should be in charge.
function AskSupport({ memorialId }: { memorialId: string }) {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState('');

  return (
    <Box component="section" sx={{ pt: 4, borderTop: `1px solid ${colors.mist}` }}>
      <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>Ask site support</Typography>
      <Typography sx={{ color: 'text.secondary', mb: 2 }}>
        For when the family hasn't answered, or you are the closest next of kin (a spouse, child, parent or sibling)
        and believe you should help decide what this page says. Support reviews every request and may contact the current owners.
      </Typography>
      {sent ? (
        <Alert severity="success">{sent}</Alert>
      ) : !open ? (
        <Button variant="outlined" onClick={() => setOpen(true)}>Ask site support to review</Button>
      ) : (
        <SupportRequestForm
          memorialId={memorialId}
          kind="next_of_kin"
          askRelationship
          messageLabel="Why should you help look after this memorial?"
          messagePlaceholder="I'm her only son. My cousin made this page and won't add me or answer my messages."
          proofHint="Anything that shows your relationship, such as a death certificate or an obituary that names you."
          onCancel={() => setOpen(false)}
          onSent={setSent}
        />
      )}
    </Box>
  );
}