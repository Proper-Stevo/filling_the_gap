import { FormEvent, useEffect, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { Alert, Box, Button, Checkbox, FormControlLabel, Skeleton, TextField, Typography } from '@mui/material';
import ContentCopy from '@mui/icons-material/ContentCopy';
import Download from '@mui/icons-material/Download';
import { ApiError } from '../../api';
import { account } from '../../accountApi';
import { useAuth } from '../../auth';
import { FamilyLayout } from '../../components/FamilyLayout';
import { colors } from '../../theme';

// /family/secure?next=… — an owner turns on their 6-digit sign-in code, then
// saves 2 backup codes for if they ever lose their phone.
export function Secure() {
  const { user, signIn } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get('next') || '/family';
  const [setup, setSetup] = useState<{ secret: string; link: string; qr: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  const alreadyOn = Boolean(user?.mfaEnabled) && !backupCodes;

  useEffect(() => {
    document.title = 'Protect your account';
    if (alreadyOn || user?.siteRole) return;
    account.codeSetup().then(setSetup).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not start the setup'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (alreadyOn) return <Navigate to={next} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await account.codeEnable(code);
      setBackupCodes(r.backupCodes); // show them before moving on
      signIn(r.token, r.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That code did not work');
    } finally {
      setBusy(false);
    }
  }

  const codesText = backupCodes
    ? `Filling in the Dash backup codes for ${user?.email}\nEach code works once, if you lose your phone.\n\n${backupCodes.join('\n')}\n`
    : '';

  function download() {
    const url = URL.createObjectURL(new Blob([codesText], { type: 'text/plain' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'filling-in-the-dash-backup-codes.txt' });
    a.click();
    URL.revokeObjectURL(url);
  }

  // Step 2: backup codes
  if (backupCodes) {
    return (
      <FamilyLayout width="sm">
        <Typography variant="h2" component="h1">Save your backup codes</Typography>
        <Typography sx={{ color: 'text.secondary', mt: 1, mb: 3 }}>
          If you ever lose your phone, sign in with one of these instead of the 6-digit code. Each one works once.
          Keep them somewhere safe, like printed with your important papers. You won't see them again.
          (Lost those too? You can reset your code by email. It takes 48 hours, to keep your memorial safe.)
        </Typography>
        <Box
          component="ul"
          sx={{
            listStyle: 'none', m: 0, p: 3, display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 1.5,
            bgcolor: 'background.paper', border: `1px solid ${colors.mist}`, borderRadius: 2,
            fontFamily: 'monospace', fontSize: '1.15rem', letterSpacing: '.05em',
          }}
        >
          {backupCodes.map((c) => <li key={c}>{c}</li>)}
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 2 }}>
          <Button startIcon={<Download />} onClick={download}>Download</Button>
          <Button startIcon={<ContentCopy />} onClick={async () => { await navigator.clipboard.writeText(codesText); setCopied(true); }}>
            {copied ? 'Copied' : 'Copy'}
          </Button>
          <Button onClick={() => window.print()}>Print</Button>
        </Box>
        <FormControlLabel
          sx={{ mt: 3, display: 'flex' }}
          control={<Checkbox checked={saved} onChange={(e) => setSaved(e.target.checked)} />}
          label="I've saved my backup codes"
        />
        <Button variant="contained" size="large" sx={{ mt: 2 }} disabled={!saved} onClick={() => navigate(next, { replace: true })}>
          Continue
        </Button>
      </FamilyLayout>
    );
  }

  // Step 1: scan and confirm
  const grouped = setup?.secret.match(/.{1,4}/g)?.join(' ');
  return (
    <FamilyLayout width="sm">
      <Typography variant="h2" component="h1">Protect your account</Typography>
      <Typography sx={{ color: 'text.secondary', mt: 1, mb: 4 }}>
        As an owner, you can approve big changes to the memorial, so your account gets a second lock. When you sign in,
        you'll type your password and a 6-digit code from an app on your phone.
      </Typography>

      {user?.siteRole ? (
        <Alert severity="info">Site support codes are set up on the server with <code>npm run make-admin</code>.</Alert>
      ) : (
        <Box component="ol" sx={{ pl: 2.5, m: 0, display: 'grid', gap: 3, '& > li::marker': { color: colors.bronze, fontWeight: 600 } }}>
          <li>
            <Typography sx={{ fontWeight: 600 }}>Get an authenticator app</Typography>
            <Typography variant="body2" sx={{ color: 'text.secondary' }}>
              Google Authenticator or Microsoft Authenticator are free in the App Store and Google Play. On an iPhone, the built-in
              Passwords app works too.
            </Typography>
          </li>
          <li>
            <Typography sx={{ fontWeight: 600, mb: 1 }}>Scan this code with the app</Typography>
            {setup ? (
              <>
                <Box component="img" src={setup.qr} alt="QR code for your authenticator app" sx={{ width: 200, height: 200, display: 'block', bgcolor: '#fff', p: 1, borderRadius: 1, border: `1px solid ${colors.mist}` }} />
                <Typography variant="body2" sx={{ color: 'text.secondary', mt: 1.5 }}>
                  On this phone already? <a href={setup.link}>Open it in your app</a>, or type this key into the app:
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
                {busy ? 'Checking…' : 'Turn on'}
              </Button>
            </Box>
          </li>
        </Box>
      )}
      {error && <Alert severity="error" sx={{ mt: 3 }}>{error}</Alert>}
    </FamilyLayout>
  );
}