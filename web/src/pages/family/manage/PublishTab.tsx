import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, FormControlLabel, IconButton, InputAdornment, Radio, RadioGroup, Snackbar, TextField, Typography,
} from '@mui/material';
import ContentCopy from '@mui/icons-material/ContentCopy';
import Download from '@mui/icons-material/Download';
import OpenInNew from '@mui/icons-material/OpenInNew';
import { ApiError, family } from '../../../api';
import { colors } from '../../../theme';
import type { TabProps } from '../Manage';

type Choice = 'draft' | 'unlisted' | 'public';

const CHOICES: { value: Choice; label: string; help: string }[] = [
  { value: 'draft', label: 'Draft', help: 'Only the people who look after this memorial can see it.' },
  { value: 'unlisted', label: 'Published, link only', help: 'Anyone with the QR code or the link can read it. It does not show up in search.' },
  { value: 'public', label: 'Published, searchable', help: 'Anyone can read it, and people can find it by searching their name.' },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Box component="section" sx={{ mb: 7 }}>
      <Typography variant="h3" component="h2" sx={{ mb: 2 }}>{title}</Typography>
      {children}
    </Box>
  );
}

// Who can see the page, the QR code for the headstone, and the big decisions.
export function PublishTab({ data, reload }: TabProps) {
  const m = data.memorial;
  const id = m.id;
  const isOwner = data.myRole === 'owner';
  const current: Choice = m.status !== 'published' ? 'draft' : m.visibility === 'public' ? 'public' : 'unlisted';
  const [choice, setChoice] = useState<Choice>(current);
  const [qr, setQr] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [slug, setSlug] = useState(m.slug);
  const ownerCount = data.members.filter((x) => x.role === 'owner').length;

  useEffect(() => {
    let url = '';
    family.qrImage(id, 'png', 600).then((blob) => {
      url = URL.createObjectURL(blob);
      setQr(url);
    }).catch(() => setQr(''));
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [id]);

  async function savePublishing() {
    setBusy(true);
    setError('');
    try {
      await family.setPublishing(id, choice === 'draft'
        ? { status: 'draft', visibility: 'private' }
        : { status: 'published', visibility: choice });
      await reload();
      setNotice(choice === 'draft' ? 'Saved as a draft' : 'Published');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  async function download(format: 'png' | 'svg') {
    const blob = await family.qrImage(id, format, 2048);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${m.slug}-qr-code.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function request(action: 'delete_memorial' | 'change_slug', payload?: Record<string, string>) {
    setError('');
    try {
      const res = await family.requestApproval(id, { action, payload });
      if (res.approval.status === 'executed' && action === 'delete_memorial') {
        window.location.href = '/family';
        return;
      }
      await reload();
      setNotice(res.message);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'That did not work');
    }
  }

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setNotice('Link copied');
  };

  return (
    <Box sx={{ maxWidth: 760 }}>
      {error && <Alert severity="error" sx={{ mb: 3 }} onClose={() => setError('')}>{error}</Alert>}

      <Section title="Who can see this page">
        {!isOwner && <Alert severity="info" sx={{ mb: 2 }}>Only an owner can change this.</Alert>}
        <RadioGroup value={choice} onChange={(e) => setChoice(e.target.value as Choice)}>
          {CHOICES.map((c) => (
            <FormControlLabel
              key={c.value}
              value={c.value}
              disabled={!isOwner}
              control={<Radio />}
              sx={{ alignItems: 'flex-start', mb: 1.5, '& .MuiRadio-root': { pt: 0.5 } }}
              label={
                <Box>
                  <Typography sx={{ fontWeight: 600 }}>{c.label}</Typography>
                  <Typography variant="body2" sx={{ color: 'text.secondary' }}>{c.help}</Typography>
                </Box>
              }
            />
          ))}
        </RadioGroup>
        {isOwner && (
          <Button variant="contained" onClick={savePublishing} disabled={busy || choice === current} sx={{ mt: 1 }}>
            {choice === 'draft' ? 'Save as draft' : current === 'draft' ? 'Publish' : 'Save'}
          </Button>
        )}
      </Section>

      <Section title="QR code for the headstone">
        <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 3, alignItems: { sm: 'flex-start' } }}>
          <Box sx={{ width: 200, height: 200, flexShrink: 0, bgcolor: '#fff', border: `1px solid ${colors.mist}`, borderRadius: 1, p: 1 }}>
            {qr && <Box component="img" src={qr} alt="QR code for this memorial" sx={{ width: '100%', height: '100%' }} />}
          </Box>
          <Box>
            <Typography>
              Scanning this code opens the life page. It points to a permanent short link, so it keeps working even if
              you change the page later, and you never need to reprint it.
            </Typography>
            {current === 'draft' && (
              <Alert severity="warning" sx={{ mt: 2 }}>The page is still a draft, so scanning the code won't show anything yet.</Alert>
            )}
            <Box sx={{ display: 'flex', gap: 1, mt: 2, flexWrap: 'wrap' }}>
              <Button variant="outlined" startIcon={<Download />} onClick={() => download('png')}>Download image (PNG)</Button>
              <Button variant="outlined" startIcon={<Download />} onClick={() => download('svg')}>Download for engraving (SVG)</Button>
            </Box>
            <Typography variant="body2" sx={{ color: 'text.secondary', mt: 1.5 }}>
              Use the PNG for printing and the SVG for a monument company making a metal or stone plate.
            </Typography>
          </Box>
        </Box>
      </Section>

      <Section title="Links">
        <Box sx={{ display: 'grid', gap: 2 }}>
          {[{ label: 'Page address', value: data.links.page }, { label: 'QR code address', value: data.links.qr }].map((l) => (
            <TextField
              key={l.label}
              label={l.label}
              value={l.value}
              slotProps={{
                htmlInput: { readOnly: true },
                input: {
                  endAdornment: (
                    <InputAdornment position="end">
                      <IconButton onClick={() => copy(l.value)} aria-label={`Copy ${l.label}`}><ContentCopy /></IconButton>
                      <IconButton href={l.value} target="_blank" rel="noopener" aria-label={`Open ${l.label}`}><OpenInNew /></IconButton>
                    </InputAdornment>
                  ),
                },
              }}
            />
          ))}
        </Box>
        <Typography variant="body2" sx={{ color: 'text.secondary', mt: 2 }}>
          Visits: {data.visits.total} in all, {data.visits.fromQr} from the QR code, {data.visits.last30Days} in the last 30 days.
        </Typography>
      </Section>

      {isOwner && (
        <Section title="Big decisions">
          <Typography variant="body2" sx={{ color: 'text.secondary', mb: 3 }}>
            {ownerCount > 1
              ? 'These need both owners to agree. The other owner will see your request.'
              : 'You are the only owner, so these happen right away.'}
          </Typography>

          <Typography sx={{ fontWeight: 600, mb: 1 }}>Change the page address</Typography>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'flex-start', mb: 4 }}>
            <TextField
              size="small"
              value={slug}
              onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))}
              helperText="Lowercase letters, numbers and dashes. The QR code keeps working."
              slotProps={{ input: { startAdornment: <InputAdornment position="start">/m/</InputAdornment> } }}
              sx={{ flex: '1 1 260px' }}
            />
            <Button variant="outlined" disabled={slug === m.slug || slug.length < 3} onClick={() => request('change_slug', { newSlug: slug })}>
              {ownerCount > 1 ? 'Ask to change' : 'Change address'}
            </Button>
          </Box>

          <Typography sx={{ fontWeight: 600, mb: 1 }}>Take down this memorial</Typography>
          <Typography variant="body2" sx={{ color: 'text.secondary', mb: 1.5 }}>
            The page and QR code stop working. The family's content is kept for a while in case it was a mistake.
          </Typography>
          <Button
            variant="outlined"
            color="error"
            onClick={() => {
              if (window.confirm(ownerCount > 1
                ? 'Ask the other owner to agree to taking this memorial down?'
                : 'Take this memorial down now? Visitors will no longer be able to see it.')) {
                request('delete_memorial');
              }
            }}
          >
            {ownerCount > 1 ? 'Ask to take it down' : 'Take it down'}
          </Button>
        </Section>
      )}

      <Snackbar open={Boolean(notice)} autoHideDuration={3500} onClose={() => setNotice('')} message={notice} />
    </Box>
  );
}