import { FormEvent, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router';
import { Alert, Box, Button, Container, InputAdornment, Link, TextField, Typography } from '@mui/material';
import Search from '@mui/icons-material/Search';
import { api, ApiError, type SearchResult } from '../api';
import { yearOf } from '../dates';
import { colors, inscription } from '../theme';

// The front page: what this is, and a search for public memorials.
export function Home() {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [error, setError] = useState('');
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    document.title = 'Filling in the Dash';
  }, []);

  async function search(e: FormEvent) {
    e.preventDefault();
    if (q.trim().length < 2) return;
    setSearching(true);
    setError('');
    try {
      setResults((await api.search(q.trim())).results);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Search is not working right now. Please try again.');
    } finally {
      setSearching(false);
    }
  }

  return (
    <Container component="main" maxWidth="sm" sx={{ py: { xs: 8, sm: 12 } }}>
      <Box sx={{ textAlign: 'center' }}>
        <Box
          aria-hidden
          sx={{
            display: 'grid',
            gridTemplateColumns: 'auto 1fr auto',
            alignItems: 'center',
            columnGap: 2,
            maxWidth: 320,
            mx: 'auto',
            mb: 5,
            fontFamily: inscription,
            fontSize: '1.4rem',
            color: colors.slateSoft,
          }}
        >
          <span>1948</span>
          <Box sx={{ height: 3, bgcolor: colors.bronze, borderRadius: 2 }} />
          <span>2024</span>
        </Box>
        <Typography variant="h1" component="h1" sx={{ fontSize: 'clamp(1.9rem, 6vw, 2.8rem)' }}>
          Filling in the Dash
        </Typography>
        <Typography sx={{ mt: 3, color: 'text.secondary', fontSize: '1.2rem' }}>
          A headstone holds two dates. Everything that mattered happened in the dash between them.
          Families tell that story here, and anyone who visits the grave can scan the code and read it.
        </Typography>
      </Box>

      <Box component="form" onSubmit={search} sx={{ mt: 7 }} role="search">
        <TextField
          label="Find a memorial by name"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          slotProps={{
            input: {
              endAdornment: (
                <InputAdornment position="end">
                  <Button type="submit" startIcon={<Search />} disabled={searching || q.trim().length < 2}>
                    Search
                  </Button>
                </InputAdornment>
              ),
            },
          }}
        />
      </Box>

      {error && <Alert severity="error" sx={{ mt: 3 }}>{error}</Alert>}

      {results && (
        <Box sx={{ mt: 4 }} aria-live="polite">
          {results.length === 0 ? (
            <Typography sx={{ color: 'text.secondary' }}>
              No public memorials match “{q.trim()}”. Some families keep their page private, so it can only be opened with the QR code or a shared link.
            </Typography>
          ) : (
            <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {results.map((r) => {
                const years = [yearOf(r.birthDate), yearOf(r.deathDate)].filter(Boolean).join('–');
                return (
                  <Box component="li" key={r.slug} sx={{ py: 2, borderTop: `1px solid ${colors.mist}` }}>
                    <Link component={RouterLink} to={`/m/${r.slug}`} sx={{ fontSize: '1.2rem' }}>
                      {[r.firstName, r.middleName, r.lastName].filter(Boolean).join(' ')}
                    </Link>
                    {years && <Typography component="span" sx={{ ml: 1.5, color: 'text.secondary' }}>{years}</Typography>}
                    {r.cemeteryName && (
                      <Typography variant="body2" sx={{ color: 'text.secondary' }}>{r.cemeteryName}</Typography>
                    )}
                  </Box>
                );
              })}
            </Box>
          )}
        </Box>
      )}

      <Box sx={{ mt: 8, pt: 4, borderTop: `1px solid ${colors.mist}`, textAlign: 'center' }}>
        <Typography sx={{ color: 'text.secondary', mb: 2 }}>
          Creating a memorial for someone you've lost, or helping a family with theirs?
        </Typography>
        <Box sx={{ display: 'flex', gap: 2, justifyContent: 'center', flexWrap: 'wrap' }}>
          <Button component={RouterLink} to="/signup" variant="contained">Create a memorial</Button>
          <Button component={RouterLink} to="/family" variant="outlined">Family sign in</Button>
        </Box>
      </Box>
    </Container>
  );
}