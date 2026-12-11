import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Activity, LogOut } from 'lucide-react';
import {
  AUTH_CHANGED_EVENT,
  AUTH_REQUIRED_EVENT,
  clearStoredToken,
  getStoredToken,
} from '../api/client';
import type { IamOrganization, IamRole, IamUser } from './iam/types';

export interface AuthUser extends Partial<IamUser> {
  id: string;
  email: string;
  name?: string;
  displayName?: string;
  roleId?: string;
  roleIds?: string[];
  roleName?: string;
}

interface AuthMeApiPayload {
  authenticated?: boolean;
  authRequired?: boolean;
  user?: AuthUser | null;
  role?: IamRole | null;
  permissions?: string[];
  organization?: IamOrganization | null;
}

export interface AuthContextValue {
  user: AuthUser | null;
  role: IamRole | null;
  permissions: string[];
  organization: IamOrganization | null;
  authRequired: boolean;
  authenticated: boolean;
  checking: boolean;
  isDemoViewer: boolean;
  logout: () => Promise<void>;
  refreshAuth: () => Promise<AuthUser | null>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  role: null,
  permissions: [],
  organization: null,
  authRequired: true,
  authenticated: false,
  checking: true,
  isDemoViewer: false,
  logout: async () => {},
  refreshAuth: async () => null,
});

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}

function buildAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  try {
    const token =
      getStoredToken() ||
      window.localStorage.getItem('pulsegrid-token');
    if (token && token.trim().length > 0) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }
  } catch {
    // Ignore storage errors in restricted environments
  }
  return headers;
}

function computeIsDemoViewer(user: AuthUser | null, role: IamRole | null): boolean {
  if (!user) return false;
  if (user.email?.toLowerCase() === 'viewer@pulsegrid.io') return true;
  if (Array.isArray(user.roleIds) && user.roleIds.includes('role-viewer')) return true;
  if (user.roleId === 'role-viewer') return true;
  if (role?.id === 'role-viewer') return true;
  return false;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [role, setRole] = useState<IamRole | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [organization, setOrganization] = useState<IamOrganization | null>(null);
  const [authRequired, setAuthRequired] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [checking, setChecking] = useState(true);

  const refreshAuth = useCallback(async (): Promise<AuthUser | null> => {
    try {
      const res = await fetch('/api/auth/me', {
        method: 'GET',
        credentials: 'include',
        headers: buildAuthHeaders(),
      });

      if (res.status === 401 || !res.ok) {
        setUser(null);
        setRole(null);
        setPermissions([]);
        setAuthenticated(false);
        setAuthRequired(true);
        return null;
      }

      const data = (await res.json()) as AuthMeApiPayload;
      const nextUser = data.user ?? null;
      const isAuthed = Boolean(nextUser) && data.authenticated !== false;

      setUser(isAuthed ? nextUser : null);
      setRole(isAuthed ? (data.role ?? null) : null);
      setPermissions(isAuthed && Array.isArray(data.permissions) ? data.permissions : []);
      setOrganization(data.organization ?? null);
      setAuthRequired(data.authRequired !== false);
      setAuthenticated(isAuthed);
      return isAuthed ? nextUser : null;
    } catch {
      setUser(null);
      setRole(null);
      setPermissions([]);
      setAuthenticated(false);
      return null;
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void refreshAuth();

    const onAuthRequired = () => {
      setUser(null);
      setRole(null);
      setPermissions([]);
      setAuthenticated(false);
      setAuthRequired(true);
      setChecking(false);
    };

    const onAuthChanged = () => {
      void refreshAuth();
    };

    window.addEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
    window.addEventListener(AUTH_CHANGED_EVENT, onAuthChanged);
    return () => {
      window.removeEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
      window.removeEventListener(AUTH_CHANGED_EVENT, onAuthChanged);
    };
  }, [refreshAuth]);

  const logout = useCallback(async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: buildAuthHeaders(),
      });
    } catch {
      // Ignore network errors during sign-out
    } finally {
      clearStoredToken();
      try {
        window.localStorage.removeItem('pulsegrid-token');
      } catch {
        // Ignore storage errors
      }
      setUser(null);
      setRole(null);
      setPermissions([]);
      setAuthenticated(false);
    }
  }, []);

  const isDemoViewer = useMemo(() => computeIsDemoViewer(user, role), [user, role]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      role,
      permissions,
      organization,
      authRequired,
      authenticated,
      checking,
      isDemoViewer,
      logout,
      refreshAuth,
    }),
    [
      user,
      role,
      permissions,
      organization,
      authRequired,
      authenticated,
      checking,
      isDemoViewer,
      logout,
      refreshAuth,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const AuthGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, authenticated, checking } = useAuth();
  const location = useLocation();

  if (checking) {
    return (
      <div
        className="flex min-h-screen flex-col items-center justify-center gap-3 bg-pg-bg text-pg-muted"
        role="status"
        aria-live="polite"
      >
        <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-pg-border bg-pg-surface text-pg-text">
          <Activity className="h-4 w-4 animate-pulse" />
        </div>
        <span className="text-xs font-medium tracking-tight text-pg-muted">
          Verifying session…
        </span>
      </div>
    );
  }

  if (!authenticated || !user) {
    const nextTarget = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?next=${encodeURIComponent(nextTarget)}`} replace />;
  }

  return <>{children}</>;
};

export const LogoutButton: React.FC<{ className?: string }> = ({ className = '' }) => {
  const { authenticated, logout } = useAuth();
  if (!authenticated) return null;

  return (
    <button
      type="button"
      onClick={() => void logout()}
      title="Sign out"
      className={`inline-flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-surface px-2.5 py-1.5 text-xs font-medium text-pg-muted transition hover:border-pg-border-strong hover:text-pg-text cursor-pointer ${className}`}
    >
      <LogOut className="h-3.5 w-3.5" />
      <span className="hidden sm:inline">Sign out</span>
    </button>
  );
};
