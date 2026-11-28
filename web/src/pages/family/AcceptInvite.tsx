import { useEffect, useState } from 'react';
import { Link as RouterLink, useNavigate, useParams } from 'react-router';
import { Alert, Box, Button, Container, Skeleton, Typography } from '@mui/material';
import { ApiError, family } from '../../api';
import { useAuth } from '../../auth';
import { yearOf } from '../../dates';
import { colors, inscription } from '../../theme';

type Preview = Awaited<ReturnType<typeof family.invitePreview>>['invitation'];

// /invite/:token — where an invitation link leads.
export function AcceptInvite() {
  const { token = '' } = useParams();
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [invite, setInvite] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = 'You have been invited';
    family.invitePreview(token).then((r) => setInvite(r.invitation)).catch((e) => setError(e instanceof ApiError ? e.message : 'This invitation could not be opened'));
  }, [token]);

  async function accept() {
    setBusy(true);
    setError('');
    try {
      const { memorialId } = await family.acceptInvite(token);
      navigate(`/family/m/${memorialId}`, { replace: true });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The invitation could not be accepted');
      setBusy(false);
    }
  }

  const here = encodeURIComponent(`/invite/${token}`);
  const m = invite?.memorial;
  const years = m ? [yearOf(m.birthDate), yearOf(m.deathDate)].filter(Boolean).join(' – ') : '';
  const wrongAccount = user && invite && user.email.toLowerCase() !== invite.email.toLowerCase();

  return (
    <Container component="main" maxWidth="sm" sx={{ py: { xs: 8, sm: 12 }, textAlign: 'center' }}>
      {!invite && !error && <Skeleton variant="rounded" height={200} />}
      {error && !invite && (
        <>
          <Alert severity="error" sx={{ textAlign: 'left' }}>{error}</Alert>
          <Button component={RouterLink} to="/" sx={{ mt: 3 }}>Go to the home page</Button>
        </>
      )}
      {invite && m && (
        <>
          <Typography sx={{ color: 'text.secondary' }}>
            {invite.invitedByName} invited you to help look after the memorial for
          </Typography>
          <Typography sx={{ fontFamily: inscription, fontSize: { xs: '1.9rem', sm: '2.4rem' }, mt: 2 }}>
            {m.firstName} {m.lastName}
          </Typography>
          {years && <Typography sx={{ fontFamily: inscription, color: colors.bronze, fontSize: '1.2rem' }}>{years}</Typography>}
          <Typography sx={{ mt: 3, mb: 4 }}>
            {invite.role === 'owner'
              ? 'As a co-owner, you share full control. Big decisions, like taking the memorial down, need both owners to agree.'
              : 'As an editor, you can add stories, photos and timeline moments, and approve memories from visitors.'}
          </Typography>

          {error && <Alert severity="error" sx={{ mb: 3, textAlign: 'left' }}>{error}</Alert>}

          {!user && (
            <Box sx={{ display: 'flex', gap: 2, justifyContent: 'center', flexWrap: 'wrap' }}>
              <Button component={RouterLink} to={`/signup?next=${here}&email=${encodeURIComponent(invite.email)}`} variant="contained">
                Create an account to accept
              </Button>
              <Button component={RouterLink} to={`/signin?next=${here}&email=${encodeURIComponent(invite.email)}`} variant="outlined">
                I already have an account
              </Button>
            </Box>
          )}
          {wrongAccount && (
            <Alert severity="warning" sx={{ textAlign: 'left' }} action={<Button color="inherit" onClick={signOut}>Sign out</Button>}>
              This invitation was sent to {invite.email}, but you're signed in as {user!.email}.
            </Alert>
          )}
          {user && !wrongAccount && (
            <Button variant="contained" size="large" onClick={accept} disabled={busy}>
              {busy ? 'Joining…' : 'Accept invitation'}
            </Button>
          )}
        </>
      )}
    </Container>
  );
}