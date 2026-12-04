import { ReactNode, useEffect, useState } from 'react';
import { Link as RouterLink, useParams, useSearchParams } from 'react-router';
import { Alert, Box, Button, Container, Link, Skeleton, Typography } from '@mui/material';
import IosShare from '@mui/icons-material/IosShare';
import Place from '@mui/icons-material/Place';
import QrCode2 from '@mui/icons-material/QrCode2';
import { api, ApiError, type LifeStory } from '../api';
import { Gallery } from '../components/Gallery';
import { Guestbook } from '../components/Guestbook';
import { fullName, Headstone } from '../components/Headstone';
import { ReportDialog } from '../components/ReportDialog';
import { ShareDialog } from '../components/ShareDialog';
import { Timeline } from '../components/Timeline';
import { yearOf } from '../dates';
import { colors } from '../theme';
import { NotFound } from './NotFound';

// One section of the story. Sections with nothing in them are left out.
function Section({ title, id, children }: { title: string; id: string; children: ReactNode }) {
  return (
    <Box component="section" aria-labelledby={id} sx={{ mt: { xs: 7, sm: 9 } }}>
      <Typography variant="h2" id={id} sx={{ mb: 3 }}>
        {title}
      </Typography>
      {children}
    </Box>
  );
}

function mapsLink(story: LifeStory['memorial']) {
  const q = story.latitude !== null && story.longitude !== null
    ? `${story.latitude},${story.longitude}`
    : [story.cemeteryName, story.cemeteryAddress].filter(Boolean).join(', ');
  return q ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` : null;
}

export function LifePage() {
  const { slug = '' } = useParams();
  const [params] = useSearchParams();
  const [story, setStory] = useState<LifeStory | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    let active = true;
    setStory(null);
    setError(null);
    api
      .lifeStory(slug, params.get('via') === 'qr')
      .then((s) => active && setStory(s))
      .catch((e) => active && setError(e));
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  if (error?.status === 404) return <NotFound message="This memorial isn't available. The family may have made it private or taken it down." />;
  if (error) {
    return (
      <Container maxWidth="sm" sx={{ py: 10 }}>
        <Alert severity="error" action={<Button color="inherit" onClick={() => window.location.reload()}>Try again</Button>}>
          {error.message}
        </Alert>
      </Container>
    );
  }
  if (!story) return <Loading />;
  return <LifeStoryView story={story} />;
}

// The life page layout itself. Used for visitors, and for the family's
// preview (preview=true hides the memory form and the share button).
export function LifeStoryView({ story, preview = false }: { story: LifeStory; preview?: boolean }) {
  const [sharing, setSharing] = useState(false);
  const [reporting, setReporting] = useState(false);
  const m = story.memorial;
  const years = [yearOf(m.birthDate), yearOf(m.deathDate)].filter(Boolean).join('–');

  useEffect(() => {
    document.title = `${preview ? 'Preview: ' : ''}${fullName(m)}${years ? ` (${years})` : ''}`;
  }, [m, years, preview]);

  const directions = mapsLink(m);
  const hasMedia = story.media.length > 0;

  return (
    <Box component="main">
      <Headstone m={m}>
        {/* Not in the family's preview: a draft has no public QR code yet */}
        {!preview && (
          <Button variant="outlined" startIcon={<QrCode2 />} onClick={() => setSharing(true)}>
            Share or show QR code
          </Button>
        )}
      </Headstone>

      <Container maxWidth="md" sx={{ pb: 10 }}>
        <Box sx={{ maxWidth: 680, mx: 'auto' }}>
          {m.summary && (
            <Typography sx={{ fontSize: { xs: '1.2rem', sm: '1.3rem' }, lineHeight: 1.75, whiteSpace: 'pre-line', mt: 2 }}>
              {m.summary}
            </Typography>
          )}

          {story.facts.length > 0 && (
            <Box
              component="dl"
              sx={{
                mt: 6,
                mb: 0,
                pl: 3,
                borderLeft: `3px solid ${colors.bronzeLight}`,
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', sm: '10rem 1fr' },
                columnGap: 3,
                rowGap: { xs: 0.25, sm: 1.25 },
                '& dt': { color: 'text.secondary', fontSize: '1rem', mt: { xs: 1.5, sm: 0 } },
                '& dt:first-of-type': { mt: 0 },
                '& dd': { m: 0, fontSize: '1.05rem' },
              }}
            >
              {story.facts.map((f) => (
                <Box key={f.id} sx={{ display: 'contents' }}>
                  <dt>{f.label}</dt>
                  <dd>{f.value}</dd>
                </Box>
              ))}
            </Box>
          )}

          {story.chapters.length > 0 && (
            <Section title="Life story" id="story">
              {story.chapters.map((c) => (
                <Box key={c.id} component="article" sx={{ '& + &': { mt: 5 } }}>
                  <Typography variant="h3" component="h3">
                    {c.title}
                  </Typography>
                  {(c.startYear || c.endYear) && (
                    <Typography variant="body2" sx={{ color: colors.bronze, mt: 0.5 }}>
                      {c.startYear}
                      {c.endYear && c.endYear !== c.startYear ? `–${c.endYear}` : ''}
                    </Typography>
                  )}
                  {c.body && <Typography sx={{ mt: 1.5, whiteSpace: 'pre-line' }}>{c.body}</Typography>}
                </Box>
              ))}
            </Section>
          )}

          {story.timeline.length > 0 && (
            <Section title="Through the years" id="timeline">
              <Timeline events={story.timeline} />
            </Section>
          )}
        </Box>

        {hasMedia && (
          <Section title="Photos and keepsakes" id="photos">
            <Gallery media={story.media} />
          </Section>
        )}

        <Box sx={{ maxWidth: 680, mx: 'auto' }}>
          {story.relationships.length > 0 && (
            <Section title="Family and friends" id="family">
              <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, display: 'grid', gap: 1.5 }}>
                {story.relationships.map((p) => (
                  <Box component="li" key={p.id} sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1, alignItems: 'baseline' }}>
                    {p.relatedSlug ? (
                      <Link component={RouterLink} to={`/m/${p.relatedSlug}`} sx={{ fontSize: '1.1rem' }}>
                        {p.personName}
                      </Link>
                    ) : (
                      <Typography component="span" sx={{ fontWeight: 600 }}>{p.personName}</Typography>
                    )}
                    <Typography component="span" sx={{ color: 'text.secondary' }}>
                      {p.relationship}
                      {p.isLiving === false ? ' (passed away)' : ''}
                    </Typography>
                  </Box>
                ))}
              </Box>
            </Section>
          )}

          {(m.cemeteryName || m.cemeteryAddress) && (
            <Section title="Resting place" id="resting-place">
              {m.cemeteryName && <Typography sx={{ fontWeight: 600 }}>{m.cemeteryName}</Typography>}
              {m.cemeteryAddress && <Typography>{m.cemeteryAddress}</Typography>}
              {m.plotLocation && <Typography sx={{ color: 'text.secondary' }}>{m.plotLocation}</Typography>}
              {directions && (
                <Button href={directions} target="_blank" rel="noopener" variant="outlined" startIcon={<Place />} sx={{ mt: 2 }}>
                  Get directions
                </Button>
              )}
            </Section>
          )}

          {(m.allowTributes || story.tributes.length > 0) && (
            <Section title="Memories" id="memories">
              <Guestbook slug={m.slug} firstName={m.nickname || m.firstName} tributes={story.tributes} open={m.allowTributes && !preview} />
            </Section>
          )}

          <Box
            component="footer"
            sx={{
              mt: 10,
              pt: 4,
              borderTop: `1px solid ${colors.mist}`,
              display: 'flex',
              flexWrap: 'wrap',
              gap: 2,
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            {!preview ? (
              <Button onClick={() => setSharing(true)} startIcon={<IosShare />} variant="text">
                Share this page
              </Button>
            ) : <span />}
            <Link component={RouterLink} to="/" sx={{ color: 'text.secondary', fontWeight: 400 }}>
              Filling in the Dash
            </Link>
          </Box>
          {!preview && (
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: { xs: 1, sm: 3 }, mt: 2, mb: 2 }}>
              <Link component={RouterLink} to={`/family/claim/${m.slug}`} sx={{ color: 'text.secondary', fontWeight: 400, fontSize: '.95rem' }}>
                Family? Ask to help look after this page
              </Link>
              <Link component="button" type="button" onClick={() => setReporting(true)} sx={{ color: 'text.secondary', fontWeight: 400, fontSize: '.95rem' }}>
                Report this page
              </Link>
            </Box>
          )}
        </Box>
      </Container>

      {!preview && (
        <>
          <ShareDialog open={sharing} onClose={() => setSharing(false)} slug={m.slug} name={fullName(m)} years={years} />
          <ReportDialog open={reporting} onClose={() => setReporting(false)} slug={m.slug} name={fullName(m)} />
        </>
      )}
    </Box>
  );
}

function Loading() {
  return (
    <Box sx={{ textAlign: 'center', pt: 9, px: 2 }} aria-busy aria-label="Loading">
      <Skeleton variant="rounded" sx={{ width: 160, height: 206, borderRadius: '50%', mx: 'auto', mb: 4 }} />
      <Skeleton sx={{ mx: 'auto', width: 'min(420px, 80%)', height: 56 }} />
      <Skeleton sx={{ mx: 'auto', width: 'min(520px, 90%)', height: 40, mt: 3 }} />
      <Skeleton variant="rounded" sx={{ mx: 'auto', width: 'min(680px, 92%)', height: 140, mt: 8 }} />
    </Box>
  );
}