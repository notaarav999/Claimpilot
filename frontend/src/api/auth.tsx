import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, configureClient } from './client';
import type { Me } from './types';

const KEY = 'claimpilot.token';

/**
 * DEMO sign-in. The local stack ships a mock identity provider where any client_id becomes the token subject, so this
 * form requests a client-credentials token for the typed identity. A real deployment would replace `signIn` with an
 * OIDC authorisation-code + PKCE flow; nothing else in the app depends on how the token was obtained. The token lives
 * in sessionStorage (cleared with the tab) and is never written anywhere else.
 */
export async function requestDemoToken(identity: string): Promise<string> {
  const res = await fetch('/idp/claimpilot/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: identity,
      client_secret: 'unused',
      scope: 'claimpilot',
    }),
  });
  if (!res.ok) throw new Error('could not get a token from the identity provider');
  return (await res.json()).access_token as string;
}

interface AuthState {
  me: Me | null;
  loading: boolean;
  signIn: (identity: string) => Promise<void>;
  signOut: () => void;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => sessionStorage.getItem(KEY));
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(!!token);

  const signOut = useCallback(() => {
    sessionStorage.removeItem(KEY);
    setToken(null);
    setMe(null);
  }, []);

  configureClient({ token: () => token, onUnauthorized: signOut });

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    api
      .get<Me>('/v1/me')
      .then((m) => live && setMe(m))
      .catch(() => live && signOut())
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [token, signOut]);

  const signIn = useCallback(async (identity: string) => {
    const t = await requestDemoToken(identity.trim());
    sessionStorage.setItem(KEY, t);
    setToken(t);
  }, []);

  const value = useMemo(() => ({ me, loading, signIn, signOut }), [me, loading, signIn, signOut]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}

export const isStaff = (me: Me | null) => me?.role === 'ASSESSOR' || me?.role === 'MANAGER';
