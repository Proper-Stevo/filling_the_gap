import { FormEvent, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel,
  IconButton, MenuItem, TextField, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import Add from '@mui/icons-material/Add';
import ArrowDownward from '@mui/icons-material/ArrowDownward';
import ArrowUpward from '@mui/icons-material/ArrowUpward';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import EditOutlined from '@mui/icons-material/EditOutlined';
import { ApiError, family, type StoryKind } from '../../../api';
import { colors } from '../../../theme';

// One reusable list editor for chapters, timeline moments, quick facts and
// people. Each kind passes in the fields it needs.

export type FieldDef = {
  name: string;
  label: string;
  type?: 'text' | 'multiline' | 'year' | 'date' | 'select' | 'checkbox';
  required?: boolean;
  placeholder?: string;
  helper?: string;
  options?: { value: string; label: string }[];
  defaultValue?: string | boolean;
  wide?: boolean; // takes the full row
  invert?: boolean; // checkbox means the opposite of the saved value ("Has passed away" = not living)
};

type Values = Record<string, string | boolean>;

function toForm(fields: FieldDef[], item?: Record<string, any>): Values {
  return Object.fromEntries(
    fields.map((f) => {
      const v = item?.[f.name];
      if (f.type === 'checkbox') return [f.name, f.invert ? v === false : Boolean(v ?? f.defaultValue)];
      return [f.name, v === null || v === undefined ? (f.defaultValue as string) ?? '' : String(v)];
    }),
  );
}

function toBody(fields: FieldDef[], values: Values) {
  const body: Record<string, unknown> = {};
  for (const f of fields) {
    const v = values[f.name];
    if (f.type === 'checkbox') body[f.name] = f.invert ? (v ? false : null) : Boolean(v);
    else if (f.type === 'year') body[f.name] = v === '' ? null : Number(v);
    else body[f.name] = typeof v === 'string' && v.trim() === '' ? null : typeof v === 'string' ? v.trim() : v;
  }
  return body;
}

export function ItemList({
  memorialId,
  kind,
  title,
  hint,
  addLabel,
  emptyText,
  items,
  fields,
  summary,
  reorderable = true,
  reload,
}: {
  memorialId: string;
  kind: StoryKind;
  title: string;
  hint?: string;
  addLabel: string;
  emptyText: string;
  items: Record<string, any>[];
  fields: FieldDef[];
  summary: (item: Record<string, any>) => { primary: string; secondary?: string };
  reorderable?: boolean;
  reload: () => Promise<void>;
}) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const [editing, setEditing] = useState<Record<string, any> | 'new' | null>(null);
  const [values, setValues] = useState<Values>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function open(item: Record<string, any> | 'new') {
    setEditing(item);
    setValues(toForm(fields, item === 'new' ? undefined : item));
    setError('');
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body = toBody(fields, values);
      if (editing === 'new') await family.addItem(memorialId, kind, body);
      else if (editing) await family.updateItem(memorialId, kind, editing.id, body);
      await reload();
      setEditing(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'This could not be saved');
    } finally {
      setBusy(false);
    }
  }

  async function remove(item: Record<string, any>) {
    if (!window.confirm(`Remove "${summary(item).primary}"? It stays in History for 30 days, where an owner can restore it.`)) return;
    await family.deleteItem(memorialId, kind, item.id);
    await reload();
  }

  async function move(index: number, by: number) {
    const ids = items.map((i) => i.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + by, 0, moved);
    await family.reorder(memorialId, kind, ids);
    await reload();
  }

  return (
    <Box component="section" sx={{ mb: 7 }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 1, mb: 1 }}>
        <Typography variant="h3" component="h2">{title}</Typography>
        <Button startIcon={<Add />} onClick={() => open('new')}>{addLabel}</Button>
      </Box>
      {hint && <Typography variant="body2" sx={{ color: 'text.secondary', mb: 2 }}>{hint}</Typography>}

      {items.length === 0 ? (
        <Typography sx={{ color: 'text.secondary', py: 3, px: 2, border: `1px dashed ${colors.mist}`, borderRadius: 1 }}>
          {emptyText}
        </Typography>
      ) : (
        <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {items.map((item, i) => {
            const s = summary(item);
            return (
              <Box
                component="li"
                key={item.id}
                sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 1.5, borderTop: `1px solid ${colors.mist}`, '&:last-of-type': { borderBottom: `1px solid ${colors.mist}` } }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{s.primary}</Typography>
                  {s.secondary && (
                    <Typography variant="body2" sx={{ color: 'text.secondary', overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                      {s.secondary}
                    </Typography>
                  )}
                </Box>
                {reorderable && items.length > 1 && (
                  <Box sx={{ display: 'flex' }}>
                    <Tooltip title="Move up"><span><IconButton size="small" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><ArrowUpward fontSize="small" /></IconButton></span></Tooltip>
                    <Tooltip title="Move down"><span><IconButton size="small" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><ArrowDownward fontSize="small" /></IconButton></span></Tooltip>
                  </Box>
                )}
                <Tooltip title="Edit"><IconButton onClick={() => open(item)} aria-label={`Edit ${s.primary}`}><EditOutlined /></IconButton></Tooltip>
                <Tooltip title="Remove"><IconButton onClick={() => remove(item)} aria-label={`Remove ${s.primary}`}><DeleteOutline /></IconButton></Tooltip>
              </Box>
            );
          })}
        </Box>
      )}

      <Dialog open={editing !== null} onClose={() => !busy && setEditing(null)} fullWidth maxWidth="sm" fullScreen={phone}>
        <Box component="form" onSubmit={save} sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
          <DialogTitle>{editing === 'new' ? addLabel : `Edit ${title.toLowerCase()}`}</DialogTitle>
          <DialogContent sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, pt: '8px !important' }}>
            {fields.map((f) => {
              const wide = f.wide || f.type === 'multiline' || f.type === 'checkbox';
              const common = { sx: wide ? { gridColumn: '1 / -1' } : undefined };
              if (f.type === 'checkbox') {
                return (
                  <FormControlLabel
                    key={f.name}
                    {...common}
                    control={<Checkbox checked={Boolean(values[f.name])} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.checked }))} />}
                    label={f.label}
                  />
                );
              }
              return (
                <TextField
                  key={f.name}
                  {...common}
                  label={f.label}
                  required={f.required}
                  placeholder={f.placeholder}
                  helperText={f.helper}
                  select={f.type === 'select'}
                  multiline={f.type === 'multiline'}
                  minRows={f.type === 'multiline' ? 6 : undefined}
                  type={f.type === 'year' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                  slotProps={{
                    inputLabel: f.type === 'date' ? { shrink: true } : undefined,
                    htmlInput: f.type === 'year' ? { min: 1000, max: 2200, inputMode: 'numeric' } : undefined,
                  }}
                  value={values[f.name] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                >
                  {f.options?.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
                </TextField>
              );
            })}
            {error && <Alert severity="error" sx={{ gridColumn: '1 / -1' }}>{error}</Alert>}
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2, mt: 'auto' }}>
            <Button onClick={() => setEditing(null)} color="inherit" disabled={busy}>Cancel</Button>
            <Button type="submit" variant="contained" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
          </DialogActions>
        </Box>
      </Dialog>
    </Box>
  );
}