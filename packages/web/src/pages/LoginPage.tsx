import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Building2,
  Globe,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
  User,
} from 'lucide-react';
import { ThemeToggle } from '../components/ThemeToggle';
import {
  getAuthMe,
  loginNative,
  registerNative,
  startOAuth,
  startSaml,
} from '../components/iam/api';
import type { PublicSsoProvider } from '../components/iam/types';

type AuthMode = 'signin' | 'register';

function ssoButtonLabel(provider: PublicSsoProvider): string {
  if (provider.protocol === 'saml') {
    return `Sign in with ${provider.name}`;
  }
  return `Continue with ${provider.name}`;
}

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const [mode, setMode] = useState<AuthMode>('signin');
  const [orgNameHeader, setOrgNameHeader] = useState<string>('PulseGrid Control Plane');
  const [ssoProviders, setSsoProviders] = useState<PublicSsoProvider[]>([]);
  const [ssoEnforced, setSsoEnforced] = useState(false);

  // Form state
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [ssoLoadingId, setSsoLoadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isLocal =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

  useEffect(() => {
    let active = true;
    getAuthMe()
      .then((me) => {
        if (!active) return;
        if (me.organization?.name) {
          setOrgNameHeader(me.organization.name);
        }
        if (me.organization?.ssoEnforced) {
          setSsoEnforced(true);
        }
        const enabledProviders = (me.ssoProviders ?? []).filter((p) => p.enabled !== false);
        setSsoProviders(enabledProviders);
      })
      .catch(() => {
        // Keep clean native login experience if backend /api/auth/me is unavailable
      });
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
      navigate('/console', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed. Please try again.');
    } finally {
      setSubmitting(false);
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
    <div className="pg-grid-bg flex min-h-screen flex-col bg-pg-bg text-pg-text">
      {/* Top Bar */}
      <header className="flex items-center justify-between border-b border-pg-border bg-pg-bg/85 px-4 py-3 backdrop-blur-md sm:px-6">
        <Link to="/" className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
            <Activity className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-bold leading-none text-pg-text">PulseGrid</div>
            <div className="mt-0.5 font-mono text-[10px] text-pg-subtle">OBSERVABILITY CLOUD</div>
          </div>
        </Link>

        <div className="flex items-center gap-2.5">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1.5 text-xs font-medium text-pg-muted hover:text-pg-text"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Website</span>
          </Link>
          <Link
            to="/console"
            className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1.5 text-xs font-medium text-pg-muted hover:text-pg-text"
          >
            <span>Console</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
          <ThemeToggle compact />
        </div>
      </header>

      {/* Main Card */}
      <main className="flex flex-1 items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md rounded-2xl border border-pg-border-strong bg-pg-surface p-6 shadow-2xl sm:p-7">
          <div className="mb-6 text-center">
            <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-emerald-500/35 bg-emerald-500/10 text-emerald-400">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <h1 className="text-lg font-bold tracking-tight text-pg-text">
              {mode === 'signin' ? 'Sign in to PulseGrid' : 'Create your PulseGrid account'}
            </h1>
            <p className="mt-1 text-xs text-pg-muted">{orgNameHeader}</p>
          </div>

          {/* Mode Tabs */}
          <div className="mb-5 grid grid-cols-2 rounded-xl border border-pg-border bg-pg-bg p-1">
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setError(null);
              }}
              className={`rounded-lg py-2 text-xs font-semibold transition cursor-pointer ${
                mode === 'signin'
                  ? 'bg-pg-surface text-pg-text shadow-xs border border-pg-border-strong'
                  : 'text-pg-muted hover:text-pg-text border border-transparent'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`rounded-lg py-2 text-xs font-semibold transition cursor-pointer ${
                mode === 'register'
                  ? 'bg-pg-surface text-pg-text shadow-xs border border-pg-border-strong'
                  : 'text-pg-muted hover:text-pg-text border border-transparent'
              }`}
            >
              Create Account
            </button>
          </div>

          {error && (
            <div className="mb-4 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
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
                    onClick={() => handleSsoClick(provider)}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-pg-border-strong bg-pg-bg px-4 py-2.5 text-xs font-semibold text-pg-text transition hover:border-emerald-500/40 hover:bg-pg-hover disabled:opacity-50 cursor-pointer"
                  >
                    {isSaml ? (
                      <KeyRound className="h-4 w-4 text-violet-400" />
                    ) : (
                      <Globe className="h-4 w-4 text-cyan-400" />
                    )}
                    <span>{busy ? 'Redirecting...' : ssoButtonLabel(provider)}</span>
                    <span className="rounded border border-pg-border bg-pg-surface px-1.5 py-0.5 font-mono text-[9px] uppercase text-pg-subtle">
                      {isSaml ? 'SAML 2.0' : 'OIDC'}
                    </span>
                  </button>
                );
              })}

              <div className="relative my-4 flex items-center">
                <div className="flex-1 border-t border-pg-border" />
                <span className="px-3 font-mono text-[10px] uppercase tracking-wider text-pg-subtle">
                  or continue with email
                </span>
                <div className="flex-1 border-t border-pg-border" />
              </div>
            </div>
          )}

          {ssoEnforced && ssoProviders.length > 0 && (
            <div className="mb-4 rounded-lg border border-violet-500/30 bg-violet-500/10 px-3 py-2 text-[11px] text-violet-300">
              Workspace SSO is enforced. Use your organization&apos;s identity provider above, or
              an Owner break-glass account below.
            </div>
          )}

          {/* Native Email/Password Form */}
          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === 'register' && (
              <>
                <div>
                  <label className="mb-1 block text-xs font-medium text-pg-muted">Full Name</label>
                  <div className="relative">
                    <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-pg-subtle" />
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Alex Rivera"
                      required
                      className="w-full rounded-lg border border-pg-border-strong bg-pg-bg py-2 pl-9 pr-3 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-pg-muted">
                    Organization Name (optional)
                  </label>
                  <div className="relative">
                    <Building2 className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-pg-subtle" />
                    <input
                      type="text"
                      value={workspaceName}
                      onChange={(e) => setWorkspaceName(e.target.value)}
                      placeholder="Acme Platform Engineering"
                      className="w-full rounded-lg border border-pg-border-strong bg-pg-bg py-2 pl-9 pr-3 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
                    />
                  </div>
                </div>
              </>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-pg-muted">Work Email</label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-pg-subtle" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@pulsegrid.io"
                  required
                  autoComplete="email"
                  className="w-full rounded-lg border border-pg-border-strong bg-pg-bg py-2 pl-9 pr-3 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-pg-muted">Password</label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-pg-subtle" />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  required
                  autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                  className="w-full rounded-lg border border-pg-border-strong bg-pg-bg py-2 pl-9 pr-3 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
            >
              <span>
                {submitting
                  ? mode === 'signin'
                    ? 'Signing in...'
                    : 'Creating account...'
                  : mode === 'signin'
                    ? 'Sign In to Console'
                    : 'Create Account'}
              </span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </form>

          {isLocal && mode === 'signin' && (
            <div className="mt-5 rounded-xl border border-pg-border bg-pg-bg/70 px-3 py-2.5 text-[11px] text-pg-muted">
              Local workspace demo account:{' '}
              <button
                type="button"
                onClick={() => setEmail('admin@pulsegrid.io')}
                className="font-mono font-semibold text-emerald-400 hover:underline cursor-pointer"
              >
                admin@pulsegrid.io
              </button>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};

export default LoginPage;
