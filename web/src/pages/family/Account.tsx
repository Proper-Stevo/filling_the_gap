import { FormEvent, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router';
import { Alert, Box, Button, Chip, TextField, Typography } from '@mui/material';
import { ApiError } from '../../api';
import { account } from '../../accountApi';
import { useAuth } from '../../auth';
import { FamilyLayout } from '../../components/FamilyLayout';
import { colors } from '../../theme';

// A small, non-clickable copy of the "Sign-in protection" box. The sign-up
// explainer shows it so people recognize where to turn the code on or off later.
export function SecurityPreview({ on }: { on: boolean }) {
  return (
    <Box
      aria-hidden
      sx={{
        border: `1px solid ${colors.mist}`, borderRadius: 2, p: 2, bgcolor: 'background.paper',
        maxWidth: 360, pointerEvents: 'none', userSelect: 'none',
      }}
    >
      <Typography variant="caption" sx={{ color: 'text.secondary' }}>Your account</Typography>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.5 }}>
        <Typography sx={{ fontWeight: 600 }}>Sign-in protection</Typography>
        <Chip size="small" label={on ? 'On' : 'Off'} color={on ? 'success' : 'default'} />
      </Box>
      <Typography variant="body2" sx={{ color: 'text.secondary', mt: 0.5 }}>
        A 6-digit code from your phone when you sign in.
      </Typography>
      <Button size="small" variant={on ? 'text' : 'contained'} tabIndex={-1} sx={{ mt: 1 }}>
        {on ? 'Turn off' : 'Turn on'}
      </Button>
    </Box>
  );
}

// /family/account — your account, and turning the sign-in code on or off.
export function Account() {
  const { user, signIn } = useAuth();
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [turningOff, setTurningOff] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    document.title = 'Your account';
  }, []);

  if (!user) return null;
  const on = Boolean(user.mfaEnabled);

  async function getNewCodes() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setBackupCodes((await account.newBackupCodes()).backupCodes);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That did not work. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function turnOff(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await account.codeDisable(code);
      signIn(r.token, r.user);
      setTurningOff(false);
      setCode('');
      setBackupCodes(null);
      setNotice('Sign-in protection is off. You can turn it back on any time.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That did not work. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <FamilyLayout width="sm">
      <Typography variant="h2" component="h1">Your account</Typography>
      <Typography sx={{ color: 'text.secondary', mt: 1, mb: 4 }}>
        Signed in as {user.fullName} ({user.email})
      </Typography>

      <Box
        component="section"
        aria-labelledby="protection-title"
        sx={{ border: `1px solid ${colors.mist}`, borderRadius: 2, p: 3, bgcolor: 'background.paper' }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <Typography id="protection-title" component="h2" sx={{ fontSize: '1.25rem', fontWeight: 600 }}>
            Sign-in protection
          </Typography>
          <Chip size="small" label={on ? 'On' : 'Off'} color={on ? 'success' : 'default'} />
        </Box>
        <Typography sx={{ color: 'text.secondary', mt: 1 }}>
          {on
            ? 'When you sign in, you type your password and then a 6-digit code from the app on your phone.'
            : 'Right now you sign in with just your password. Turn this on to also need a 6-digit code from your phone, so a stolen password alone is not enough.'}
        </Typography>

        {notice && <Alert severity="success" sx={{ mt: 2 }}>{notice}</Alert>}
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}

        {user.siteRole ? (
          <Alert severity="info" sx={{ mt: 2 }}>
            Site support codes are managed on the server with <code>npm run make-admin</code>.
          </Alert>
        ) : !on ? (
          <Button component={RouterLink} to="/family/secure?step=scan&next=/family/account" variant="contained" sx={{ mt: 2 }}>
            Turn on
          </Button>
        ) : turningOff ? (
          <Box component="form" onSubmit={turnOff} sx={{ display: 'grid', gap: 2, maxWidth: 320, mt: 2 }}>
            <Typography variant="body2">To turn it off, type the code your app shows now, or one of your backup codes.</Typography>
            <TextField
              label="6-digit code or backup code"
              required
              autoFocus
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^0-9a-zA-Z-]/g, '').slice(0, 9))}
            />
            <Box sx={{ display: 'flex', gap: 1 }}>
              <Button type="submit" variant="contained" color="error" disabled={busy || code.length < 6}>
                {busy ? 'Checking…' : 'Turn off'}
              </Button>
              <Button color="inherit" onClick={() => { setTurningOff(false); setCode(''); setError(''); }}>Cancel</Button>
            </Box>
          </Box>
        ) : (
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 2 }}>
            <Button variant="outlined" disabled={busy} onClick={getNewCodes}>Get new backup codes</Button>
            <Button color="inherit" onClick={() => { setTurningOff(true); setNotice(''); setBackupCodes(null); }}>Turn off</Button>
          </Box>
        )}

        {backupCodes && (
          <Box sx={{ mt: 2 }}>
            <Typography variant="body2" sx={{ mb: 1 }}>
              Your new backup codes. The old ones no longer work. Save these somewhere safe, because you won't see them again.
            </Typography>
            <Box
              component="ul"
              sx={{
                listStyle: 'none', m: 0, p: 2, display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 1,
                border: `1px solid ${colors.mist}`, borderRadius: 1, fontFamily: 'monospace', fontSize: '1.1rem',
              }}
            >
              {backupCodes.map((c) => <li key={c}>{c}</li>)}
            </Box>
          </Box>
        )}
      </Box>
    </FamilyLayout>
  );
}