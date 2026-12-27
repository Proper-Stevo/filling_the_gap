import { useEffect } from 'react';
import { Link as RouterLink } from 'react-router';
import { Box, Button, Typography } from '@mui/material';
import { useAuth } from '../../auth';
import { FamilyLayout } from '../../components/FamilyLayout';
import { colors } from '../../theme';

// /family/welcome — right after creating an account: is this person going to
// be in charge of a memorial (an owner), or helping with one?
export function Welcome() {
  const { user } = useAuth();
  useEffect(() => {
    document.title = 'Welcome';
  }, []);

  const card = {
    display: 'block',
    textAlign: 'left',
    p: 3,
    border: `1px solid ${colors.mist}`,
    borderRadius: 2,
    bgcolor: 'background.paper',
    textTransform: 'none',
    color: 'text.primary',
    fontWeight: 400,
    width: '100%',
  } as const;

  return (
    <FamilyLayout width="sm">
      <Typography variant="h2" component="h1">Welcome{user ? `, ${user.fullName.split(' ')[0]}` : ''}</Typography>
      <Typography sx={{ color: 'text.secondary', mt: 1, mb: 4 }}>
        Will you be the one in charge of a loved one's memorial?
      </Typography>

      <Box sx={{ display: 'grid', gap: 2 }}>
        <Button component={RouterLink} to="/family/secure?next=/family/new" sx={card}>
          <Typography sx={{ fontWeight: 600, fontSize: '1.15rem' }}>Yes, I'm in charge</Typography>
          <Typography variant="body2" sx={{ color: 'text.secondary', mt: 0.5 }}>
            You'll create the memorial and decide what it says. Because owners can approve big changes, like taking a
            memorial down, we'll lock your account with a code from your phone first. It takes about two minutes.
          </Typography>
        </Button>
        <Button component={RouterLink} to="/family" sx={card}>
          <Typography sx={{ fontWeight: 600, fontSize: '1.15rem' }}>No, I'm helping</Typography>
          <Typography variant="body2" sx={{ color: 'text.secondary', mt: 0.5 }}>
            Someone else is in charge. Use the invitation they sent you, or find the memorial and ask the family to let you help.
            You can always set up your own memorial later.
          </Typography>
        </Button>
      </Box>
    </FamilyLayout>
  );
}