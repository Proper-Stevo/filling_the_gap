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
import { SecurityPreview } from './Account';

// /family/secure?next=… — an owner learns about the optional sign-in code and
// chooses. If they turn it on: scan, confirm, then save 2 backup codes.
//   ?step=scan    skip the explanation (from Your account)
//   ?required=1   the site requires it, so there is no "Not now"
export function Secure() {
  const { user, signIn } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get('next') || '/family';
  const required = params.get('required') === '1';
  const [stage, setStage] = useState<'intro' | 'scan'>(params.get('step') === 'scan' ? 'scan' : 'intro');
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
  }, []);

  // Only make a QR code once they choose to turn it on.
  useEffect(() => {
    if (stage !== 'scan' || setup || alreadyOn || user?.siteRole) return;
    account.codeSetup().then(setSetup).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not start the setup'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage]);

  if (alreadyOn) return <Navigate to={next} replace />;

  if (user?.siteRole) {
    return (
      <FamilyLayout width="sm">
        <Typography variant="h2" component="h1" sx={{ mb: 3 }}>Protect your account</Typography>
        <Alert severity="info">Site support codes are set up on the server with <code>npm run make-admin</code>.</Alert>
      </FamilyLayout>
    );
  }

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

  const skip = () => navigate(next, { replace: true });

  // ---------- The explanation, step by step ----------
  if (stage === 'intro') {
    const points: [string, string][] = [
      ['How you sign in now', 'With your email and password.'],
      [
        'What extra protection adds',
        "After your password, you also type a 6-digit code from a free app on your phone. The code changes every 30 seconds, so someone who learns your password still can't get in without your phone.",
      ],
      [
        'Why it matters for owners',
        'Owners can publish the memorial, invite family, and approve big changes like taking it down. This makes sure those choices really come from you.',
      ],
      [
        "What you'll need",
        "Your phone and about two minutes. We'll also give you 2 backup codes to keep somewhere safe, in case you ever lose your phone.",
      ],
    ];
    return (
      <FamilyLayout width="sm">
        <Typography variant="h2" component="h1">Protect your account</Typography>
        <Typography sx={{ color: 'text.secondary', mt: 1, mb: 4 }}>
          {required
            ? 'Owners on this site turn on a second lock before managing a memorial. Here is how it works.'
            : "You're in charge of a memorial, so here's an optional second lock for your account. Read through, then choose."}
        </Typography>

        <Box component="dl" sx={{ m: 0, display: 'grid', gap: 2.5 }}>
          {points.map(([title, text]) => (
            <div key={title}>
              <Typography component="dt" sx={{ fontWeight: 600 }}>{title}</Typography>
              <Typography component="dd" sx={{ m: 0, color: 'text.secondary' }}>{text}</Typography>
            </div>
          ))}
          <div>
            <Typography component="dt" sx={{ fontWeight: 600 }}>Change your mind any time</Typography>
            <Box component="dd" sx={{ m: 0 }}>
              <Typography sx={{ color: 'text.secondary', mb: 1.5 }}>
                Turn it on or off later: tap your name at the top of any page (on a phone, the person icon) to open
                Your account. The box there looks like this:
              </Typography>
              <SecurityPreview on={false} />
            </Box>
          </div>
        </Box>

        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 4 }}>
          <Button variant="contained" size="large" onClick={() => setStage('scan')}>Turn on protection</Button>
          {!required && <Button size="large" color="inherit" onClick={skip}>Not now</Button>}
        </Box>
      </FamilyLayout>
    );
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

  // ---------- Backup codes ----------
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
        <Typography variant="body2" sx={{ color: 'text.secondary', mt: 2 }}>
          You can get new backup codes, or turn protection off, from Your account.
        </Typography>
        <FormControlLabel
          sx={{ mt: 2, display: 'flex' }}
          control={<Checkbox checked={saved} onChange={(e) => setSaved(e.target.checked)} />}
          label="I've saved my backup codes"
        />
        <Button variant="contained" size="large" sx={{ mt: 2 }} disabled={!saved} onClick={skip}>
          Continue
        </Button>
      </FamilyLayout>
    );
  }

  // ---------- Scan and confirm ----------
  const grouped = setup?.secret.match(/.{1,4}/g)?.join(' ');
  return (
    <FamilyLayout width="sm">
      <Typography variant="h2" component="h1">Turn on protection</Typography>
      <Typography sx={{ color: 'text.secondary', mt: 1, mb: 4 }}>
        Three quick steps. After this, you'll sign in with your password and a 6-digit code from your phone.
      </Typography>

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
            {!required && <Button color="inherit" onClick={skip}>Not now</Button>}
          </Box>
        </li>
      </Box>
      {error && <Alert severity="error" sx={{ mt: 3 }}>{error}</Alert>}
    </FamilyLayout>
  );
}