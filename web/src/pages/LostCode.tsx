import { useEffect, useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router';
import { Alert, Box, Button, Container, Typography } from '@mui/material';
import { ApiError } from '../api';
import { account } from '../accountApi';
import { colors } from '../theme';

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function Frame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Container component="main" maxWidth="xs" sx={{ py: { xs: 6, sm: 10 } }}>
      <Box aria-hidden sx={{ width: 96, height: 3, bgcolor: colors.bronze, borderRadius: 2, mb: 4 }} />
      <Typography variant="h2" component="h1" sx={{ mb: 2 }}>{title}</Typography>
      {children}
    </Container>
  );
}

// /lost-code/confirm/:token — the link from the "Reset your sign-in code" email.
// Nothing happens until the button is pressed, so email scanners that open
// links can't start a reset.
export function LostCodeConfirm() {
  const { token = '' } = useParams();
  const [busy, setBusy] = useState(false);
  const [doneAt, setDoneAt] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'Reset your sign-in code';
  }, []);

  async function go() {
    setBusy(true);
    setError('');
    try {
      setDoneAt((await account.confirmLostCode(token)).takesEffectAt);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That did not work. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Frame title="Reset your sign-in code">
      {doneAt ? (
        <>
          <Alert severity="success">
            Your reset is scheduled for {when(doneAt)}. After that, sign in with your password and set up a new code on your phone.
          </Alert>
          <Typography sx={{ color: 'text.secondary', mt: 2 }}>
            Your co-owners have been told. If you find your phone before then, just sign in with it and the reset is cancelled.
          </Typography>
        </>
      ) : (
        <>
          <Typography sx={{ color: 'text.secondary', mb: 3 }}>
            This turns off the code on your account so you can set up a new one. For your safety, it happens 48 hours from now,
            and your co-owners are told, so nobody who gets into your email can take over your memorial without anyone noticing.
          </Typography>
          {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            <Button variant="contained" size="large" disabled={busy} onClick={go}>{busy ? 'One moment…' : 'Start the 48-hour reset'}</Button>
            <Button component={RouterLink} to="/signin" color="inherit">Not now</Button>
          </Box>
        </>
      )}
    </Frame>
  );
}

// /lost-code/cancel/:token — "this wasn't me" or "I found my phone".
export function LostCodeCancel() {
  const { token = '' } = useParams();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'Stop the code reset';
  }, []);

  async function go() {
    setBusy(true);
    setError('');
    try {
      await account.cancelLostCode(token);
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That did not work. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Frame title="Stop the code reset">
      {done ? (
        <>
          <Alert severity="success">The reset is cancelled. Your sign-in code stays on.</Alert>
          <Typography sx={{ color: 'text.secondary', mt: 2 }}>
            If you didn't ask for it, someone may know your password. Change it now to be safe.
          </Typography>
          <Button component={RouterLink} to="/forgot-password" variant="contained" sx={{ mt: 3 }}>Change my password</Button>
        </>
      ) : (
        <>
          <Typography sx={{ color: 'text.secondary', mb: 3 }}>Keep your sign-in code as it is and stop the reset.</Typography>
          {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
          <Button variant="contained" size="large" disabled={busy} onClick={go}>{busy ? 'One moment…' : 'Stop the reset'}</Button>
        </>
      )}
    </Frame>
  );
}