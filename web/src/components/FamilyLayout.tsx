import { ReactNode } from 'react';
import { Link as RouterLink } from 'react-router';
import { Box, Button, Container, Link } from '@mui/material';
import AccountCircleOutlined from '@mui/icons-material/AccountCircleOutlined';
import { useAuth } from '../auth';
import { NotificationBell } from './NotificationBell';
import { colors, inscription } from '../theme';
import { ConfirmEmailNotice } from './ConfirmEmailNotice';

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
              {/* Your name opens Your account (sign-in protection lives there).
                  On phones the name is hidden, so just the person icon shows. */}
              <Button
                component={RouterLink}
                to="/family/account"
                size="small"
                color="inherit"
                aria-label="Your account"
                startIcon={<AccountCircleOutlined />}
                sx={{
                  textTransform: 'none',
                  fontSize: '1rem',
                  fontWeight: 400,
                  color: 'text.secondary',
                  minWidth: 0,
                  '& .MuiButton-startIcon': { mr: { xs: 0, sm: 1 }, ml: { xs: 0, sm: -0.5 } },
                }}
              >
                <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>{user.fullName}</Box>
              </Button>
              <Button onClick={signOut} size="small" color="inherit">
                Sign out
              </Button>
            </Box>
          )}
        </Container>
      </Box>
      <Container component="main" maxWidth={width} sx={{ py: { xs: 4, sm: 6 } }}>
        {user && user.emailConfirmed === false && <ConfirmEmailNotice email={user.email} />}
        {children}
      </Container>
    </Box>
  );
}