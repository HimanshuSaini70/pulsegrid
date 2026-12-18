import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Building2,
  Eye,
  Globe,
  KeyRound,
  Lock,
  Mail,
  User,
} from 'lucide-react';
import { ThemeToggle } from '../components/ThemeToggle';
import { useAuth } from '../components/AuthGate';
import {
  loginNative,
  registerNative,
  startOAuth,
  startSaml,
  storeSessionToken,
} from '../components/iam/api';
import type { PublicSsoProvider } from '../components/iam/types';

type AuthMode = 'signin' | 'register';

function sanitizeNextPath(raw: string | null): string {
  if (!raw) return '/console/overview';
  const trimmed = raw.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  return '/console/overview';
}

function ssoButtonLabel(provider: PublicSsoProvider): string {
  if (provider.protocol === 'saml') {
    return `Sign in with ${provider.name}`;
  }
  return `Continue with ${provider.name}`;
}

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { refreshAuth } = useAuth();

  const nextPath = useMemo(
    () => sanitizeNextPath(searchParams.get('next')),
    [searchParams]
  );

  const [mode, setMode] = useState<AuthMode>('signin');
  const [orgNameHeader, setOrgNameHeader] = useState<string | null>(null);
  const [ssoProviders, setSsoProviders] = useState<PublicSsoProvider[]>([]);
  const [ssoEnforced, setSsoEnforced] = useState(false);

  // Form state
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [ssoLoadingId, setSsoLoadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const loadProviders = async () => {
      try {
        const res = await fetch('/api/auth/sso/providers', {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        });
        if (res.ok) {
          const data = (await res.json()) as {
            providers?: PublicSsoProvider[];
            ssoProviders?: PublicSsoProvider[];
            organization?: { name?: string; ssoEnforced?: boolean } | null;
            ssoEnforced?: boolean;
          };
          if (!active) return;
          const list = Array.isArray(data.providers)
            ? data.providers
            : Array.isArray(data.ssoProviders)
              ? data.ssoProviders
              : [];
          setSsoProviders(list.filter((p) => p.enabled !== false));
          if (data.organization?.name) {
            setOrgNameHeader(data.organization.name);
          }
          if (data.ssoEnforced || data.organization?.ssoEnforced) {
            setSsoEnforced(true);
          }
          return;
        }
      } catch {
        // Fallback silently if /api/auth/providers is unavailable
      }
    };

    void loadProviders();
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'signin') {
        await loginNative({ email: trimmedEmail, password });
      } else {
        if (!name.trim()) {
          setError('Please enter your full name.');
          setSubmitting(false);
          return;
        }
        await registerNative({
          name: name.trim(),
          email: trimmedEmail,
          password,
          orgName: workspaceName.trim() || undefined,
        });
      }
      await refreshAuth();
      navigate(nextPath, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleExploreDemo = async () => {
    setError(null);
    setDemoLoading(true);
    try {
      const res = await fetch('/api/auth/demo', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      });
      if (!res.ok) {
        let msg = 'Unable to start demo session.';
        try {
          const body = (await res.json()) as { error?: string; message?: string };
          msg = body.error || body.message || msg;
        } catch {
          // ignore
        }
        throw new Error(msg);
      }
      const data = (await res.json()) as { token?: string };
      if (data.token) {
        storeSessionToken(data.token);
      }
      await refreshAuth();
      navigate(nextPath, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start demo session.');
    } finally {
      setDemoLoading(false);
    }
  };

  const handleSsoClick = async (provider: PublicSsoProvider) => {
    setError(null);
    setSsoLoadingId(provider.id);
    try {
      if (provider.protocol === 'saml') {
        const res = await startSaml(provider.id);
        const target = res.redirectUrl || res.idpSsoUrl;
        if (target) {
          window.location.href = target;
          return;
        }
      } else {
        const res = await startOAuth(provider.id);
        if (res.authorizationUrl) {
          window.location.href = res.authorizationUrl;
          return;
        }
      }
      setError(`SSO provider "${provider.name}" did not return a redirect URL.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to start SSO with ${provider.name}.`);
    } finally {
      setSsoLoadingId(null);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-pg-bg text-pg-text">
      {/* Minimal Header */}
      <header className="flex items-center justify-between border-b border-pg-border px-4 py-3.5 sm:px-6">
        <Link to="/" className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-md border border-pg-border-strong bg-pg-surface text-[var(--pg-accent)]">
            <Activity className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold tracking-tight text-pg-text">PulseGrid</span>
        </Link>

        <div className="flex items-center gap-2">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-surface px-2.5 py-1.5 text-xs font-medium text-pg-muted transition hover:border-pg-border-strong hover:text-pg-text"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to site</span>
          </Link>
          <Link
            to="/docs"
            className="hidden rounded-lg border border-pg-border bg-pg-surface px-2.5 py-1.5 text-xs font-medium text-pg-muted transition hover:border-pg-border-strong hover:text-pg-text sm:inline-flex"
          >
            Docs
          </Link>
          <ThemeToggle compact />
        </div>
      </header>

      {/* Centered Card */}
      <main className="flex flex-1 items-center justify-center px-4 py-12 sm:px-6">
        <div className="w-full max-w-[400px]">
          <div className="mb-6 text-center">
            <h1 className="text-xl font-semibold tracking-tight text-pg-text">
              {mode === 'signin' ? 'Sign in to PulseGrid' : 'Create your workspace'}
            </h1>
            <p className="mt-1.5 text-sm text-pg-muted">
              {orgNameHeader ??
                (mode === 'signin' ? 'Welcome back.' : 'Set up your account in under a minute.')}
            </p>
          </div>

          <div className="rounded-xl border border-pg-border bg-pg-surface p-6 sm:p-7">
            {/* Mode Switcher */}
            <div className="mb-5 grid grid-cols-2 rounded-lg border border-pg-border bg-pg-bg p-0.5">
              <button
                type="button"
                onClick={() => {
                  setMode('signin');
                  setError(null);
                }}
                className={`rounded-md py-1.5 text-xs font-medium transition cursor-pointer ${
                  mode === 'signin'
                    ? 'bg-pg-surface text-pg-text shadow-xs border border-pg-border'
                    : 'border border-transparent text-pg-muted hover:text-pg-text'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`rounded-md py-1.5 text-xs font-medium transition cursor-pointer ${
                  mode === 'register'
                    ? 'bg-pg-surface text-pg-text shadow-xs border border-pg-border'
                    : 'border border-transparent text-pg-muted hover:text-pg-text'
                }`}
              >
                Create account
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400"
              >
                {error}
              </div>
            )}

            {/* Dynamic SSO Providers */}
            {ssoProviders.length > 0 && (
              <div className="mb-5 space-y-2">
                {ssoProviders.map((provider) => {
                  const isSaml = provider.protocol === 'saml';
                  const busy = ssoLoadingId === provider.id;
                  return (
                    <button
                      key={provider.id}
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSsoClick(provider)}
                      className="flex w-full items-center justify-center gap-2 rounded-lg border border-pg-border-strong bg-pg-bg px-3.5 py-2 text-xs font-medium text-pg-text transition hover:bg-pg-hover disabled:opacity-50 cursor-pointer"
                    >
                      {isSaml ? (
                        <KeyRound className="h-3.5 w-3.5 text-pg-muted" />
                      ) : (
                        <Globe className="h-3.5 w-3.5 text-pg-muted" />
                      )}
                      <span>{busy ? 'Redirecting…' : ssoButtonLabel(provider)}</span>
                      <span className="rounded border border-pg-border bg-pg-surface px-1.5 py-0.5 font-mono text-[9px] uppercase text-pg-subtle">
                        {isSaml ? 'SAML' : 'SSO'}
                      </span>
                    </button>
                  );
                })}

                <div className="relative my-4 flex items-center">
                  <div className="flex-1 border-t border-pg-border" />
                  <span className="px-2.5 text-[11px] text-pg-subtle">or continue with email</span>
                  <div className="flex-1 border-t border-pg-border" />
                </div>
              </div>
            )}

            {ssoEnforced && ssoProviders.length > 0 && (
              <div className="mb-4 rounded-lg border border-pg-border bg-pg-elevated px-3 py-2 text-[11px] text-pg-muted">
                SSO is enforced for this workspace. Use your identity provider above or an Owner
                break-glass account below.
              </div>
            )}

            {/* Native Form */}
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
              {mode === 'register' && (
                <>
                  <div>
                    <label
                      htmlFor="login-name"
                      className="mb-1.5 block text-xs font-medium text-pg-muted"
                    >
                      Full name
                    </label>
                    <div className="relative">
                      <User className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-pg-subtle" />
                      <input
                        id="login-name"
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Alex Rivera"
                        required
                        className="w-full rounded-lg border border-pg-border bg-pg-bg py-2 pl-9 pr-3 text-sm text-pg-text placeholder-pg-subtle outline-none transition focus:border-[var(--pg-accent)]"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="login-org"
                      className="mb-1.5 block text-xs font-medium text-pg-muted"
                    >
                      Organization <span className="text-pg-subtle">(optional)</span>
                    </label>
                    <div className="relative">
                      <Building2 className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-pg-subtle" />
                      <input
                        id="login-org"
                        type="text"
                        value={workspaceName}
                        onChange={(e) => setWorkspaceName(e.target.value)}
                        placeholder="Acme Engineering"
                        className="w-full rounded-lg border border-pg-border bg-pg-bg py-2 pl-9 pr-3 text-sm text-pg-text placeholder-pg-subtle outline-none transition focus:border-[var(--pg-accent)]"
                      />
                    </div>
                  </div>
                </>
              )}

              <div>
                <label
                  htmlFor="login-email"
                  className="mb-1.5 block text-xs font-medium text-pg-muted"
                >
                  Work email
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-pg-subtle" />
                  <input
                    id="login-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    required
                    autoComplete="email"
                    className="w-full rounded-lg border border-pg-border bg-pg-bg py-2 pl-9 pr-3 text-sm text-pg-text placeholder-pg-subtle outline-none transition focus:border-[var(--pg-accent)]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="mb-1.5 block text-xs font-medium text-pg-muted"
                >
                  Password
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-pg-subtle" />
                  <input
                    id="login-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    required
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    className="w-full rounded-lg border border-pg-border bg-pg-bg py-2 pl-9 pr-3 text-sm text-pg-text placeholder-pg-subtle outline-none transition focus:border-[var(--pg-accent)]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="pg-btn-primary mt-1 flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-medium disabled:opacity-50 cursor-pointer"
              >
                <span>
                  {submitting
                    ? mode === 'signin'
                      ? 'Signing in…'
                      : 'Creating account…'
                    : mode === 'signin'
                      ? 'Sign in'
                      : 'Create account'}
                </span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </form>

            {/* Divider + Read-Only Demo CTA */}
            <div className="relative my-5 flex items-center">
              <div className="flex-1 border-t border-pg-border" />
              <span className="px-2.5 text-[11px] text-pg-subtle">or</span>
              <div className="flex-1 border-t border-pg-border" />
            </div>

            <button
              type="button"
              disabled={demoLoading}
              onClick={() => void handleExploreDemo()}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-pg-border-strong bg-pg-bg px-4 py-2.5 text-xs font-medium text-pg-text transition hover:bg-pg-hover disabled:opacity-50 cursor-pointer"
            >
              <Eye className="h-3.5 w-3.5 text-[var(--pg-accent)]" />
              <span>{demoLoading ? 'Starting demo…' : 'Explore live demo'}</span>
            </button>
            <p className="mt-2 text-center text-[11px] text-pg-subtle">
              Read-only access to a sample environment. No account needed.
            </p>
          </div>

          <p className="mt-6 text-center text-xs text-pg-muted">
            New here?{' '}
            <Link to="/docs" className="font-medium text-[var(--pg-accent)] hover:underline">
              Read the docs
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
};

export default LoginPage;
