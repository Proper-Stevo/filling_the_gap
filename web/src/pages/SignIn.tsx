import { FormEvent, useEffect, useState } from 'react';
import { Link as RouterLink, Navigate, useNavigate, useSearchParams } from 'react-router';
import { Alert, Box, Button, Container, Link, TextField, Typography } from '@mui/material';
import { ApiError, family } from '../api';
import { account } from '../accountApi';
import { useAuth } from '../auth';
import { colors } from '../theme';

// Sign in and create an account share one page.
// /signin and /signup, with ?next= to come back to where you were.
export function SignIn({ mode }: { mode: 'signin' | 'signup' }) {
  const { user, signIn } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get('next') || '/family';
  const [form, setForm] = useState({ fullName: '', email: params.get('email') ?? '', password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Site support accounts: after the password, a 6-digit code from their app.
  const [codeToken, setCodeToken] = useState('');
  const [code, setCode] = useState('');
  const isSignup = mode === 'signup';

  useEffect(() => {
    document.title = isSignup ? 'Create your account' : 'Sign in';
    setError('');
  }, [isSignup]);

  if (user) return <Navigate to={next} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = isSignup
        ? await family.register({ fullName: form.fullName.trim(), email: form.email.trim(), password: form.password })
        : await account.login({ email: form.email.trim(), password: form.password });
      if ('codeRequired' in res) {
        setCodeToken(res.codeToken);
        return;
      }
      signIn(res.token, res.user);
      navigate(next, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That did not work. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await account.loginCode(codeToken, code);
      signIn(res.token, res.user);
      navigate(next, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && /too long|sign in again/i.test(err.message)) {
        setCodeToken('');
        setCode('');
      }
      setError(err instanceof ApiError ? err.message : 'That did not work. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (codeToken) {
    return (
      <Container component="main" maxWidth="xs" sx={{ py: { xs: 6, sm: 10 } }}>
        <Box aria-hidden sx={{ width: 96, height: 3, bgcolor: colors.bronze, borderRadius: 2, mb: 4 }} />
        <Typography variant="h2" component="h1">Enter your code</Typography>
        <Typography sx={{ color: 'text.secondary', mt: 1, mb: 4 }}>
          Open your authenticator app and type the 6-digit code for Filling in the Dash.
        </Typography>
        <Box component="form" onSubmit={submitCode} sx={{ display: 'grid', gap: 2.5 }}>
          <TextField
            label="6-digit code"
            required
            autoFocus
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            slotProps={{ htmlInput: { inputMode: 'numeric', pattern: '[0-9]{6}', style: { fontSize: '1.6rem', letterSpacing: '.35em' } } }}
          />
          {error && <Alert severity="error">{error}</Alert>}
          <Button type="submit" variant="contained" size="large" disabled={busy || code.length !== 6}>
            {busy ? 'Checking…' : 'Sign in'}
          </Button>
          <Button color="inherit" onClick={() => { setCodeToken(''); setCode(''); setError(''); }}>Back</Button>
        </Box>
      </Container>
    );
  }

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const otherLink = `${isSignup ? '/signin' : '/signup'}${params.toString() ? `?${params}` : ''}`;

  return (
    <Container component="main" maxWidth="xs" sx={{ py: { xs: 6, sm: 10 } }}>
      <Box aria-hidden sx={{ width: 96, height: 3, bgcolor: colors.bronze, borderRadius: 2, mb: 4 }} />
      <Typography variant="h2" component="h1">
        {isSignup ? 'Create your family account' : 'Sign in'}
      </Typography>
      <Typography sx={{ color: 'text.secondary', mt: 1, mb: 4 }}>
        {isSignup
          ? 'You need an account to create a memorial or help a family with theirs. Visitors never need one.'
          : 'Sign in to manage the memorials you look after.'}
      </Typography>

      <Box component="form" onSubmit={submit} sx={{ display: 'grid', gap: 2.5 }}>
        {isSignup && (
          <TextField label="Your full name" required autoComplete="name" value={form.fullName} onChange={set('fullName')} />
        )}
        <TextField label="Email" type="email" required autoComplete="email" value={form.email} onChange={set('email')} />
        <TextField
          label="Password"
          type="password"
          required
          autoComplete={isSignup ? 'new-password' : 'current-password'}
          helperText={isSignup ? 'At least 8 characters' : undefined}
          slotProps={{ htmlInput: { minLength: isSignup ? 8 : undefined } }}
          value={form.password}
          onChange={set('password')}
        />
        {!isSignup && (
          <Link component={RouterLink} to={`/forgot-password${form.email ? `?email=${encodeURIComponent(form.email.trim())}` : ''}`} sx={{ justifySelf: 'start', mt: -1 }}>
            Forgot your password?
          </Link>
        )}
        {error && <Alert severity="error">{error}</Alert>}
        <Button type="submit" variant="contained" size="large" disabled={busy}>
          {busy ? 'One moment…' : isSignup ? 'Create account' : 'Sign in'}
        </Button>
      </Box>

      <Typography sx={{ mt: 4 }}>
        {isSignup ? 'Already have an account? ' : 'New here? '}
        <Link component={RouterLink} to={otherLink}>
          {isSignup ? 'Sign in' : 'Create an account'}
        </Link>
      </Typography>
    </Container>
  );
}