import { FormEvent, useEffect, useState } from 'react';
import { Alert, Box, Button, Skeleton, TextField, Typography } from '@mui/material';
import { ApiError } from '../../api';
import { account } from '../../accountApi';
import { useAuth } from '../../auth';
import { FamilyLayout } from '../../components/FamilyLayout';
import { colors } from '../../theme';

// Shown the first time a support account opens Support: turn on the 6-digit
// sign-in code. Your account can step into any family's memorial, so it gets
// a second lock.
export function SetupCode() {
  const { signIn } = useAuth();
  const [setup, setSetup] = useState<{ secret: string; link: string; qr: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'Set up your sign-in code';
    account.codeSetup().then(setSetup).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not start the setup'));
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await account.codeEnable(code);
      signIn(r.token, r.user); // the page re-opens as Support
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That code did not work');
      setBusy(false);
    }
  }

  const grouped = setup?.secret.match(/.{1,4}/g)?.join(' ');

  return (
    <FamilyLayout width="sm">
      <Typography variant="h2" component="h1">Set up your sign-in code</Typography>
      <Typography sx={{ color: 'text.secondary', mt: 1, mb: 4 }}>
        Your support account can change any family's memorial, so it needs a second lock. From now on, signing in will ask for
        your password and a 6-digit code from an app on your phone.
      </Typography>

      <Box component="ol" sx={{ pl: 2.5, m: 0, display: 'grid', gap: 3, '& > li::marker': { color: colors.bronze, fontWeight: 600 } }}>
        <li>
          <Typography sx={{ fontWeight: 600 }}>Get an authenticator app</Typography>
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            Google Authenticator, Microsoft Authenticator, Authy or 1Password all work. On an iPhone, the built-in Passwords app works too.
          </Typography>
        </li>
        <li>
          <Typography sx={{ fontWeight: 600, mb: 1 }}>Scan this code with the app</Typography>
          {setup ? (
            <>
              <Box component="img" src={setup.qr} alt="QR code for your authenticator app" sx={{ width: 200, height: 200, display: 'block', bgcolor: '#fff', p: 1, borderRadius: 1, border: `1px solid ${colors.mist}` }} />
              <Typography variant="body2" sx={{ color: 'text.secondary', mt: 1.5 }}>
                Setting it up on this phone? <a href={setup.link}>Open in your app</a>, or type this key into it:
              </Typography>
              <Typography sx={{ fontFamily: 'monospace', fontSize: '1rem', letterSpacing: '.05em', mt: 0.5, overflowWrap: 'anywhere' }}>{grouped}</Typography>
            </>
          ) : (
            !error && <Skeleton variant="rounded" width={200} height={200} />
          )}
        </li>
        <li>
          <Typography sx={{ fontWeight: 600, mb: 1 }}>Type the 6-digit code the app shows</Typography>
          <Box component="form" onSubmit={submit} sx={{ display: 'grid', gap: 2, maxWidth: 320 }}>
            <TextField
              label="6-digit code"
              required
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              slotProps={{ htmlInput: { inputMode: 'numeric', pattern: '[0-9]{6}', style: { fontSize: '1.6rem', letterSpacing: '.35em' } } }}
            />
            <Button type="submit" variant="contained" disabled={busy || code.length !== 6 || !setup}>
              {busy ? 'Checking…' : 'Turn on and open Support'}
            </Button>
          </Box>
        </li>
      </Box>

      {error && <Alert severity="error" sx={{ mt: 3 }}>{error}</Alert>}
      <Typography variant="body2" sx={{ color: 'text.secondary', mt: 5 }}>
        Lost your phone later? Run <code>npm run make-admin -- your@email.com --reset-code</code> on the server, then set it up again.
      </Typography>
    </FamilyLayout>
  );
}