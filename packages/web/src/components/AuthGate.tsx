import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Activity, KeyRound, Lock, LogOut, ShieldCheck } from 'lucide-react';
import {
  AUTH_CHANGED_EVENT,
  AUTH_REQUIRED_EVENT,
  api,
  clearStoredToken,
  getStoredToken,
  setStoredToken,
} from '../api/client';

interface AuthContextValue {
  authRequired: boolean;
  authenticated: boolean;
  checking: boolean;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue>({
  authRequired: false,
  authenticated: true,
  checking: false,
  logout: () => {},
});

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}

export const AuthGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authRequired, setAuthRequired] = useState(false);
  const [authenticated, setAuthenticated] = useState(true);
  const [checking, setChecking] = useState(true);
  const [tokenInput, setTokenInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const verifyAuth = useCallback(async () => {
    try {
      const res = await api.checkAuth();
      const req = Boolean(res.authRequired);
      setAuthRequired(req);
      if (!req) {
        setAuthenticated(true);
      } else {
        setAuthenticated(res.authenticated !== false && Boolean(getStoredToken()));
      }
    } catch {
      // If check fails due to network startup, keep accessible and let 401 event gate if needed
      setAuthRequired(false);
      setAuthenticated(true);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    verifyAuth();

    const onAuthRequired = () => {
      setAuthRequired(true);
      setAuthenticated(false);
      setAuthError('Authentication required. Enter your PulseGrid API token.');
    };

    const onAuthChanged = () => {
      verifyAuth();
    };

    window.addEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
    window.addEventListener(AUTH_CHANGED_EVENT, onAuthChanged);
    return () => {
      window.removeEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
      window.removeEventListener(AUTH_CHANGED_EVENT, onAuthChanged);
    };
  }, [verifyAuth]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = tokenInput.trim();
    if (!trimmed) {
      setAuthError('Please enter an API token.');
      return;
    }

    setSubmitting(true);
    setAuthError(null);
    setStoredToken(trimmed);

    try {
      const res = await api.checkAuth();
      if (res.authRequired && res.authenticated === false) {
        clearStoredToken();
        setAuthenticated(false);
        setAuthError('Invalid API token. Please verify and try again.');
      } else {
        setAuthRequired(Boolean(res.authRequired));
        setAuthenticated(true);
        setTokenInput('');
      }
    } catch {
      clearStoredToken();
      setAuthenticated(false);
      setAuthError('Unable to verify token against backend.');
    } finally {
      setSubmitting(false);
    }
  };

  const logout = useCallback(() => {
    clearStoredToken();
    setAuthenticated(false);
    setAuthError(null);
  }, []);

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-pg-bg text-xs font-mono text-pg-muted">
        Verifying PulseGrid session...
      </div>
    );
  }

  if (authRequired && !authenticated) {
    return (
      <AuthContext.Provider value={{ authRequired, authenticated, checking, logout }}>
        <div className="pg-grid-bg flex min-h-screen items-center justify-center bg-pg-bg p-4 text-pg-text">
          <div className="w-full max-w-md rounded-2xl border border-pg-border-strong bg-pg-surface p-6 shadow-2xl">
            <div className="mb-5 flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/35 bg-emerald-500/10 text-emerald-400">
                <Activity className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-base font-bold text-pg-text">PulseGrid Control Plane</h1>
                <p className="font-mono text-[11px] text-pg-muted">API TOKEN AUTHENTICATION</p>
              </div>
            </div>

            <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-cyan-500/25 bg-cyan-500/10 p-3 text-xs text-cyan-300">
              <Lock className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                This PulseGrid deployment is protected by Bearer token authentication. Enter your{' '}
                <code className="font-mono font-semibold">PULSEGRID_API_TOKEN</code> to unlock the
                console.
              </span>
            </div>

            {authError && (
              <div className="mb-4 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {authError}
              </div>
            )}

            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-pg-muted">
                  Bearer API Token
                </label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-pg-subtle" />
                  <input
                    type="password"
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    placeholder="pg_live_..."
                    autoFocus
                    className="w-full rounded-lg border border-pg-border-strong bg-pg-bg py-2 pl-9 pr-3 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
              >
                <ShieldCheck className="h-4 w-4" />
                <span>{submitting ? 'Verifying Token...' : 'Sign In to Console'}</span>
              </button>
            </form>
          </div>
        </div>
      </AuthContext.Provider>
    );
  }

  return (
    <AuthContext.Provider value={{ authRequired, authenticated, checking, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export const LogoutButton: React.FC<{ className?: string }> = ({ className = '' }) => {
  const { authRequired, logout } = useAuth();
  if (!authRequired) return null;

  return (
    <button
      type="button"
      onClick={logout}
      title="Log out"
      className={`inline-flex items-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1.5 text-xs font-medium text-pg-muted transition hover:border-rose-500/40 hover:text-rose-300 cursor-pointer ${className}`}
    >
      <LogOut className="h-3.5 w-3.5" />
      <span className="hidden sm:inline">Logout</span>
    </button>
  );
};
