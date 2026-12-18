import React, { useCallback, useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, Copy, Info, Lightbulb, Link2 } from 'lucide-react';

/* -------------------------------------------------------------------------- */
/* Code blocks                                                                 */
/* -------------------------------------------------------------------------- */

function normalizeCode(code: string): string {
  return code.replace(/^\n+/, '').replace(/\s+$/, '');
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
}

const CopyButton: React.FC<{ text: string }> = ({ text }) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return undefined;
    const t = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(t);
  }, [copied]);

  return (
    <button
      type="button"
      onClick={async () => setCopied(await copyText(text))}
      className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-pg-muted transition hover:bg-pg-hover hover:text-pg-text"
      aria-label={copied ? 'Copied to clipboard' : 'Copy code to clipboard'}
    >
      {copied ? <Check className="h-3 w-3 text-pg-accent" /> : <Copy className="h-3 w-3" />}
      <span>{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
};

export interface DocCodeProps {
  code: string;
  /** Language label shown in the header (bash, yaml, json, ...). */
  lang?: string;
  /** Optional file name or caption shown before the language label. */
  title?: string;
  /** Render without the outer margin (used inside tabs). */
  bare?: boolean;
}

export const DocCode: React.FC<DocCodeProps> = ({ code, lang = 'bash', title, bare = false }) => {
  const text = normalizeCode(code);
  return (
    <div
      className={`overflow-hidden rounded-lg border border-pg-border bg-pg-elevated ${bare ? '' : 'my-4'}`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-pg-border px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2 text-[11px]">
          {title && <span className="truncate font-mono text-pg-text">{title}</span>}
          <span className="font-mono uppercase tracking-wider text-pg-subtle">{lang}</span>
        </div>
        <CopyButton text={text} />
      </div>
      <pre className="overflow-x-auto px-4 py-3 text-[12.5px] leading-relaxed text-pg-text">
        <code className="font-mono">{text}</code>
      </pre>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* Tabs (optionally synchronised across the page, e.g. npm / yarn / pnpm)     */
/* -------------------------------------------------------------------------- */

const TAB_EVENT = 'pulsegrid-docs-tab';
const tabStorageKey = (syncKey: string) => `pulsegrid-docs-tab:${syncKey}`;

function readSyncedTab(syncKey?: string): string | null {
  if (!syncKey) return null;
  try {
    return window.localStorage.getItem(tabStorageKey(syncKey));
  } catch {
    return null;
  }
}

export interface TabItem {
  label: string;
  content: React.ReactNode;
}

export const Tabs: React.FC<{ items: TabItem[]; syncKey?: string }> = ({ items, syncKey }) => {
  const baseId = useId();
  const [active, setActive] = useState<string>(() => {
    const stored = readSyncedTab(syncKey);
    return stored && items.some((i) => i.label === stored) ? stored : items[0]?.label ?? '';
  });

  useEffect(() => {
    if (!syncKey) return undefined;
    const onSync = (event: Event) => {
      const detail = (event as CustomEvent<{ key: string; label: string }>).detail;
      if (detail?.key === syncKey && items.some((i) => i.label === detail.label)) {
        setActive(detail.label);
      }
    };
    window.addEventListener(TAB_EVENT, onSync);
    return () => window.removeEventListener(TAB_EVENT, onSync);
  }, [syncKey, items]);

  const select = useCallback(
    (label: string) => {
      setActive(label);
      if (!syncKey) return;
      try {
        window.localStorage.setItem(tabStorageKey(syncKey), label);
      } catch {
        // storage unavailable: keep local state only
      }
      window.dispatchEvent(new CustomEvent(TAB_EVENT, { detail: { key: syncKey, label } }));
    },
    [syncKey],
  );

  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const next = items[(index + delta + items.length) % items.length];
    if (next) {
      select(next.label);
      document.getElementById(`${baseId}-tab-${next.label}`)?.focus();
    }
  };

  const current = items.find((i) => i.label === active) ?? items[0];

  return (
    <div className="my-4">
      <div role="tablist" className="flex flex-wrap gap-1 border-b border-pg-border">
        {items.map((item, index) => {
          const selected = item.label === current?.label;
          return (
            <button
              key={item.label}
              id={`${baseId}-tab-${item.label}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${baseId}-panel`}
              tabIndex={selected ? 0 : -1}
              onClick={() => select(item.label)}
              onKeyDown={(e) => onKeyDown(e, index)}
              className={`-mb-px cursor-pointer border-b-2 px-3 py-1.5 text-xs font-medium transition ${
                selected
                  ? 'border-pg-accent text-pg-text'
                  : 'border-transparent text-pg-muted hover:text-pg-text'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      <div id={`${baseId}-panel`} role="tabpanel" className="pt-3 [&>*:first-child]:mt-0">
        {current?.content}
      </div>
    </div>
  );
};

export interface CodeTab {
  label: string;
  code: string;
  lang?: string;
  title?: string;
}

export const CodeTabs: React.FC<{ tabs: CodeTab[]; syncKey?: string }> = ({ tabs, syncKey }) => (
  <Tabs
    syncKey={syncKey}
    items={tabs.map((t) => ({
      label: t.label,
      content: <DocCode bare code={t.code} lang={t.lang ?? 'bash'} title={t.title} />,
    }))}
  />
);

/* -------------------------------------------------------------------------- */
/* Typography                                                                  */
/* -------------------------------------------------------------------------- */

export function slugifyHeading(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

function textOf(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) return textOf(node.props.children);
  return '';
}

export const H2: React.FC<{ id?: string; children: React.ReactNode }> = ({ id, children }) => {
  const anchor = id ?? slugifyHeading(textOf(children));
  return (
    <h2
      id={anchor}
      className="group mt-10 mb-3 scroll-mt-20 text-lg font-semibold tracking-tight text-pg-text"
    >
      {children}
      <a
        href={`#${anchor}`}
        aria-label="Link to this section"
        className="ml-2 inline-flex align-middle text-pg-subtle opacity-0 transition group-hover:opacity-100 focus:opacity-100"
      >
        <Link2 className="h-3.5 w-3.5" />
      </a>
    </h2>
  );
};

export const H3: React.FC<{ id?: string; children: React.ReactNode }> = ({ id, children }) => (
  <h3
    id={id ?? slugifyHeading(textOf(children))}
    className="mt-6 mb-2 scroll-mt-20 text-sm font-semibold text-pg-text"
  >
    {children}
  </h3>
);

export const P: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="my-3 text-[14px] leading-7 text-pg-muted">{children}</p>
);

export const C: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <code className="rounded border border-pg-border bg-pg-elevated px-1 py-px font-mono text-[12.5px] text-pg-text">
    {children}
  </code>
);

export const UL: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <ul className="my-3 list-disc space-y-1.5 pl-5 text-[14px] leading-7 text-pg-muted marker:text-pg-subtle">
    {children}
  </ul>
);

export const OL: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <ol className="my-3 list-decimal space-y-1.5 pl-5 text-[14px] leading-7 text-pg-muted marker:text-pg-subtle">
    {children}
  </ol>
);

export const Strong: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <strong className="font-semibold text-pg-text">{children}</strong>
);

/** Link to another docs page: `<DocLink to="ubuntu">` or `<DocLink to="configuration#ai">`. */
export const DocLink: React.FC<{ to: string; children: React.ReactNode }> = ({ to, children }) => (
  <Link
    to={`/docs/${to}`}
    className="font-medium text-pg-accent underline decoration-pg-accent/30 underline-offset-2 transition hover:text-pg-accent-hover hover:decoration-pg-accent-hover"
  >
    {children}
  </Link>
);

export const Ext: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
  <a
    href={href}
    target="_blank"
    rel="noreferrer noopener"
    className="font-medium text-pg-accent underline decoration-pg-accent/30 underline-offset-2 transition hover:text-pg-accent-hover hover:decoration-pg-accent-hover"
  >
    {children}
  </a>
);

/* -------------------------------------------------------------------------- */
/* Callouts, tables, FAQ                                                       */
/* -------------------------------------------------------------------------- */

type CalloutTone = 'note' | 'tip' | 'warning';

const CALLOUT_STYLES: Record<
  CalloutTone,
  { icon: React.ComponentType<{ className?: string }>; label: string; box: string; iconClass: string }
> = {
  note: {
    icon: Info,
    label: 'Note',
    box: 'border-[var(--pg-accent-border)] bg-[var(--pg-accent-soft)]',
    iconClass: 'text-pg-accent',
  },
  tip: {
    icon: Lightbulb,
    label: 'Tip',
    box: 'border-pg-border bg-pg-surface',
    iconClass: 'text-pg-accent',
  },
  warning: {
    icon: AlertTriangle,
    label: 'Important',
    box: 'border-[color-mix(in_srgb,var(--pg-warning)_35%,transparent)] bg-[color-mix(in_srgb,var(--pg-warning)_8%,transparent)]',
    iconClass: 'text-[var(--pg-warning)]',
  },
};

export const Callout: React.FC<{ tone?: CalloutTone; title?: string; children: React.ReactNode }> = ({
  tone = 'note',
  title,
  children,
}) => {
  const style = CALLOUT_STYLES[tone];
  const Icon = style.icon;
  return (
    <div className={`my-5 flex gap-3 rounded-lg border px-4 py-3 ${style.box}`}>
      <Icon className={`mt-1 h-4 w-4 shrink-0 ${style.iconClass}`} />
      <div className="min-w-0 text-[13.5px] leading-6 text-pg-muted [&_p]:my-1.5 [&_p]:text-[13.5px] [&_p]:leading-6">
        <div className="font-semibold text-pg-text">{title ?? style.label}</div>
        {children}
      </div>
    </div>
  );
};

export const DocTable: React.FC<{ head: React.ReactNode[]; rows: React.ReactNode[][] }> = ({ head, rows }) => (
  <div className="my-4 overflow-x-auto rounded-lg border border-pg-border">
    <table className="w-full border-collapse text-left text-[13px]">
      <thead className="bg-pg-surface">
        <tr>
          {head.map((h, i) => (
            <th key={i} className="border-b border-pg-border px-3 py-2 font-semibold text-pg-text">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, r) => (
          <tr key={r} className="border-b border-pg-border last:border-b-0">
            {row.map((cell, c) => (
              <td key={c} className="px-3 py-2 align-top leading-6 text-pg-muted">
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

export const Faq: React.FC<{ q: string; children: React.ReactNode }> = ({ q, children }) => (
  <details className="group my-2 rounded-lg border border-pg-border bg-pg-surface px-4 py-3 open:bg-pg-bg">
    <summary className="cursor-pointer list-none text-sm font-medium text-pg-text marker:hidden">
      <span className="mr-2 inline-block text-pg-subtle transition group-open:rotate-90">&#8250;</span>
      {q}
    </summary>
    <div className="mt-2 pl-4 [&>*:first-child]:mt-0">{children}</div>
  </details>
);
