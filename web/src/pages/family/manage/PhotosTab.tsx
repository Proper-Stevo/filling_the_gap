import { useRef, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, IconButton,
  LinearProgress, TextField, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import AddPhotoAlternate from '@mui/icons-material/AddPhotoAlternate';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import EditOutlined from '@mui/icons-material/EditOutlined';
import Star from '@mui/icons-material/Star';
import StarBorder from '@mui/icons-material/StarBorder';
import { ApiError, family, type Media } from '../../../api';
import { colors } from '../../../theme';
import type { TabProps } from '../Manage';

function kindOf(file: File): Media['kind'] | null {
  if (file.type.startsWith('image/')) return 'photo';
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('audio/')) return 'audio';
  if (file.type === 'application/pdf') return 'document';
  return null;
}

// Width and height of a photo, so the page can lay it out without jumping.
function imageSize(file: File): Promise<{ width?: number; height?: number }> {
  return new Promise((resolve) => {
    if (!file.type.startsWith('image/')) return resolve({});
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { resolve({ width: img.naturalWidth, height: img.naturalHeight }); URL.revokeObjectURL(url); };
    img.onerror = () => { resolve({}); URL.revokeObjectURL(url); };
    img.src = url;
  });
}

type Upload = { name: string; state: 'uploading' | 'done' | 'failed'; message?: string };

export function PhotosTab({ data, reload }: TabProps) {
  const m = data.memorial;
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const input = useRef<HTMLInputElement>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [notSetUp, setNotSetUp] = useState(false);
  const [editing, setEditing] = useState<Media | null>(null);
  const [caption, setCaption] = useState('');
  const [takenOn, setTakenOn] = useState('');

  async function uploadFiles(files: FileList | null) {
    if (!files?.length) return;
    const list = Array.from(files);
    setUploads(list.map((f) => ({ name: f.name, state: 'uploading' })));
    const mark = (i: number, u: Partial<Upload>) => setUploads((all) => all.map((x, j) => (j === i ? { ...x, ...u } : x)));

    for (let i = 0; i < list.length; i++) {
      const file = list[i];
      const kind = kindOf(file);
      if (!kind) { mark(i, { state: 'failed', message: 'This kind of file is not supported' }); continue; }
      try {
        const { media, upload } = await family.uploadUrl(m.id, { kind, mimeType: file.type, sizeBytes: file.size });
        const put = await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: file });
        if (!put.ok) throw new ApiError(put.status, 'The file could not be uploaded to storage');
        await family.finishUpload(m.id, media.id, await imageSize(file));
        mark(i, { state: 'done' });
      } catch (err) {
        if (err instanceof ApiError && err.status === 503) {
          setNotSetUp(true);
          setUploads([]);
          return;
        }
        mark(i, { state: 'failed', message: err instanceof ApiError ? err.message : 'Upload failed' });
      }
    }
    if (input.current) input.current.value = '';
    await reload();
  }

  async function makeCover(p: Media) {
    await family.updateMemorial(m.id, { coverMediaId: m.coverMediaId === p.id ? null : p.id });
    await reload();
  }

  async function remove(p: Media) {
    if (!window.confirm('Remove this from the memorial? It stays in History for 30 days, where an owner can restore it.')) return;
    await family.deleteMedia(m.id, p.id);
    await reload();
  }

  function openEdit(p: Media) {
    setEditing(p);
    setCaption(p.caption ?? '');
    setTakenOn(p.takenOn ?? '');
  }

  async function saveEdit() {
    if (!editing) return;
    await family.updateMedia(m.id, editing.id, { caption: caption.trim() || null, takenOn: takenOn || null });
    setEditing(null);
    await reload();
  }

  return (
    <Box>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
        <Typography variant="h3" component="h2">Photos and keepsakes</Typography>
        <Button variant="contained" startIcon={<AddPhotoAlternate />} onClick={() => input.current?.click()}>
          Add photos or videos
        </Button>
        <input
          ref={input}
          type="file"
          hidden
          multiple
          accept="image/*,video/*,audio/*,application/pdf"
          onChange={(e) => uploadFiles(e.target.files)}
        />
      </Box>
      <Typography variant="body2" sx={{ color: 'text.secondary', mb: 3 }}>
        Photos up to 25 MB, videos up to 1 GB. Tap the star to use a photo as the portrait at the top of the page.
      </Typography>

      {notSetUp && (
        <Alert severity="info" sx={{ mb: 3 }}>
          Photo storage isn't connected yet, so uploads are turned off for now. Everything else on the memorial works.
          Storage gets set up before launch.
        </Alert>
      )}

      {uploads.length > 0 && (
        <Box sx={{ mb: 3, display: 'grid', gap: 1 }}>
          {uploads.map((u, i) => (
            <Box key={i}>
              <Typography variant="body2">{u.name}{u.state === 'done' ? ' — added' : u.state === 'failed' ? ` — ${u.message}` : ''}</Typography>
              {u.state === 'uploading' && <LinearProgress />}
            </Box>
          ))}
        </Box>
      )}

      {data.media.length === 0 ? (
        <Box sx={{ py: 6, textAlign: 'center', border: `1px dashed ${colors.mist}`, borderRadius: 2, color: 'text.secondary' }}>
          No photos yet. Old photos, scanned letters, videos and voice recordings all belong here.
        </Box>
      ) : (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(3, 1fr)', md: 'repeat(4, 1fr)' }, gap: 1.5 }}>
          {data.media.map((p) => {
            const isCover = m.coverMediaId === p.id;
            return (
              <Box key={p.id} sx={{ position: 'relative', borderRadius: 1, overflow: 'hidden', bgcolor: colors.mist }}>
                {p.kind === 'photo' ? (
                  <Box component="img" src={p.thumbnailUrl} alt={p.caption ?? ''} loading="lazy" sx={{ display: 'block', width: '100%', aspectRatio: '1', objectFit: 'cover' }} />
                ) : (
                  <Box sx={{ aspectRatio: '1', display: 'grid', placeItems: 'center', p: 2, textAlign: 'center' }}>
                    <Typography variant="body2">{p.kind === 'video' ? 'Video' : p.kind === 'audio' ? 'Recording' : 'Document'}</Typography>
                  </Box>
                )}
                {isCover && <Chip label="Portrait" size="small" color="primary" sx={{ position: 'absolute', top: 6, left: 6 }} />}
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', px: 0.5, bgcolor: colors.surface }}>
                  <Typography variant="body2" noWrap sx={{ px: 0.5, flex: 1, color: 'text.secondary', fontSize: '.85rem' }}>
                    {p.caption || 'No caption'}
                  </Typography>
                  {p.kind === 'photo' && (
                    <Tooltip title={isCover ? 'Stop using as portrait' : 'Use as portrait'}>
                      <IconButton size="small" onClick={() => makeCover(p)} aria-label="Use as portrait">
                        {isCover ? <Star fontSize="small" color="primary" /> : <StarBorder fontSize="small" />}
                      </IconButton>
                    </Tooltip>
                  )}
                  <Tooltip title="Edit caption"><IconButton size="small" onClick={() => openEdit(p)} aria-label="Edit caption"><EditOutlined fontSize="small" /></IconButton></Tooltip>
                  <Tooltip title="Remove"><IconButton size="small" onClick={() => remove(p)} aria-label="Remove"><DeleteOutline fontSize="small" /></IconButton></Tooltip>
                </Box>
              </Box>
            );
          })}
        </Box>
      )}

      <Dialog open={editing !== null} onClose={() => setEditing(null)} fullWidth maxWidth="xs" fullScreen={phone}>
        <DialogTitle>About this photo</DialogTitle>
        <DialogContent sx={{ display: 'grid', gap: 2.5, pt: '8px !important' }}>
          <TextField label="Caption" value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Family trip to the Grand Canyon" />
          <TextField label="When it was taken" type="date" value={takenOn} onChange={(e) => setTakenOn(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setEditing(null)} color="inherit">Cancel</Button>
          <Button onClick={saveEdit} variant="contained">Save</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}