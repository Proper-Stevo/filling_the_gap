import { FormEvent, useEffect, useState } from 'react';
import { Link as RouterLink, useNavigate, useParams, useSearchParams } from 'react-router';
import { Alert, Box, Button, Container, Link, Skeleton, TextField, Typography } from '@mui/material';
import { ApiError } from '../api';
import { account } from '../accountApi';
import { useAuth } from '../auth';
import { colors } from '../theme';

function Frame({ title, intro, children }: { title: string; intro: string; children: React.ReactNode }) {
    return (
        <Container component="main" maxWidth="xs" sx={{ py: { xs: 6, sm: 10 } }}>
            <Box aria-hidden sx={{ width: 96, height: 3, bgcolor: colors.bronze, borderRadius: 2, mb: 4 }} />
            <Typography variant="h2" component="h1">{title}</Typography>
            <Typography sx={{ color: 'text.secondary', mt: 1, mb: 4 }}>{intro}</Typography>
            {children}
        </Container>
    );
}

// /forgot-password — ask for a reset link by email.
export function ForgotPassword() {
    const [params] = useSearchParams();
    const [email, setEmail] = useState(params.get('email') ?? '');
    const [busy, setBusy] = useState(false);
    const [sent, setSent] = useState('');
    const [error, setError] = useState('');

    useEffect(() => {
        document.title = 'Forgot your password?';
    }, []);

    async function submit(e: FormEvent) {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
            setSent((await account.forgotPassword(email.trim())).message);
        } catch (err) {
            setError(err instanceof ApiError ? err.message : 'That did not work. Please try again.');
        } finally {
            setBusy(false);
        }
    }

    return (
        <Frame title="Forgot your password?" intro="Enter the email you signed up with. We'll send you a link to choose a new password.">
            {sent ? (
                <>
                    <Alert severity="success">{sent}</Alert>
                    <Typography variant="body2" sx={{ color: 'text.secondary', mt: 2 }}>
                        Nothing after a few minutes? Check your spam folder, or make sure you used the email you signed up with.
                    </Typography>
                    <Button component={RouterLink} to="/signin" sx={{ mt: 3 }}>Back to sign in</Button>
                </>
            ) : (
                <Box component="form" onSubmit={submit} sx={{ display: 'grid', gap: 2.5 }}>
                    <TextField label="Email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                    {error && <Alert severity="error">{error}</Alert>}
                    <Button type="submit" variant="contained" size="large" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</Button>
                    <Link component={RouterLink} to="/signin">Back to sign in</Link>
                </Box>
            )}
        </Frame>
    );
}

// /reset-password/:token — the page the email link opens.
export function ResetPassword() {
    const { token = '' } = useParams();
    const { signIn } = useAuth();
    const navigate = useNavigate();
    const [email, setEmail] = useState<string | null>(null);
    const [linkError, setLinkError] = useState('');
    const [password, setPassword] = useState('');
    const [again, setAgain] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        document.title = 'Choose a new password';
        account
            .checkResetLink(token)
            .then((r: { email: string }) => setEmail(r.email))
            .catch((e: unknown) => setLinkError(e instanceof ApiError ? e.message : 'This link could not be checked.'));
    }, [token]);

    async function submit(e: FormEvent) {
        e.preventDefault();
        if (password !== again) {
            setError('The two passwords do not match');
            return;
        }
        setBusy(true);
        setError('');
        try {
            const r = await account.resetPassword(token, password);
            signIn(r.token, r.user);
            navigate('/family', { replace: true });
        } catch (err) {
            setError(err instanceof ApiError ? err.message : 'Your password could not be changed');
            setBusy(false);
        }
    }

    if (linkError) {
        return (
            <Frame title="This link has expired" intro="Reset links work once, for 1 hour.">
                <Alert severity="warning">{linkError}</Alert>
                <Button component={RouterLink} to="/forgot-password" variant="contained" sx={{ mt: 3 }}>Send a new link</Button>
            </Frame>
        );
    }
    if (email === null) {
        return <Frame title="Choose a new password" intro="Checking your link…"><Skeleton variant="rounded" height={160} /></Frame>;
    }

    return (
        <Frame title="Choose a new password" intro={`For ${email}. You'll be signed out on any other phone or computer.`}>
            <Box component="form" onSubmit={submit} sx={{ display: 'grid', gap: 2.5 }}>
                {/* Lets password managers save the new password under the right account */}
                <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
                <TextField
                    label="New password"
                    type="password"
                    required
                    autoComplete="new-password"
                    helperText="At least 8 characters"
                    slotProps={{ htmlInput: { minLength: 8 } }}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                />
                <TextField
                    label="New password again"
                    type="password"
                    required
                    autoComplete="new-password"
                    value={again}
                    onChange={(e) => setAgain(e.target.value)}
                />
                {error && <Alert severity="error">{error}</Alert>}
                <Button type="submit" variant="contained" size="large" disabled={busy}>{busy ? 'Saving…' : 'Save new password'}</Button>
            </Box>
        </Frame>
    );
}