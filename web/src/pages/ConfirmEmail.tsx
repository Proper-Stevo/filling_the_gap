import { useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router';
import { Alert, Box, Button, Container, Skeleton, Typography } from '@mui/material';
import { ApiError, session } from '../api';
import { account } from '../accountApi';
import { useAuth } from '../auth';
import { colors } from '../theme';

// /confirm-email/:token — the link from the welcome email.
export function ConfirmEmail() {
  const { token = '' } = useParams();
  const { user, signIn } = useAuth();
  const [confirmed, setConfirmed] = useState('');
  const [error, setError] = useState('');
  const started = useRef(false); // each link works once, so only try once

  useEffect(() => {
    document.title = 'Confirm your email';
    if (started.current) return;
    started.current = true;
    account.confirmEmail(token)
      .then((r) => setConfirmed(r.email))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'That did not work. Please try again.'));
  }, [token]);

  // Signed in as the same person here? Update them, so the reminder goes away.
  useEffect(() => {
    const t = session.get();
    if (confirmed && user && t && user.email === confirmed && !user.emailConfirmed) signIn(t, { ...user, emailConfirmed: true });
  }, [confirmed, user, signIn]);

  return (
    <Container component="main" maxWidth="xs" sx={{ py: { xs: 6, sm: 10 } }}>
      <Box aria-hidden sx={{ width: 96, height: 3, bgcolor: colors.bronze, borderRadius: 2, mb: 4 }} />
      <Typography variant="h2" component="h1" sx={{ mb: 2 }}>Confirm your email</Typography>
      {confirmed ? (
        <>
          <Alert severity="success">Thank you. {confirmed} is confirmed.</Alert>
          <Button component={RouterLink} to={user ? '/family' : '/signin'} variant="contained" size="large" sx={{ mt: 3 }}>
            {user ? 'Go to your memorials' : 'Sign in'}
          </Button>
        </>
      ) : error ? (
        <>
          <Alert severity="error">{error}</Alert>
          <Button component={RouterLink} to={user ? '/family' : '/signin'} sx={{ mt: 3 }}>
            {user ? 'Go to your memorials' : 'Sign in'}
          </Button>
        </>
      ) : (
        <Skeleton variant="rounded" height={56} />
      )}
    </Container>
  );
}