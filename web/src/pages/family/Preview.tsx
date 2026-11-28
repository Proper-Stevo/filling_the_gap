import { useEffect, useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router';
import { Alert, Box, Button, Container, Typography } from '@mui/material';
import ArrowBack from '@mui/icons-material/ArrowBack';
import { ApiError, family, type ManageData } from '../../api';
import { colors } from '../../theme';
import { LifeStoryView } from '../LifePage';

// /family/m/:id/preview — see the page exactly as visitors will, even while
// it's still a draft.
export function Preview() {
  const { id = '' } = useParams();
  const [data, setData] = useState<ManageData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    family.manage(id).then(setData).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the preview'));
  }, [id]);

  return (
    <>
      <Box sx={{ position: 'sticky', top: 0, zIndex: 10, bgcolor: colors.slate, color: '#fff' }}>
        <Container maxWidth="md" sx={{ display: 'flex', alignItems: 'center', gap: 2, minHeight: 52, justifyContent: 'space-between' }}>
          <Typography sx={{ fontSize: '1rem' }}>
            Preview{data?.memorial.status !== 'published' ? ' of your draft' : ''}: this is what visitors see
          </Typography>
          <Button component={RouterLink} to={`/family/m/${id}`} startIcon={<ArrowBack />} sx={{ color: '#fff', flexShrink: 0 }}>
            Back to editing
          </Button>
        </Container>
      </Box>
      {error && <Container sx={{ py: 6 }}><Alert severity="error">{error}</Alert></Container>}
      {data && <LifeStoryView story={data} preview />}
    </>
  );
}