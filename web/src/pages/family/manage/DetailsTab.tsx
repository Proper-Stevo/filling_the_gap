import { FormEvent, useState } from 'react';
import { Alert, Box, Button, FormControlLabel, Snackbar, Switch, TextField, Typography } from '@mui/material';
import { ApiError, family, type MemorialRecord } from '../../../api';
import type { TabProps } from '../Manage';

// The person's details: name, dates, the line under their name, the opening
// paragraph, and where they rest.

const TEXT_FIELDS = [
  'firstName', 'middleName', 'lastName', 'suffix', 'nickname', 'maidenName',
  'birthDate', 'birthPlace', 'deathDate', 'deathPlace', 'epitaph', 'summary',
  'cemeteryName', 'cemeteryAddress', 'plotLocation',
] as const;
type Field = (typeof TEXT_FIELDS)[number];

function initial(m: MemorialRecord) {
  return Object.fromEntries(TEXT_FIELDS.map((f) => [f, (m[f] as string | null) ?? ''])) as Record<Field, string>;
}

function Group({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <Box component="fieldset" sx={{ border: 0, p: 0, m: 0, mb: 5 }}>
      <Typography component="legend" variant="h3" sx={{ mb: hint ? 0.5 : 2 }}>{title}</Typography>
      {hint && <Typography variant="body2" sx={{ color: 'text.secondary', mb: 2 }}>{hint}</Typography>}
      <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>{children}</Box>
    </Box>
  );
}

export function DetailsTab({ data, reload }: TabProps) {
  const m = data.memorial;
  const [form, setForm] = useState(() => initial(m));
  const [allowTributes, setAllowTributes] = useState(m.allowTributes);
  const [ownersOnly, setOwnersOnly] = useState(m.tributesOwnersOnly);
  const isOwner = data.myRole === 'owner';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const start = initial(m);
  const changed = TEXT_FIELDS.filter((f) => form[f] !== start[f]);
  const dirty = changed.length > 0 || allowTributes !== m.allowTributes || ownersOnly !== m.tributesOwnersOnly;

  const field = (f: Field, label: string, extra: Record<string, unknown> = {}) => (
    <TextField
      label={label}
      value={form[f]}
      onChange={(e) => setForm((s) => ({ ...s, [f]: e.target.value }))}
      {...extra}
    />
  );
  const date = (f: Field, label: string) =>
    field(f, label, { type: 'date', slotProps: { inputLabel: { shrink: true } } });

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const body: Record<string, unknown> = {};
    for (const f of changed) body[f] = form[f].trim() === '' ? null : form[f].trim();
    if (allowTributes !== m.allowTributes) body.allowTributes = allowTributes;
    if (ownersOnly !== m.tributesOwnersOnly) body.tributesOwnersOnly = ownersOnly;
    try {
      await family.updateMemorial(m.id, body);
      await reload();
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Your changes could not be saved');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box component="form" onSubmit={save} sx={{ maxWidth: 760 }}>
      <Group title="Their name">
        {field('firstName', 'First name', { required: true })}
        {field('middleName', 'Middle name')}
        {field('lastName', 'Last name', { required: true })}
        {field('suffix', 'Suffix', { placeholder: 'Jr., Sr., III' })}
        {field('nickname', 'What people called them', { placeholder: 'Rosie, Pops, Tío Beto' })}
        {field('maidenName', 'Maiden name')}
      </Group>

      <Group title="The two dates">
        {date('birthDate', 'Date of birth')}
        {field('birthPlace', 'Where they were born')}
        {date('deathDate', 'Date of passing')}
        {field('deathPlace', 'Where they passed')}
      </Group>

      <Group title="In a few words" hint="The short line appears under their name. The opening paragraph starts their story.">
        <Box sx={{ gridColumn: '1 / -1' }}>
          {field('epitaph', 'Short line under their name', { placeholder: 'She never met a stranger.', slotProps: { htmlInput: { maxLength: 300 } } })}
        </Box>
        <Box sx={{ gridColumn: '1 / -1' }}>
          {field('summary', 'Opening paragraph', { multiline: true, minRows: 5, slotProps: { htmlInput: { maxLength: 10000 } } })}
        </Box>
      </Group>

      <Group title="Resting place" hint="Shown at the bottom of the page with a button for directions.">
        {field('cemeteryName', 'Cemetery name')}
        {field('plotLocation', 'Section, row or plot')}
        <Box sx={{ gridColumn: '1 / -1' }}>{field('cemeteryAddress', 'Cemetery address')}</Box>
      </Group>

      <Group title="Memories from visitors">
        <Box sx={{ gridColumn: '1 / -1' }}>
          <FormControlLabel
            control={<Switch checked={allowTributes} onChange={(e) => setAllowTributes(e.target.checked)} />}
            label="Let visitors share memories (you approve each one first)"
          />
        </Box>
        <Box sx={{ gridColumn: '1 / -1' }}>
          <FormControlLabel
            disabled={!isOwner || !allowTributes}
            control={<Switch checked={ownersOnly} onChange={(e) => setOwnersOnly(e.target.checked)} />}
            label={
              <Box>
                <Typography>Only owners approve memories</Typography>
                <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                  {isOwner ? 'When off, editors can approve them too.' : 'Only an owner can change this.'}
                </Typography>
              </Box>
            }
            sx={{ alignItems: 'flex-start', '& .MuiSwitch-root': { mt: -0.5 } }}
          />
        </Box>
      </Group>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      <Box
        sx={{
          position: 'sticky',
          bottom: 0,
          py: 2,
          bgcolor: 'background.default',
          borderTop: dirty ? '1px solid' : 'none',
          borderColor: 'divider',
          display: 'flex',
          gap: 2,
          alignItems: 'center',
        }}
      >
        <Button type="submit" variant="contained" disabled={!dirty || busy}>
          {busy ? 'Saving…' : 'Save changes'}
        </Button>
        {dirty && (
          <Button onClick={() => { setForm(initial(m)); setAllowTributes(m.allowTributes); setOwnersOnly(m.tributesOwnersOnly); }} color="inherit">
            Undo changes
          </Button>
        )}
      </Box>

      <Snackbar open={saved} autoHideDuration={2500} onClose={() => setSaved(false)} message="Changes saved" />
    </Box>
  );
}