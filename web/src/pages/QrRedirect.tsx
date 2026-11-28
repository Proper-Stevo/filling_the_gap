import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Box, CircularProgress } from '@mui/material';
import { api } from '../api';
import { NotFound } from './NotFound';

// What the QR code on a headstone opens: /q/7KX2P9
// Looks up the code and sends the visitor to the life page.
export function QrRedirect() {
  const { code = '' } = useParams();
  const navigate = useNavigate();
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    api
      .resolveQr(code)
      .then(({ slug }) => navigate(`/m/${slug}?via=qr`, { replace: true }))
      .catch(() => setMissing(true));
  }, [code, navigate]);

  if (missing) {
    return <NotFound message="This code doesn't lead to a memorial right now. The family may have made the page private." />;
  }
  return (
    <Box sx={{ minHeight: '60vh', display: 'grid', placeItems: 'center' }} aria-busy aria-label="Opening memorial">
      <CircularProgress />
    </Box>
  );
}