import { useEffect } from 'react';
import { Link as RouterLink } from 'react-router';
import { Box, Button, Container, Typography } from '@mui/material';
import { colors } from '../theme';

export function NotFound({ message = "There's no page at this address." }: { message?: string }) {
  useEffect(() => {
    document.title = 'Page not found';
  }, []);

  return (
    <Container component="main" maxWidth="sm" sx={{ py: { xs: 10, sm: 14 }, textAlign: 'center' }}>
      <Box aria-hidden sx={{ width: 120, height: 3, bgcolor: colors.bronze, mx: 'auto', mb: 5, borderRadius: 2, opacity: 0.6 }} />
      <Typography variant="h2" component="h1" sx={{ mb: 2 }}>
        Page not found
      </Typography>
      <Typography sx={{ color: 'text.secondary', mb: 4 }}>{message}</Typography>
      <Button component={RouterLink} to="/" variant="outlined">
        Search memorials
      </Button>
    </Container>
  );
}