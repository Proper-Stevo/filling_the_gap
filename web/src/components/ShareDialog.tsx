import { useState } from 'react';
import {
  Box, Button, Dialog, DialogContent, IconButton, InputAdornment, Snackbar, TextField, Typography, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import Close from '@mui/icons-material/Close';
import ContentCopy from '@mui/icons-material/ContentCopy';
import Download from '@mui/icons-material/Download';
import IosShare from '@mui/icons-material/IosShare';
import { colors, inscription } from '../theme';

// The share panel on a life page: the QR code shown large (so people nearby can
// scan it off your screen), plus ways to send the link or save the code.
export function ShareDialog({
  open,
  onClose,
  slug,
  name,
  years,
}: {
  open: boolean;
  onClose: () => void;
  slug: string;
  name: string;
  years: string;
}) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const [notice, setNotice] = useState('');
  const link = `${window.location.origin}/m/${slug}`;
  const qrUrl = `/api/public/memorials/${encodeURIComponent(slug)}/qr.png`;
  const title = `${name}${years ? ` (${years})` : ''}`;
  const canShare = typeof navigator !== 'undefined' && Boolean(navigator.share);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setNotice('Link copied');
    } catch {
      setNotice('Press and hold the link to copy it');
    }
  }

  async function shareLink() {
    if (!canShare) return copyLink();
    try {
      await navigator.share({ title, text: `Remembering ${name}`, url: link });
    } catch {
      /* closed the share menu */
    }
  }

  // On phones this opens the share menu with the image (save to Photos, text it…).
  // On computers it downloads the image.
  async function saveQr() {
    try {
      const blob = await (await fetch(`${qrUrl}?size=1200`)).blob();
      const file = new File([blob], `${slug}-qr-code.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: `QR code for ${name}` });
        } catch {
          /* closed the share menu */
        }
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      setNotice('QR code saved');
    } catch {
      setNotice('The QR code could not be saved. Please try again.');
    }
  }

  return (
    <>
      <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs" fullScreen={phone} aria-labelledby="share-title">
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', p: 1 }}>
          <IconButton onClick={onClose} aria-label="Close"><Close /></IconButton>
        </Box>
        <DialogContent sx={{ textAlign: 'center', pt: 0, pb: 4, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <Typography id="share-title" sx={{ fontFamily: inscription, fontSize: '1.5rem', lineHeight: 1.25 }}>
            {name}
          </Typography>
          {years && <Typography sx={{ fontFamily: inscription, color: colors.bronze }}>{years}</Typography>}

          <Box
            sx={{
              mt: 3,
              width: { xs: 'min(78vw, 300px)', sm: 260 },
              aspectRatio: '1',
              bgcolor: '#fff',
              borderRadius: 2,
              border: `1px solid ${colors.mist}`,
              p: 1.5,
            }}
          >
            {open && (
              <Box component="img" src={`${qrUrl}?size=600`} alt={`QR code for ${name}'s memorial page`} sx={{ width: '100%', height: '100%', display: 'block' }} />
            )}
          </Box>
          <Typography variant="body2" sx={{ color: 'text.secondary', mt: 1.5, maxWidth: '30ch' }}>
            Point a phone camera at this code to open the page.
          </Typography>

          <Box sx={{ display: 'grid', gap: 1.5, width: '100%', maxWidth: 320, mt: 3 }}>
            <Button variant="contained" size="large" startIcon={canShare ? <IosShare /> : <ContentCopy />} onClick={shareLink}>
              {canShare ? 'Share link' : 'Copy link'}
            </Button>
            <Button variant="outlined" size="large" startIcon={<Download />} onClick={saveQr}>
              Save QR code
            </Button>
          </Box>

          <TextField
            size="small"
            value={link}
            label="Page address"
            sx={{ mt: 3, maxWidth: 360 }}
            slotProps={{
              htmlInput: { readOnly: true, onFocus: (e: React.FocusEvent<HTMLInputElement>) => e.target.select() },
              input: {
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton onClick={copyLink} aria-label="Copy page address" edge="end"><ContentCopy fontSize="small" /></IconButton>
                  </InputAdornment>
                ),
              },
            }}
          />
        </DialogContent>
      </Dialog>
      <Snackbar open={Boolean(notice)} autoHideDuration={2500} onClose={() => setNotice('')} message={notice} />
    </>
  );
}