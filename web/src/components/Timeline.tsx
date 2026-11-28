import { Box, Typography } from '@mui/material';
import type { TimelineEvent } from '../api';
import { formatDate, timelineMark } from '../dates';
import { colors, inscription } from '../theme';

// The moments of their life, in order, hung along a bronze line:
// the same line as the dash at the top of the page.
export function Timeline({ events }: { events: TimelineEvent[] }) {
  return (
    <Box component="ol" sx={{ listStyle: 'none', m: 0, p: 0, position: 'relative' }}>
      {/* the spine */}
      <Box
        aria-hidden
        sx={{
          position: 'absolute',
          top: 8,
          bottom: 8,
          left: { xs: 74, sm: 94 },
          width: 3,
          borderRadius: 2,
          bgcolor: colors.bronze,
          opacity: 0.6,
        }}
      />
      {events.map((e) => (
        <Box
          component="li"
          key={e.id}
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '60px 1fr', sm: '80px 1fr' },
            columnGap: { xs: 4, sm: 5 },
            pb: 4,
            position: 'relative',
          }}
        >
          <Typography
            sx={{ fontFamily: inscription, fontSize: '1.15rem', textAlign: 'right', pt: '2px', color: colors.bronze }}
          >
            {timelineMark(e.eventDate, e.datePrecision)}
          </Typography>

          {/* marker on the line */}
          <Box
            aria-hidden
            sx={{
              position: 'absolute',
              left: { xs: 69, sm: 89 },
              top: 9,
              width: 13,
              height: 13,
              borderRadius: '50%',
              bgcolor: colors.limestone,
              border: `3px solid ${colors.bronze}`,
            }}
          />

          <Box>
            <Typography variant="h3" component="h3" sx={{ fontSize: '1.2rem' }}>
              {e.title}
            </Typography>
            {(e.eventDate || e.location) && (
              <Typography variant="body2" sx={{ color: 'text.secondary', mt: 0.25 }}>
                {[
                  e.datePrecision !== 'year' && e.datePrecision !== 'decade' ? formatDate(e.eventDate, e.datePrecision) : null,
                  e.location,
                ]
                  .filter(Boolean)
                  .join(', ')}
              </Typography>
            )}
            {e.description && (
              <Typography sx={{ mt: 1, whiteSpace: 'pre-line' }}>{e.description}</Typography>
            )}
          </Box>
        </Box>
      ))}
    </Box>
  );
}