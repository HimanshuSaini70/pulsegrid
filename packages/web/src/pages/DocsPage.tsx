import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Code2,
  ExternalLink,
  Menu,
  Search,
  Server,
  Terminal,
  X,
} from 'lucide-react';
import { ThemeToggle } from '../components/ThemeToggle';
import {
  ALL_DOC_PAGES,
  DOC_GROUPS,
  getDocNeighbors,
  getDocPage,
  type DocPageDef,
} from './docs/content';
import { REPO_URL } from './docs/content/shared';

const DISTRO_CARDS: { slug: string; name: string; meta: string }[] = [
  { slug: 'ubuntu', name: 'Ubuntu', meta: '22.04 / 24.04 LTS · apt · ufw' },
  { slug: 'debian', name: 'Debian', meta: 'Debian 12 Bookworm · apt' },
  { slug: 'rhel', name: 'RHEL / Rocky / AlmaLinux', meta: 'EL9 · dnf · firewalld · SELinux' },
  { slug: 'fedora', name: 'Fedora', meta: 'Fedora 41+ dnf5 · firewalld' },
  { slug: 'amazon-linux', name: 'Amazon Linux', meta: 'AL2023 · EC2 · Security Groups' },
  { slug: 'suse', name: 'SUSE', meta: 'SLES 15 / openSUSE Leap · zypper' },
  { slug: 'arch', name: 'Arch Linux', meta: 'Rolling · pacman · systemd' },
  { slug: 'alpine', name: 'Alpine Linux', meta: '3.19+ · apk · OpenRC' },
];

const LANGUAGE_CARDS: { slug: string; name: string; meta: string }[] = [
  { slug: 'nodejs', name: 'Node.js', meta: 'Express · Fastify · NestJS · Next.js' },
  { slug: 'python', name: 'Python', meta: 'FastAPI · Django · Flask · Celery' },
  { slug: 'java', name: 'Java', meta: 'Spring Boot · Quarkus · javaagent' },
  { slug: 'go', name: 'Go', meta: 'net/http · Gin · Echo · otlptracehttp' },
  { slug: 'dotnet', name: '.NET', meta: 'ASP.NET Core · .NET 8+ · EF Core' },
  { slug: 'ruby', name: 'Ruby', meta: 'Rails · Sinatra · Puma · Sidekiq' },
  { slug: 'php', name: 'PHP', meta: 'Laravel · Symfony · PHP-FPM · PECL' },
  { slug: 'rust', name: 'Rust', meta: 'Axum · Actix-web · Tokio · tracing' },
];

const GROUP_TITLE_BY_ID = new Map(DOC_GROUPS.map((g) => [g.id, g.title]));

function searchDocs(rawQuery: string): DocPageDef[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];
  const terms = q.split(/\s+/).filter(Boolean);

  return ALL_DOC_PAGES.map((page) => {
    const title = page.title.toLowerCase();
    const nav = (page.navTitle ?? '').toLowerCase();
    const desc = page.description.toLowerCase();
    const kw = page.keywords.join(' ').toLowerCase();
    const haystack = `${page.slug} ${title} ${nav} ${desc} ${kw}`;

    if (!terms.every((t) => haystack.includes(t))) return null;

    let score = 0;
    if (title === q || page.slug === q) score += 100;
    if (title.startsWith(q)) score += 50;
    if (title.includes(q)) score += 30;
    if (kw.includes(q)) score += 20;
    if (desc.includes(q)) score += 10;
    return { page, score };
  })
    .filter((entry): entry is { page: DocPageDef; score: number } => entry !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
    .map((entry) => entry.page);
}

/* -------------------------------------------------------------------------- */
/* Sidebar                                                                     */
/* -------------------------------------------------------------------------- */

const SidebarNav: React.FC<{ activeSlug?: string; onNavigate?: () => void }> = ({
  activeSlug,
  onNavigate,
}) => {
  const grouped = useMemo(
    () =>
      DOC_GROUPS.map((group) => ({
        group,
        pages: ALL_DOC_PAGES.filter((p) => p.group === group.id),
      })),
    [],
  );

  return (
    <nav aria-label="Documentation" className="space-y-6 pb-12">
      <div>
        <Link
          to="/docs"
          onClick={onNavigate}
          className={`block rounded-md px-2.5 py-1.5 text-[13px] transition ${
            !activeSlug
              ? 'bg-[var(--pg-accent-soft)] font-medium text-pg-accent'
              : 'text-pg-muted hover:bg-pg-hover hover:text-pg-text'
          }`}
        >
          Docs home
        </Link>
      </div>
      {grouped.map(({ group, pages }) => (
        <div key={group.id}>
          <div className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wider text-pg-subtle">
            {group.title}
          </div>
          <ul className="space-y-0.5">
            {pages.map((page) => {
              const isActive = page.slug === activeSlug;
              return (
                <li key={page.slug}>
                  <Link
                    to={`/docs/${page.slug}`}
                    onClick={onNavigate}
                    className={`block rounded-md px-2.5 py-1.5 text-[13px] transition ${
                      isActive
                        ? 'bg-[var(--pg-accent-soft)] font-medium text-pg-accent'
                        : 'text-pg-muted hover:bg-pg-hover hover:text-pg-text'
                    }`}
                  >
                    {page.navTitle ?? page.title}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
};

/* -------------------------------------------------------------------------- */
/* Docs Home (/docs)                                                           */
/* -------------------------------------------------------------------------- */

const DocsHome: React.FC = () => (
  <div className="mx-auto max-w-5xl px-6 py-12">
    <div className="max-w-2xl">
      <div className="text-xs font-semibold uppercase tracking-wider text-pg-accent">
        Documentation
      </div>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight text-pg-text sm:text-4xl">
        PulseGrid Docs
      </h1>
      <p className="mt-3 text-[15px] leading-7 text-pg-muted">
        Self-hosted OpenTelemetry observability in minutes. Deploy the server on any Linux host or
        Kubernetes cluster, ship host and database telemetry, and instrument your apps with standard
        OpenTelemetry SDKs.
      </p>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Link
          to="/docs/quickstart"
          className="inline-flex items-center gap-1.5 rounded-lg bg-pg-accent px-4 py-2 text-sm font-medium text-white transition hover:bg-pg-accent-hover"
        >
          <span>5-minute quickstart</span>
          <ArrowRight className="h-4 w-4" />
        </Link>
        <Link
          to="/docs/introduction"
          className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-surface px-4 py-2 text-sm font-medium text-pg-text transition hover:bg-pg-hover"
        >
          <span>How PulseGrid works</span>
        </Link>
        <Link
          to="/docs/architecture"
          className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-surface px-4 py-2 text-sm font-medium text-pg-muted transition hover:border-pg-accent/50 hover:bg-pg-hover hover:text-pg-text"
        >
          <span>Architecture &amp; cost guide</span>
        </Link>
      </div>
    </div>

    {/* 3 starting cards */}
    <section aria-labelledby="start-heading" className="mt-12">
      <h2 id="start-heading" className="text-sm font-semibold uppercase tracking-wider text-pg-subtle">
        Start here
      </h2>
      <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
        <Link
          to="/docs/docker-compose"
          className="group flex flex-col justify-between rounded-xl border border-pg-border bg-pg-surface p-5 transition hover:border-pg-accent/50 hover:bg-pg-elevated"
        >
          <div>
            <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-pg-border bg-pg-bg text-pg-accent">
              <Server className="h-4 w-4" />
            </div>
            <h3 className="mt-4 text-[15px] font-semibold text-pg-text">Install the server</h3>
            <p className="mt-1.5 text-[13.5px] leading-6 text-pg-muted">
              Run PulseGrid with Docker Compose, automatic Let's Encrypt HTTPS, or the Helm chart on
              Kubernetes.
            </p>
          </div>
          <div className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-pg-accent">
            <span>Server installation</span>
            <ChevronRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" />
          </div>
        </Link>

        <Link
          to="/docs/linux-agent"
          className="group flex flex-col justify-between rounded-xl border border-pg-border bg-pg-surface p-5 transition hover:border-pg-accent/50 hover:bg-pg-elevated"
        >
          <div>
            <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-pg-border bg-pg-bg text-pg-accent">
              <Terminal className="h-4 w-4" />
            </div>
            <h3 className="mt-4 text-[15px] font-semibold text-pg-text">
              Send data from a Linux server
            </h3>
            <p className="mt-1.5 text-[13.5px] leading-6 text-pg-muted">
              One-command OpenTelemetry Collector install for host metrics, syslog, Docker,
              PostgreSQL, and Redis.
            </p>
          </div>
          <div className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-pg-accent">
            <span>Linux agent guide</span>
            <ChevronRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" />
          </div>
        </Link>

        <Link
          to="/docs/nodejs"
          className="group flex flex-col justify-between rounded-xl border border-pg-border bg-pg-surface p-5 transition hover:border-pg-accent/50 hover:bg-pg-elevated"
        >
          <div>
            <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-pg-border bg-pg-bg text-pg-accent">
              <Code2 className="h-4 w-4" />
            </div>
            <h3 className="mt-4 text-[15px] font-semibold text-pg-text">Instrument your app</h3>
            <p className="mt-1.5 text-[13.5px] leading-6 text-pg-muted">
              Send traces, metrics, and logs over OTLP/HTTP using official OpenTelemetry SDKs — no
              proprietary agent.
            </p>
          </div>
          <div className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-pg-accent">
            <span>Pick your language</span>
            <ChevronRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" />
          </div>
        </Link>
      </div>
    </section>

    {/* Linux Distro grid */}
    <section aria-labelledby="distros-heading" className="mt-14">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="distros-heading" className="text-base font-semibold text-pg-text">
          Install by Linux distribution
        </h2>
        <Link to="/docs/kubernetes" className="text-xs font-medium text-pg-accent hover:text-pg-accent-hover">
          Or install on Kubernetes &rarr;
        </Link>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {DISTRO_CARDS.map((d) => (
          <Link
            key={d.slug}
            to={`/docs/${d.slug}`}
            className="group rounded-lg border border-pg-border bg-pg-surface px-4 py-3.5 transition hover:border-pg-accent/50 hover:bg-pg-elevated"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-pg-text group-hover:text-pg-accent">
                {d.name}
              </span>
              <ChevronRight className="h-3.5 w-3.5 text-pg-subtle transition group-hover:translate-x-0.5 group-hover:text-pg-accent" />
            </div>
            <div className="mt-1 text-xs text-pg-muted">{d.meta}</div>
          </Link>
        ))}
      </div>
    </section>

    {/* Programming Languages grid */}
    <section aria-labelledby="languages-heading" className="mt-14">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="languages-heading" className="text-base font-semibold text-pg-text">
          Instrument by programming language
        </h2>
        <Link to="/docs/ports-endpoints" className="text-xs font-medium text-pg-accent hover:text-pg-accent-hover">
          OTLP/HTTP endpoints &rarr;
        </Link>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {LANGUAGE_CARDS.map((lang) => (
          <Link
            key={lang.slug}
            to={`/docs/${lang.slug}`}
            className="group rounded-lg border border-pg-border bg-pg-surface px-4 py-3.5 transition hover:border-pg-accent/50 hover:bg-pg-elevated"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-pg-text group-hover:text-pg-accent">
                {lang.name}
              </span>
              <ChevronRight className="h-3.5 w-3.5 text-pg-subtle transition group-hover:translate-x-0.5 group-hover:text-pg-accent" />
            </div>
            <div className="mt-1 text-xs text-pg-muted">{lang.meta}</div>
          </Link>
        ))}
      </div>
    </section>

    {/* Directory of remaining guides */}
    <section aria-labelledby="more-heading" className="mt-14 border-t border-pg-border pt-10">
      <h2 id="more-heading" className="text-base font-semibold text-pg-text">
        Using &amp; operating PulseGrid
      </h2>
      <div className="mt-5 grid grid-cols-1 gap-8 sm:grid-cols-3">
        {(['use', 'admin', 'reference'] as const).map((groupId) => {
          const pages = ALL_DOC_PAGES.filter((p) => p.group === groupId);
          return (
            <div key={groupId}>
              <div className="text-xs font-semibold uppercase tracking-wider text-pg-subtle">
                {GROUP_TITLE_BY_ID.get(groupId)}
              </div>
              <ul className="mt-2.5 space-y-1.5">
                {pages.map((p) => (
                  <li key={p.slug}>
                    <Link
                      to={`/docs/${p.slug}`}
                      className="text-sm text-pg-muted transition hover:text-pg-accent"
                    >
                      {p.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  </div>
);

/* -------------------------------------------------------------------------- */
/* Not Found                                                                   */
/* -------------------------------------------------------------------------- */

const DocNotFound: React.FC<{ slug: string }> = ({ slug }) => (
  <div className="mx-auto max-w-2xl px-6 py-20 text-center">
    <div className="text-xs font-semibold uppercase tracking-wider text-pg-subtle">404</div>
    <h1 className="mt-2 text-2xl font-semibold text-pg-text">Page not found</h1>
    <p className="mt-2 text-sm text-pg-muted">
      There is no documentation page at <code className="font-mono text-pg-text">/docs/{slug}</code>.
    </p>
    <div className="mt-6 flex items-center justify-center gap-3">
      <Link
        to="/docs"
        className="inline-flex items-center gap-1.5 rounded-lg bg-pg-accent px-4 py-2 text-sm font-medium text-white transition hover:bg-pg-accent-hover"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>Back to Docs home</span>
      </Link>
      <Link
        to="/docs/quickstart"
        className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-surface px-4 py-2 text-sm font-medium text-pg-text transition hover:bg-pg-hover"
      >
        <span>Quickstart</span>
      </Link>
    </div>
  </div>
);

/* -------------------------------------------------------------------------- */
/* Main DocsPage                                                               */
/* -------------------------------------------------------------------------- */

export const DocsPage: React.FC = () => {
  const { '*': wildcard = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  const slug = wildcard.replace(/^\/+|\/+$/g, '');
  const activePage = slug ? getDocPage(slug) : undefined;
  const neighbors = activePage ? getDocNeighbors(activePage.slug) : {};

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  const searchResults = useMemo(() => searchDocs(searchQuery), [searchQuery]);

  // Close mobile drawer on route change and scroll to top (or hash anchor)
  useEffect(() => {
    setMobileNavOpen(false);
    if (location.hash) {
      const target = document.getElementById(location.hash.slice(1));
      if (target) {
        target.scrollIntoView();
        return;
      }
    }
    window.scrollTo({ top: 0 });
  }, [slug, location.hash]);

  // Keyboard shortcuts: "/" or Cmd/Ctrl+K focuses search, Escape closes dropdown
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
      } else if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        searchInputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Close search dropdown when clicking outside
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const handleSelectResult = (targetSlug: string) => {
    setSearchOpen(false);
    setSearchQuery('');
    navigate(`/docs/${targetSlug}`);
  };

  const PageBody = activePage?.body;

  return (
    <div className="min-h-screen bg-pg-bg text-pg-text">
      {/* Top navigation bar */}
      <header className="sticky top-0 z-30 border-b border-pg-border bg-pg-bg/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1400px] items-center justify-between gap-3 px-4 sm:px-6">
          {/* Left: mobile menu + brand + Docs */}
          <div className="flex items-center gap-2.5">
            {slug && (
              <button
                type="button"
                onClick={() => setMobileNavOpen((v) => !v)}
                aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-pg-border bg-pg-surface text-pg-muted hover:text-pg-text lg:hidden"
              >
                {mobileNavOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
              </button>
            )}
            <Link
              to="/"
              className="flex items-center gap-2 font-semibold tracking-tight text-pg-text transition hover:opacity-85"
            >
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-pg-accent text-white">
                <Activity className="h-3.5 w-3.5" />
              </span>
              <span className="text-sm">PulseGrid</span>
            </Link>
            <span className="text-pg-border">/</span>
            <Link
              to="/docs"
              className="text-sm font-medium text-pg-muted transition hover:text-pg-text"
            >
              Docs
            </Link>
          </div>

          {/* Center: live search */}
          <div ref={searchBoxRef} className="relative flex-1 max-w-md">
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-pg-subtle" />
              <input
                ref={searchInputRef}
                type="search"
                value={searchQuery}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchResults[0]) {
                    e.preventDefault();
                    handleSelectResult(searchResults[0].slug);
                  }
                }}
                placeholder="Search docs..."
                aria-label="Search documentation"
                className="w-full rounded-lg border border-pg-border bg-pg-surface py-1.5 pl-8 pr-10 text-xs text-pg-text placeholder:text-pg-subtle focus:border-pg-accent focus:outline-none"
              />
              <kbd className="pointer-events-none absolute right-2.5 hidden rounded border border-pg-border bg-pg-elevated px-1.5 py-0.5 font-mono text-[10px] text-pg-subtle sm:inline-block">
                /
              </kbd>
            </div>

            {searchOpen && searchQuery.trim() !== '' && (
              <div className="absolute left-0 right-0 top-full z-40 mt-1.5 overflow-hidden rounded-lg border border-pg-border bg-pg-surface shadow-lg">
                {searchResults.length === 0 ? (
                  <div className="px-4 py-3 text-xs text-pg-muted">
                    No matching docs for &ldquo;{searchQuery}&rdquo;.
                  </div>
                ) : (
                  <ul className="max-h-80 divide-y divide-pg-border overflow-y-auto">
                    {searchResults.map((result) => (
                      <li key={result.slug}>
                        <button
                          type="button"
                          onClick={() => handleSelectResult(result.slug)}
                          className="w-full cursor-pointer px-3.5 py-2.5 text-left transition hover:bg-pg-hover"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-pg-text">{result.title}</span>
                            <span className="text-[10px] uppercase tracking-wider text-pg-subtle">
                              {GROUP_TITLE_BY_ID.get(result.group)}
                            </span>
                          </div>
                          <p className="mt-0.5 line-clamp-1 text-[11.5px] text-pg-muted">
                            {result.description}
                          </p>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* Right: ThemeToggle, Open console, GitHub */}
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <a
              href={REPO_URL}
              target="_blank"
              rel="noreferrer noopener"
              className="hidden items-center gap-1 rounded-md border border-pg-border bg-pg-surface px-2.5 py-1.5 text-xs font-medium text-pg-muted transition hover:bg-pg-hover hover:text-pg-text sm:inline-flex"
            >
              <span>GitHub</span>
              <ExternalLink className="h-3 w-3" />
            </a>
            <Link
              to="/console/overview"
              className="inline-flex items-center gap-1 rounded-md bg-pg-accent px-3 py-1.5 text-xs font-medium text-white transition hover:bg-pg-accent-hover"
            >
              <span>Open console</span>
            </Link>
          </div>
        </div>
      </header>

      {/* Body */}
      {!slug ? (
        <DocsHome />
      ) : !activePage ? (
        <DocNotFound slug={slug} />
      ) : (
        <div className="mx-auto flex max-w-[1400px]">
          {/* Desktop sidebar */}
          <aside className="hidden w-64 shrink-0 border-r border-pg-border px-4 pt-6 lg:block">
            <div className="sticky top-20 max-h-[calc(100vh-5.5rem)] overflow-y-auto pr-1">
              <SidebarNav activeSlug={activePage.slug} />
            </div>
          </aside>

          {/* Mobile sidebar drawer */}
          {mobileNavOpen && (
            <div className="fixed inset-0 z-40 flex lg:hidden">
              <div
                className="fixed inset-0 bg-black/50"
                onClick={() => setMobileNavOpen(false)}
                aria-hidden="true"
              />
              <aside className="relative z-50 w-72 max-w-[85vw] overflow-y-auto border-r border-pg-border bg-pg-bg px-4 pt-5 shadow-xl">
                <div className="mb-4 flex items-center justify-between px-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-pg-subtle">
                    Navigation
                  </span>
                  <button
                    type="button"
                    onClick={() => setMobileNavOpen(false)}
                    aria-label="Close navigation menu"
                    className="rounded-md p-1 text-pg-muted hover:bg-pg-hover hover:text-pg-text"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <SidebarNav activeSlug={activePage.slug} onNavigate={() => setMobileNavOpen(false)} />
              </aside>
            </div>
          )}

          {/* Article column */}
          <main className="min-w-0 flex-1 px-6 py-10 sm:px-10">
            <article className="mx-auto max-w-3xl">
              <div className="text-xs font-semibold uppercase tracking-wider text-pg-accent">
                {GROUP_TITLE_BY_ID.get(activePage.group)}
              </div>
              <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-pg-text sm:text-3xl">
                {activePage.title}
              </h1>
              <p className="mt-2 border-b border-pg-border pb-6 text-[15px] leading-7 text-pg-muted">
                {activePage.description}
              </p>

              <div className="pt-2">{PageBody && <PageBody />}</div>

              {/* Previous / Next navigation */}
              <nav
                aria-label="Page pagination"
                className="mt-14 grid grid-cols-1 gap-3 border-t border-pg-border pt-6 sm:grid-cols-2"
              >
                {neighbors.prev ? (
                  <Link
                    to={`/docs/${neighbors.prev.slug}`}
                    className="group flex flex-col rounded-lg border border-pg-border bg-pg-surface px-4 py-3 transition hover:border-pg-accent/50 hover:bg-pg-elevated"
                  >
                    <span className="inline-flex items-center gap-1 text-[11px] uppercase tracking-wider text-pg-subtle">
                      <ArrowLeft className="h-3 w-3" />
                      Previous
                    </span>
                    <span className="mt-1 text-sm font-medium text-pg-text group-hover:text-pg-accent">
                      {neighbors.prev.title}
                    </span>
                  </Link>
                ) : (
                  <div />
                )}
                {neighbors.next && (
                  <Link
                    to={`/docs/${neighbors.next.slug}`}
                    className="group flex flex-col items-end rounded-lg border border-pg-border bg-pg-surface px-4 py-3 text-right transition hover:border-pg-accent/50 hover:bg-pg-elevated"
                  >
                    <span className="inline-flex items-center gap-1 text-[11px] uppercase tracking-wider text-pg-subtle">
                      Next
                      <ArrowRight className="h-3 w-3" />
                    </span>
                    <span className="mt-1 text-sm font-medium text-pg-text group-hover:text-pg-accent">
                      {neighbors.next.title}
                    </span>
                  </Link>
                )}
              </nav>
            </article>
          </main>
        </div>
      )}
    </div>
  );
};
