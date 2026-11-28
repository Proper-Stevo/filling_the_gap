import { FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Alert, Box, Button, TextField, Typography } from '@mui/material';
import { ApiError, family } from '../../api';
import { FamilyLayout } from '../../components/FamilyLayout';

// /family/new — start a memorial with just the basics. Everything else is
// added afterwards in the editor. It starts as a private draft.
export function NewMemorial() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ firstName: '', lastName: '', birthDate: '', deathDate: '', relationship: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'Create a memorial';
  }, []);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { memorial } = await family.createMemorial({
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        birthDate: form.birthDate || null,
        deathDate: form.deathDate || null,
        relationship: form.relationship.trim() || null,
      });
      navigate(`/family/m/${memorial.id}`, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The memorial could not be created. Please try again.');
      setBusy(false);
    }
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
            {busy ? 'Creating…' : 'Create memorial'}
          </Button>
        </Box>
      </Box>
    </FamilyLayout>
  );
}