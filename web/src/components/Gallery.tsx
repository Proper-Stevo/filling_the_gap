import { useCallback, useEffect, useState } from 'react';
import { Box, ButtonBase, Dialog, IconButton, Link, Typography } from '@mui/material';
import ChevronLeft from '@mui/icons-material/ChevronLeft';
import ChevronRight from '@mui/icons-material/ChevronRight';
import Close from '@mui/icons-material/Close';
import type { Media } from '../api';
import { formatDate } from '../dates';
import { colors } from '../theme';

function caption(m: Media) {
  const when = m.takenOn ? formatDate(m.takenOn, m.takenPrecision ?? 'day') : null;
  return [m.caption, when].filter(Boolean).join(', ');
}

// Photos in a grid. Tap one to see it large, with arrows to move through them.
// Videos, recordings and documents are listed below the photos.
export function Gallery({ media }: { media: Media[] }) {
  const photos = media.filter((m) => m.kind === 'photo');
  const videos = media.filter((m) => m.kind === 'video');
  const audio = media.filter((m) => m.kind === 'audio');
  const docs = media.filter((m) => m.kind === 'document');
  const [open, setOpen] = useState<number | null>(null);

  const step = useCallback(
    (by: number) => setOpen((i) => (i === null ? i : (i + by + photos.length) % photos.length)),
    [photos.length],
  );

  useEffect(() => {
    if (open === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') step(1);
      if (e.key === 'ArrowLeft') step(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, step]);

  const current = open !== null ? photos[open] : null;

  return (
    <>
      {photos.length > 0 && (
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(3, 1fr)' },
            gap: { xs: 1, sm: 1.5 },
          }}
        >
          {photos.map((p, i) => (
            <ButtonBase
              key={p.id}
              onClick={() => setOpen(i)}
              aria-label={`Open photo${p.caption ? `: ${p.caption}` : ''}`}
              sx={{ display: 'block', aspectRatio: '1', overflow: 'hidden', borderRadius: 1, bgcolor: colors.mist }}
            >
              <Box
                component="img"
                src={p.thumbnailUrl}
                alt={p.caption ?? ''}
                loading="lazy"
                sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
            </ButtonBase>
          ))}
        </Box>
      )}

      {videos.map((v) => (
        <Box key={v.id} component="figure" sx={{ m: 0, mt: 3 }}>
          <Box component="video" src={v.url} controls preload="metadata" sx={{ width: '100%', borderRadius: 1, bgcolor: '#000' }} />
          {caption(v) && <Typography component="figcaption" variant="body2" sx={{ mt: 1, color: 'text.secondary' }}>{caption(v)}</Typography>}
        </Box>
      ))}

      {audio.map((a) => (
        <Box key={a.id} component="figure" sx={{ m: 0, mt: 3 }}>
          {caption(a) && <Typography component="figcaption" sx={{ mb: 1 }}>{caption(a)}</Typography>}
          <Box component="audio" src={a.url} controls preload="metadata" sx={{ width: '100%' }} />
        </Box>
      ))}

      {docs.length > 0 && (
        <Box component="ul" sx={{ mt: 3, pl: 3 }}>
          {docs.map((d) => (
            <li key={d.id}>
              <Link href={d.url} target="_blank" rel="noopener">{d.caption || 'Open document'}</Link>
            </li>
          ))}
        </Box>
      )}

      <Dialog
        open={current !== null}
        onClose={() => setOpen(null)}
        fullWidth
        maxWidth="lg"
        slotProps={{ paper: { sx: { bgcolor: colors.slate, color: '#fff', m: { xs: 1, sm: 4 } } } }}
      >
        {current && (
          <Box sx={{ position: 'relative', p: { xs: 1, sm: 2 } }}>
            <IconButton onClick={() => setOpen(null)} aria-label="Close" sx={{ position: 'absolute', top: 8, right: 8, color: '#fff', zIndex: 1, bgcolor: 'rgba(0,0,0,.35)' }}>
              <Close />
            </IconButton>
            <Box
              component="img"
              src={current.url}
              alt={current.caption ?? ''}
              sx={{ display: 'block', width: '100%', maxHeight: '78vh', objectFit: 'contain' }}
            />
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1.5 }}>
              {photos.length > 1 && (
                <IconButton onClick={() => step(-1)} aria-label="Previous photo" sx={{ color: '#fff' }}>
                  <ChevronLeft />
                </IconButton>
              )}
              <Typography sx={{ flex: 1, textAlign: 'center', fontSize: '1rem' }}>
                {caption(current)}
              </Typography>
              {photos.length > 1 && (
                <IconButton onClick={() => step(1)} aria-label="Next photo" sx={{ color: '#fff' }}>
                  <ChevronRight />
                </IconButton>
              )}
            </Box>
          </Box>
        )}
      </Dialog>
    </>
  );
}