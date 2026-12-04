import { FormEvent, useRef, useState } from 'react';
import { Alert, Box, Button, Chip, TextField, Typography } from '@mui/material';
import AttachFile from '@mui/icons-material/AttachFile';
import { ApiError } from '../api';
import { support, uploadProof, type CaseKind } from '../supportApi';

const MAX_FILES = 5;
const MAX_BYTES = 20 * 1024 * 1024;

// The form for asking site support to step in: what's happening, and any
// proof (a death certificate, an obituary, a photo of a document).
// Used for co-owner problems, backups taking over and next-of-kin requests.
export function SupportRequestForm({
  memorialId,
  kind,
  aboutUserId,
  approvalId,
  askRelationship = false,
  messageLabel,
  messagePlaceholder,
  proofHint,
  onCancel,
  onSent,
}: {
  memorialId: string;
  kind: Exclude<CaseKind, 'report'>;
  aboutUserId?: string;
  approvalId?: string;
  askRelationship?: boolean;
  messageLabel: string;
  messagePlaceholder?: string;
  proofHint: string;
  onCancel?: () => void;
  onSent: (message: string) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [relationship, setRelationship] = useState('');
  const [message, setMessage] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function addFiles(list: FileList | null) {
    setError('');
    const picked = Array.from(list ?? []);
    const tooBig = picked.find((f) => f.size > MAX_BYTES);
    if (tooBig) setError(`${tooBig.name} is larger than 20 MB.`);
    setFiles((now) => [...now, ...picked.filter((f) => f.size <= MAX_BYTES)].slice(0, MAX_FILES));
    if (picker.current) picker.current.value = '';
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body =
        kind === 'next_of_kin'
          ? { kind, relationship: relationship.trim(), message: message.trim() }
          : kind === 'co_owner'
            ? { kind, aboutUserId: aboutUserId!, approvalId, message: message.trim() }
            : { kind, aboutUserId: aboutUserId!, message: message.trim() };
      const opened = await support.openCase(memorialId, body);
      let note = opened.message;
      if (files.length) {
        if (!opened.uploadsEnabled) {
          note += ' File uploads are not set up yet, so support will ask you for your proof by email.';
        } else {
          const failed = await uploadProof(opened.case.id, files);
          if (failed.length) note += ` These files did not upload: ${failed.join(', ')}. Support can ask you for them.`;
        }
      }
      onSent(note);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Your request could not be sent');
      setBusy(false);
    }
  }

  return (
    <Box component="form" onSubmit={submit} sx={{ display: 'grid', gap: 2.5 }}>
      {askRelationship && (
        <TextField
          label="How you are related to them"
          required
          placeholder="Daughter, husband, brother…"
          value={relationship}
          onChange={(e) => setRelationship(e.target.value)}
        />
      )}
      <TextField
        label={messageLabel}
        required
        multiline
        minRows={5}
        placeholder={messagePlaceholder}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        slotProps={{ htmlInput: { maxLength: 5000 } }}
      />

      <Box>
        <Typography sx={{ fontWeight: 600 }}>Proof (optional)</Typography>
        <Typography variant="body2" sx={{ color: 'text.secondary', mb: 1 }}>
          {proofHint} Photos or PDFs, up to 5 files. Only site support sees them.
        </Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
          {files.map((f, i) => (
            <Chip key={`${f.name}-${i}`} label={f.name} onDelete={() => setFiles((all) => all.filter((_, j) => j !== i))} sx={{ maxWidth: '100%' }} />
          ))}
          {files.length < MAX_FILES && (
            <Button size="small" startIcon={<AttachFile />} onClick={() => picker.current?.click()}>
              Attach a file
            </Button>
          )}
        </Box>
        <input ref={picker} type="file" hidden multiple accept="image/jpeg,image/png,image/heic,image/heif,image/webp,application/pdf" onChange={(e) => addFiles(e.target.files)} />
      </Box>

      {error && <Alert severity="error">{error}</Alert>}
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        <Button type="submit" variant="contained" disabled={busy}>{busy ? 'Sending…' : 'Send to site support'}</Button>
        {onCancel && <Button color="inherit" onClick={onCancel} disabled={busy}>Cancel</Button>}
      </Box>
    </Box>
  );
}