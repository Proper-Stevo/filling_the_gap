import { FormEvent, useState } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel,
  Radio, RadioGroup, TextField, Typography, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { ApiError } from '../api';
import { REPORT_REASONS, support, type ReportReason } from '../supportApi';

// "Report this page": a visitor tells site support something is wrong.
// No account needed. The family is not told who reported it.
export function ReportDialog({ open, onClose, slug, name }: { open: boolean; onClose: () => void; slug: string; name: string }) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const [reason, setReason] = useState<ReportReason | ''>('');
  const [message, setMessage] = useState('');
  const [contactName, setContactName] = useState('');
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState(''); // hidden from people; bots fill it in
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');

  function close() {
    onClose();
    // Clear the form after the closing animation.
    setTimeout(() => { setReason(''); setMessage(''); setContactName(''); setEmail(''); setError(''); setSent(''); }, 300);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!reason) { setError('Choose what is wrong'); return; }
    setBusy(true);
    setError('');
    try {
      const r = await support.report(slug, {
        reason,
        message: message.trim(),
        name: contactName.trim() || undefined,
        email: email.trim(),
        website,
      });
      setSent(r.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Your report could not be sent');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onClose={close} fullWidth maxWidth="sm" fullScreen={phone}>
      <DialogTitle>Report this page</DialogTitle>
      {sent ? (
        <>
          <DialogContent><Alert severity="success">{sent}</Alert></DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={close} variant="contained">Done</Button></DialogActions>
        </>
      ) : (
        <Box component="form" onSubmit={submit} sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
          <DialogContent sx={{ display: 'grid', gap: 2.5, pt: '4px !important' }}>
            <Typography sx={{ color: 'text.secondary' }}>
              Tell site support what is wrong with the memorial for {name}. Someone will look at it.
              For a small mistake, the family may be glad to fix it if you leave a memory instead.
            </Typography>
            <RadioGroup value={reason} onChange={(e) => setReason(e.target.value as ReportReason)} aria-label="What is wrong">
              {(Object.keys(REPORT_REASONS) as ReportReason[]).map((k) => (
                <FormControlLabel key={k} value={k} control={<Radio />} label={REPORT_REASONS[k]} />
              ))}
            </RadioGroup>
            <TextField
              label="What should support know?"
              required
              multiline
              minRows={4}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              slotProps={{ htmlInput: { maxLength: 5000 } }}
            />
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <TextField label="Your name (optional)" value={contactName} onChange={(e) => setContactName(e.target.value)} />
              <TextField label="Your email (optional)" type="email" value={email} onChange={(e) => setEmail(e.target.value)} helperText="Only if you'd like a reply" />
            </Box>
            <Box sx={{ position: 'absolute', left: -10000 }} aria-hidden>
              <input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} name="website" />
            </Box>
            {error && <Alert severity="error">{error}</Alert>}
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2, mt: 'auto' }}>
            <Button onClick={close} color="inherit" disabled={busy}>Cancel</Button>
            <Button type="submit" variant="contained" disabled={busy}>{busy ? 'Sending…' : 'Send report'}</Button>
          </DialogActions>
        </Box>
      )}
    </Dialog>
  );
}