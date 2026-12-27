import { ReactNode, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router';
import { Alert, Box, Button, Chip, Link, Skeleton, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { ApiError } from '../../api';
import { RequireAuth, useAuth } from '../../auth';
import { FamilyLayout } from '../../components/FamilyLayout';
import { timeAgo } from '../../dates';
import { CASE_KIND_LABELS, REPORT_REASONS, support, type CaseSummary } from '../../supportApi';
import { colors } from '../../theme';

// Only site support gets in. Everyone else is told plainly.
export function RequireStaff({ children }: { children: ReactNode }) {
  return (
    <RequireAuth>
      <StaffOnly>{children}</StaffOnly>
    </RequireAuth>
  );
}
function StaffOnly({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth();
  if (!user?.siteRole) {
    return <FamilyLayout><Alert severity="warning">This page is only for site support.</Alert></FamilyLayout>;
  }
  // Support needs the 6-digit sign-in code. It's set up on the server with
  // make-admin, never on the website, so a password alone can't add a phone.
  if (!user.mfaEnabled) {
    return (
      <FamilyLayout>
        <Alert severity="warning">
          Your sign-in code isn't set up yet. On the server, run <code>npm run make-admin -- {user.email}</code> and
          scan the QR code it shows. Then sign out and back in.
        </Alert>
      </FamilyLayout>
    );
  }
  // A login from before the code was turned on doesn't count.
  if (!user.mfa) {
    return (
      <FamilyLayout>
        <Alert severity="info" action={<Button color="inherit" onClick={signOut}>Sign out</Button>}>
          To open Support, sign out and sign in again with your 6-digit code.
        </Alert>
      </FamilyLayout>
    );
  }
  return <>{children}</>;
}

// /admin — the queue of support cases, oldest first so nobody waits too long.
export function Cases() {
  const [view, setView] = useState<'open' | 'closed'>('open');
  const [cases, setCases] = useState<CaseSummary[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'Support cases';
    setCases(null);
    support.cases(view).then((r) => setCases(r.cases)).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load cases'));
  }, [view]);

  return (
    <FamilyLayout width="lg">
      <Typography variant="h2" component="h1">Support cases</Typography>
      <Typography sx={{ color: 'text.secondary', mt: 0.5, mb: 3 }}>
        Disputes, next-of-kin requests, backups taking over and reports from visitors.
      </Typography>

      <ToggleButtonGroup exclusive size="small" value={view} onChange={(_, v) => v && setView(v)} sx={{ mb: 3 }}>
        <ToggleButton value="open" sx={{ textTransform: 'none' }}>Open</ToggleButton>
        <ToggleButton value="closed" sx={{ textTransform: 'none' }}>Closed</ToggleButton>
      </ToggleButtonGroup>

      {error && <Alert severity="error">{error}</Alert>}
      {!cases && !error && <Skeleton variant="rounded" height={200} />}
      {cases?.length === 0 && (
        <Typography sx={{ color: 'text.secondary', py: 4 }}>
          {view === 'open' ? 'Nothing waiting. New cases show up here and in your notifications.' : 'No closed cases yet.'}
        </Typography>
      )}

      {cases && cases.length > 0 && (
        <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {cases.map((c) => (
            <Box component="li" key={c.id} sx={{ borderTop: `1px solid ${colors.mist}`, '&:last-of-type': { borderBottom: `1px solid ${colors.mist}` } }}>
              <Link
                component={RouterLink}
                to={`/admin/cases/${c.id}`}
                underline="none"
                sx={{ display: 'flex', flexWrap: 'wrap', gap: { xs: 0.5, sm: 2 }, alignItems: 'baseline', py: 2, px: 1, color: 'text.primary', '&:hover': { bgcolor: 'rgba(122, 92, 50, 0.06)' } }}
              >
                <Box sx={{ flex: '1 1 320px', minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 600 }}>
                    {CASE_KIND_LABELS[c.kind]}
                    {c.reason ? `: ${REPORT_REASONS[c.reason].toLowerCase()}` : ''}
                  </Typography>
                  <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                    Memorial for {c.firstName} {c.lastName}, from {c.openedByName}
                  </Typography>
                </Box>
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                  {c.fileCount > 0 && <Chip size="small" variant="outlined" label={`${c.fileCount} file${c.fileCount === 1 ? '' : 's'}`} />}
                  {c.status !== 'open' && <Chip size="small" label={c.status === 'resolved' ? 'Resolved' : 'Dismissed'} />}
                  <Typography variant="body2" sx={{ color: 'text.secondary', minWidth: 96, textAlign: 'right' }}>
                    {timeAgo(c.closedAt ?? c.createdAt)}
                  </Typography>
                </Box>
              </Link>
            </Box>
          ))}
        </Box>
            )}
    </FamilyLayout>
  );
}