import { useState } from 'react';
import { Alert, Button } from '@mui/material';
import { ApiError } from '../api';
import { account } from '../accountApi';

// The reminder at the top of family pages until the email is confirmed.
export function ConfirmEmailNotice({ email }: { email: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'error'>('idle');
  const [message, setMessage] = useState('');

  async function resend() {
    setState('busy');
    try {
      setMessage((await account.resendConfirmation()).message);
      setState('sent');
    } catch (err) {
      setMessage(err instanceof ApiError ? err.message : 'Could not send it. Please try again.');
      setState('error');
    }
  }

  return (
    <Alert
      severity={state === 'error' ? 'error' : 'info'}
      sx={{ mb: 3 }}
      action={state !== 'sent' && (
        <Button color="inherit" size="small" disabled={state === 'busy'} onClick={resend}>
          {state === 'busy' ? 'Sending…' : 'Send it again'}
        </Button>
      )}
    >
      {state === 'sent' || state === 'error'
        ? message
        : <>Please confirm your email. We sent a link to <strong>{email}</strong>. You'll need it before you create a memorial.</>}
    </Alert>
  );
}