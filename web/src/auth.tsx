import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router';
import { Box, CircularProgress } from '@mui/material';
import { family, session, whenSignedOut, type User } from './api';

// Keeps track of which family member is signed in, for every page.

interface AuthState {
  user: User | null;
  checking: boolean; // still finding out whether a saved login is valid
  signIn: (token: string, user: User) => void;
  signOut: () => void;
}

const AuthContext = createContext<AuthState>(null!);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(Boolean(session.get()));

  const signOut = useCallback(() => {
    session.set(null);
    setUser(null);
  }, []);

  useEffect(() => {
    whenSignedOut(() => setUser(null));
    if (!session.get()) return;
    family
      .me()
      .then(({ user }) => setUser(user))
      .catch(() => session.set(null))
      .finally(() => setChecking(false));
  }, []);

  const signIn = useCallback((token: string, u: User) => {
    session.set(token);
    setUser(u);
  }, []);

  return <AuthContext.Provider value={{ user, checking, signIn, signOut }}>{children}</AuthContext.Provider>;
}

// Wrap family-only pages in this. Visitors who aren't signed in are sent to
// the sign-in page, then brought back to where they were going.
export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, checking } = useAuth();
  const location = useLocation();
  if (checking) {
    return (
      <Box sx={{ minHeight: '50vh', display: 'grid', placeItems: 'center' }}>
        <CircularProgress />
      </Box>
    );
  }
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/signin?next=${next}`} replace />;
  }
  return <>{children}</>;
}