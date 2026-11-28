import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router';
import { Alert, Box, Button, Chip, Link, Skeleton, Typography } from '@mui/material';
import Add from '@mui/icons-material/Add';
import { ApiError, family, type MyMemorial } from '../../api';
import { useAuth } from '../../auth';
import { FamilyLayout } from '../../components/FamilyLayout';
import { yearOf } from '../../dates';
import { colors, inscription } from '../../theme';

export const statusLabel = (m: { status: string; visibility: string }) =>
  m.status !== 'published' ? 'Draft' : m.visibility === 'public' ? 'Published, public' : 'Published, link only';

// /family — the memorials you look after.
export function Dashboard() {
  const { user } = useAuth();
  const [memorials, setMemorials] = useState<MyMemorial[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'Your memorials';
    family.me().then((r) => setMemorials(r.memorials)).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load your memorials'));
  }, []);

  return (
    <FamilyLayout>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 2, mb: 4 }}>
        <Box>
          <Typography variant="h2" component="h1">Your memorials</Typography>
          <Typography sx={{ color: 'text.secondary' }}>Welcome, {user?.fullName.split(' ')[0]}.</Typography>
        </Box>
        <Button component={RouterLink} to="/family/new" variant="contained" startIcon={<Add />}>
          Create a memorial
        </Button>
      </Box>

      {error && <Alert severity="error">{error}</Alert>}
      {!memorials && !error && <Skeleton variant="rounded" height={96} />}

      {memorials?.length === 0 && (
        <Box sx={{ py: 6, textAlign: 'center', border: `1px dashed ${colors.mist}`, borderRadius: 2 }}>
          <Typography sx={{ mb: 2 }}>You aren't looking after any memorials yet.</Typography>
          <Typography variant="body2" sx={{ color: 'text.secondary', maxWidth: '44ch', mx: 'auto', mb: 3 }}>
            Create one for someone you've lost, or ask the family to invite you to theirs.
          </Typography>
          <Button component={RouterLink} to="/family/new" variant="outlined" startIcon={<Add />}>
            Create a memorial
          </Button>
        </Box>
      )}

      {memorials && memorials.length > 0 && (
        <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {memorials.map((m) => {
            const years = [yearOf(m.birthDate), yearOf(m.deathDate)].filter(Boolean).join(' – ');
            return (
              <Box
                component="li"
                key={m.id}
                sx={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: 2,
                  py: 2.5,
                  borderTop: `1px solid ${colors.mist}`,
                  '&:last-of-type': { borderBottom: `1px solid ${colors.mist}` },
                }}
              >
                <Box sx={{ flex: '1 1 240px' }}>
                  <Link component={RouterLink} to={`/family/m/${m.id}`} sx={{ fontFamily: inscription, fontSize: '1.3rem', fontWeight: 500 }}>
                    {m.firstName} {m.lastName}
                  </Link>
                  {years && <Typography sx={{ color: 'text.secondary' }}>{years}</Typography>}
                </Box>
                <Chip size="small" label={statusLabel(m)} color={m.status === 'published' ? 'secondary' : 'default'} variant="outlined" />
                <Chip size="small" label={m.role === 'owner' ? 'Owner' : 'Editor'} variant="outlined" />
              </Box>
            );
          })}
        </Box>
      )}
    </FamilyLayout>
  );
}