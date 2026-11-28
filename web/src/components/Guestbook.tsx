import { FormEvent, useState } from 'react';
import { Alert, Box, Button, TextField, Typography } from '@mui/material';
import { api, ApiError, type Tribute } from '../api';
import { colors } from '../theme';

// Memories from visitors. New ones wait for the family to approve them.
export function Guestbook({
  slug,
  firstName,
  tributes,
  open,
}: {
  slug: string;
  firstName: string;
  tributes: Tribute[];
  open: boolean; // the family can turn the guestbook off
}) {
  return (
    <>
      {tributes.length > 0 ? (
        <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {tributes.map((t) => (
            <Box
              component="li"
              key={t.id}
              sx={{ py: 3, borderTop: `1px solid ${colors.mist}`, '&:first-of-type': { borderTop: 0, pt: 0 } }}
            >
              <Typography sx={{ whiteSpace: 'pre-line' }}>{t.message}</Typography>
              <Typography variant="body2" sx={{ mt: 1.5, color: 'text.secondary' }}>
                <Box component="span" sx={{ fontWeight: 600, color: 'text.primary' }}>{t.authorName}</Box>
                {t.relationship && `, ${t.relationship}`}
              </Typography>
            </Box>
          ))}
        </Box>
      ) : (
        open && (
          <Typography sx={{ color: 'text.secondary' }}>
            No memories have been shared yet. If you knew {firstName}, yours could be the first.
          </Typography>
        )
      )}

      {open && <MemoryForm slug={slug} firstName={firstName} />}
    </>
  );
}

function MemoryForm({ slug, firstName }: { slug: string; firstName: string }) {
  const [form, setForm] = useState({ authorName: '', relationship: '', authorEmail: '', message: '', website: '' });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');

  const set = (field: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [field]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSending(true);
    setError('');
    try {
      const res = await api.leaveMemory(slug, {
        authorName: form.authorName.trim(),
        relationship: form.relationship.trim() || undefined,
        authorEmail: form.authorEmail.trim() || undefined,
        message: form.message.trim(),
        website: form.website || undefined,
      });
      setSent(res.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Your memory could not be sent. Please try again.');
    } finally {
      setSending(false);
    }
  }

  if (sent) {
    return (
      <Alert severity="success" sx={{ mt: 4 }}>
        {sent}
      </Alert>
    );
  }

  return (
    <Box
      component="form"
      onSubmit={submit}
      sx={{ mt: 5, p: { xs: 2.5, sm: 3.5 }, bgcolor: 'background.paper', borderRadius: 2, border: `1px solid ${colors.mist}` }}
    >
      <Typography variant="h3" component="h3" sx={{ mb: 0.5 }}>
        Share a memory of {firstName}
      </Typography>
      <Typography variant="body2" sx={{ color: 'text.secondary', mb: 3 }}>
        The family reads every memory before it appears here.
      </Typography>

      <Box sx={{ display: 'grid', gap: 2.5 }}>
        <TextField label="Your name" required value={form.authorName} onChange={set('authorName')} slotProps={{ htmlInput: { maxLength: 100 } }} />
        <TextField
          label={`How you knew ${firstName}`}
          placeholder="Neighbor on Alameda Street, sang in the choir together…"
          value={form.relationship}
          onChange={set('relationship')}
          slotProps={{ htmlInput: { maxLength: 120 } }}
        />
        <TextField
          label="Your memory"
          required
          multiline
          minRows={4}
          value={form.message}
          onChange={set('message')}
          slotProps={{ htmlInput: { maxLength: 5000 } }}
        />
        <TextField
          label="Your email (optional)"
          type="email"
          helperText="Only the family sees this, in case they'd like to thank you."
          value={form.authorEmail}
          onChange={set('authorEmail')}
        />
        {/* Hidden from people; spam bots fill it in and get ignored. */}
        <Box sx={{ position: 'absolute', left: -9999 }} aria-hidden>
          <input tabIndex={-1} autoComplete="off" name="website" value={form.website} onChange={set('website')} />
        </Box>

        {error && <Alert severity="error">{error}</Alert>}

        <Box>
          <Button type="submit" variant="contained" disabled={sending}>
            {sending ? 'Sending…' : 'Share this memory'}
          </Button>
        </Box>
      </Box>
    </Box>
  );
}