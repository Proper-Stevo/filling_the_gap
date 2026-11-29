import { Box, Typography } from '@mui/material';
import { keyframes } from '@mui/material/styles';
import type { PublicMemorial } from '../api';
import { formatDate, yearOf, yearsLived } from '../dates';
import { colors, inscription } from '../theme';

// The top of the life page, laid out like a headstone:
// an oval portrait, the name, and the two dates joined by the dash.
// The dash draws itself once when the page opens.

const draw = keyframes`
  from { transform: scaleX(0); }
  to   { transform: scaleX(1); }
`;

export function fullName(m: PublicMemorial) {
  return [m.firstName, m.middleName, m.lastName, m.suffix].filter(Boolean).join(' ');
}

function Portrait({ m }: { m: PublicMemorial }) {
  const size = { width: { xs: 148, sm: 176 }, height: { xs: 190, sm: 226 } };
  const ring = {
    ...size,
    borderRadius: '50%',
    // A thin bronze frame, like the porcelain photos set into real headstones
    boxShadow: `0 0 0 4px ${colors.surface}, 0 0 0 6px ${colors.bronzeLight}`,
    mx: 'auto',
    mb: 4,
  };
  if (m.coverUrl) {
    return (
      <Box
        component="img"
        src={m.coverUrl}
        alt={`Portrait of ${m.firstName} ${m.lastName}`}
        sx={{ ...ring, display: 'block', objectFit: 'cover' }}
      />
    );
  }
  // No photo yet: show their initials instead.
  return (
    <Box
      aria-hidden
      sx={{
        ...ring,
        display: 'grid',
        placeItems: 'center',
        bgcolor: colors.mist,
        fontFamily: inscription,
        fontSize: { xs: '2.6rem', sm: '3rem' },
        color: colors.slateSoft,
      }}
    >
      {m.firstName[0]}
      {m.lastName[0]}
    </Box>
  );
}

function lifeLine(label: string, date: string | null, place: string | null) {
  if (!date && !place) return null;
  return [label, date && formatDate(date), place && `in ${place}`].filter(Boolean).join(' ');
}

export function Headstone({ m, children }: { m: PublicMemorial; children?: React.ReactNode }) {
  const born = yearOf(m.birthDate);
  const died = yearOf(m.deathDate);
  const years = yearsLived(m.birthDate, m.deathDate);
  const bornLine = lifeLine('Born', m.birthDate, m.birthPlace);
  const diedLine = lifeLine('Passed away', m.deathDate, m.deathPlace);

  return (
    <Box component="header" sx={{ textAlign: 'center', pt: { xs: 6, sm: 9 }, pb: 2, px: 2 }}>
      <Portrait m={m} />

      <Typography variant="h1" component="h1">
        {fullName(m)}
      </Typography>

      {(m.nickname || m.maidenName) && (
        <Typography sx={{ mt: 1.5, color: 'text.secondary', fontSize: '1.15rem' }}>
          {m.nickname && <>Known to many as {m.nickname}</>}
          {m.nickname && m.maidenName && <br />}
          {m.maidenName && <>Born {m.firstName} {m.maidenName}</>}
        </Typography>
      )}

      {(born || died) && (
        <Box
          sx={{
            mt: { xs: 4, sm: 5 },
            mx: 'auto',
            maxWidth: 560,
            display: 'grid',
            gridTemplateColumns: 'auto 1fr auto',
            alignItems: 'center',
            columnGap: { xs: 2, sm: 3 },
          }}
          aria-label={[born && `Born ${born}`, died && `died ${died}`].filter(Boolean).join(', ')}
        >
          <Typography component="span" sx={{ fontFamily: inscription, fontSize: { xs: '1.6rem', sm: '2rem' } }}>
            {born ?? ''}
          </Typography>

          {/* The dash */}
          <Box sx={{ position: 'relative' }}>
            <Box
              aria-hidden
              sx={{
                height: 3,
                borderRadius: 2,
                bgcolor: colors.bronze,
                transformOrigin: 'left center',
                animation: `${draw} 1.8s cubic-bezier(.6,.05,.2,1) .35s both`,
              }}
            />
            {years !== null && (
              <Typography
                component="span"
                sx={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  top: 12,
                  fontSize: '0.95rem',
                  color: colors.bronze,
                  fontStyle: 'italic',
                }}
              >
                {years} {years === 1 ? 'year' : 'years'}
              </Typography>
            )}
          </Box>

          <Typography component="span" sx={{ fontFamily: inscription, fontSize: { xs: '1.6rem', sm: '2rem' } }}>
            {died ?? ''}
          </Typography>
        </Box>
      )}

      {(bornLine || diedLine) && (
        <Typography variant="body2" sx={{ mt: years !== null ? 6 : 3, color: 'text.secondary' }}>
          {bornLine}
          {bornLine && diedLine && <br />}
          {diedLine}
        </Typography>
      )}

      {m.epitaph && (
        <Typography variant="subtitle1" sx={{ mt: 4, mx: 'auto', maxWidth: '32ch' }}>
          {m.epitaph}
        </Typography>
      )}

      {/* Anything the page puts here (the Share button) sits under the dates */}
      {children && <Box sx={{ mt: 4 }}>{children}</Box>}

      {/* The dash turns and carries on down the page, into their story */}
      <Box aria-hidden sx={{ width: 3, height: 56, bgcolor: colors.bronze, mx: 'auto', mt: 5, borderRadius: 2, opacity: 0.6 }} />
    </Box>
  );
}