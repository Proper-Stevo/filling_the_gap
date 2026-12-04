import { ReactNode } from 'react';
import { Link as RouterLink } from 'react-router';
import { Box, Button, Container, Link, Typography } from '@mui/material';
import { useAuth } from '../auth';
import { NotificationBell } from './NotificationBell';
import { colors, inscription } from '../theme';

// The frame around every family page: a slim top bar and a content area.
export function FamilyLayout({ children, width = 'md' }: { children: ReactNode; width?: 'sm' | 'md' | 'lg' }) {
  const { user, signOut } = useAuth();
  return (
    <Box sx={{ minHeight: '100vh' }}>
      <Box
        component="header"
        sx={{ borderBottom: `1px solid ${colors.mist}`, bgcolor: colors.surface, position: 'sticky', top: 0, zIndex: 10 }}
      >
        <Container
          maxWidth={width}
          sx={{ display: 'flex', alignItems: 'center', gap: 2, minHeight: 60, justifyContent: 'space-between' }}
        >
          <Link
            component={RouterLink}
            to="/family"
            underline="none"
            sx={{ fontFamily: inscription, fontWeight: 500, color: 'text.primary', fontSize: '1.05rem', letterSpacing: '.03em' }}
          >
            Filling in the Dash
          </Link>
          {user && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              {user.siteRole && (
                <Button component={RouterLink} to="/admin" size="small" color="inherit" sx={{ fontWeight: 600 }}>
                  Support
                </Button>
              )}
              <NotificationBell />
              <Typography sx={{ display: { xs: 'none', sm: 'block' }, color: 'text.secondary', fontSize: '1rem' }}>
                {user.fullName}
              </Typography>
              <Button onClick={signOut} size="small" color="inherit">
                Sign out
              </Button>
            </Box>
          )}
        </Container>
      </Box>
      <Container component="main" maxWidth={width} sx={{ py: { xs: 4, sm: 6 } }}>
        {children}
      </Container>
    </Box>
  );
}