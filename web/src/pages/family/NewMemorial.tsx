import { FormEvent, useEffect, useState } from 'react';
import { Link as RouterLink, Navigate, useNavigate } from 'react-router';
import { useAuth } from '../../auth';
import { Alert, Box, Button, TextField, Typography } from '@mui/material';
import { ApiError, family, type SimilarMemorial } from '../../api';
import { FamilyLayout } from '../../components/FamilyLayout';
import { yearOf } from '../../dates';
import { colors, inscription } from '../../theme';

// /family/new — start a memorial with just the basics. Everything else is
// added afterwards in the editor. It starts as a private draft.
//
// Before creating it, we check whether the family already has a published
// memorial for the same person, so relatives can join it instead of making
// a second one.
export function NewMemorial() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ firstName: '', lastName: '', birthDate: '', deathDate: '', relationship: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [matches, setMatches] = useState<SimilarMemorial[] | null>(null);


  // The person creating a memorial becomes its owner, so their sign-in code comes first.
  const { user } = useAuth();
  if (user && !user.mfaEnabled) return <Navigate to="/family/secure?next=/family/new" replace />;

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    if (k !== 'relationship') setMatches(null); // details changed: check again
  };

  async function create() {
    const { memorial } = await family.createMemorial({
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      birthDate: form.birthDate || null,
      deathDate: form.deathDate || null,
      relationship: form.relationship.trim() || null,
    });
    navigate(`/family/m/${memorial.id}`, { replace: true });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (matches === null) {
        const found = await family.similar({
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          birthDate: form.birthDate,
          deathDate: form.deathDate,
        });
        if (found.matches.length > 0) {
          setMatches(found.matches);
          setBusy(false);
          return;
        }
      }
      await create();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The memorial could not be created. Please try again.');
      setBusy(false);
    }
  }

  if (matches && matches.length > 0) {
    return (
      <FamilyLayout width="sm">
        <Typography variant="h2" component="h1">Is this the same person?</Typography>
        <Typography sx={{ color: 'text.secondary', mt: 1, mb: 4 }}>
          {matches.length === 1 ? 'A memorial' : 'Memorials'} with this name already {matches.length === 1 ? 'exists' : 'exist'}.
          If it's the same person, you can ask the family to let you help with it, so everyone's photos and stories end up in one place.
        </Typography>

        {matches.map((m) => (
          <MatchCard key={m.id} match={m} relationship={form.relationship} />
        ))}

        <Box sx={{ mt: 5, pt: 3, borderTop: `1px solid ${colors.mist}` }}>
          <Typography sx={{ mb: 2 }}>Not the same person?</Typography>
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
            <Button variant="outlined" disabled={busy} onClick={async () => {
              setBusy(true);
              try { await create(); } catch (err) {
                setError(err instanceof ApiError ? err.message : 'The memorial could not be created');
                setBusy(false);
              }
            }}>
              {busy ? 'Creating…' : 'Create a new memorial'}
            </Button>
            <Button color="inherit" onClick={() => setMatches(null)}>Go back</Button>
          </Box>
          {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
        </Box>
      </FamilyLayout>
    );
  }

  return (
    <FamilyLayout width="sm">
      <Typography variant="h2" component="h1">Create a memorial</Typography>
      <Typography sx={{ color: 'text.secondary', mt: 1, mb: 4 }}>
        Start with the basics. You'll add their story, photos and family next. Nobody else can see it until you publish it.
      </Typography>

      <Box component="form" onSubmit={submit} sx={{ display: 'grid', gap: 2.5 }}>
        <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
          <TextField label="First name" required value={form.firstName} onChange={set('firstName')} />
          <TextField label="Last name" required value={form.lastName} onChange={set('lastName')} />
          <TextField label="Date of birth" type="date" value={form.birthDate} onChange={set('birthDate')} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField label="Date of passing" type="date" value={form.deathDate} onChange={set('deathDate')} slotProps={{ inputLabel: { shrink: true } }} />
        </Box>
        <TextField
          label="Your relationship to them"
          placeholder="Son, granddaughter, close friend…"
          value={form.relationship}
          onChange={set('relationship')}
        />
        {error && <Alert severity="error">{error}</Alert>}
        <Box>
          <Button type="submit" variant="contained" size="large" disabled={busy}>
            {busy ? 'One moment…' : 'Create memorial'}
          </Button>
        </Box>
      </Box>
    </FamilyLayout>
  );
}

// One existing memorial, with a way to ask to join it.
function MatchCard({ match, relationship }: { match: SimilarMemorial; relationship: string }) {
  const [asking, setAsking] = useState(false);
  const [rel, setRel] = useState(relationship);
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState(match.alreadyAsked ? 'You already asked to help. The family will see your request.' : '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const years = [yearOf(match.birthDate), yearOf(match.deathDate)].filter(Boolean).join(' – ');

  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await family.askToJoin(match.id, { relationship: rel.trim() || undefined, message: message.trim() || undefined });
      setSent(r.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Your request could not be sent');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box sx={{ p: 3, mb: 2, bgcolor: 'background.paper', border: `1px solid ${colors.mist}`, borderRadius: 2 }}>
      <Typography sx={{ fontFamily: inscription, fontSize: '1.4rem' }}>{match.firstName} {match.lastName}</Typography>
      {years && <Typography sx={{ fontFamily: inscription, color: colors.bronze }}>{years}</Typography>}
      {match.cemeteryName && <Typography variant="body2" sx={{ color: 'text.secondary' }}>{match.cemeteryName}</Typography>}

      {sent ? (
        <Alert severity="success" sx={{ mt: 2 }}>
          {sent} <RouterLink to="/family">Back to your memorials</RouterLink>
        </Alert>
      ) : !asking ? (
        <Button variant="contained" sx={{ mt: 2 }} onClick={() => setAsking(true)}>Yes, ask to help with this one</Button>
      ) : (
        <Box component="form" onSubmit={send} sx={{ mt: 2, display: 'grid', gap: 2 }}>
          <TextField label="Your relationship to them" value={rel} onChange={(e) => setRel(e.target.value)} placeholder="Grandson, niece, close friend…" />
          <TextField
            label="A note to the family (optional)"
            multiline
            minRows={3}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="I have photos from his Navy years I'd love to add."
          />
          {error && <Alert severity="error">{error}</Alert>}
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Button type="submit" variant="contained" disabled={busy}>{busy ? 'Sending…' : 'Send request'}</Button>
            <Button color="inherit" onClick={() => setAsking(false)}>Cancel</Button>
          </Box>
        </Box>
      )}
    </Box>
  );
}