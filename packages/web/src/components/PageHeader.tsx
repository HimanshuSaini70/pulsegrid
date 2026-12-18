import React from 'react';

/**
 * Shared console page header.
 *
 * Every console page uses this so titles, descriptions, and actions look and
 * behave the same everywhere. Keep titles short and in plain language
 * ("Alerts", not "Alerting, Hysteresis & Multi-Channel Notifications") and put
 * one sentence of "what you can do here" in the description.
 */
export interface PageHeaderProps {
  /** Short, plain-language page title, e.g. "Alerts". */
  title: string;
  /** One sentence describing what the user can do on this page. */
  description?: React.ReactNode;
  /** Optional small element rendered next to the title (e.g. a Live badge). */
  badge?: React.ReactNode;
  /** Buttons rendered on the right. Put the single primary action last. */
  actions?: React.ReactNode;
  /** Optional content rendered under the header row (e.g. tabs). */
  children?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({ title, description, badge, actions, children }) => (
  <header className="mb-6">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-xl font-semibold tracking-tight text-pg-text">{title}</h1>
          {badge}
        </div>
        {description ? <p className="mt-1 max-w-3xl text-sm text-pg-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
    {children ? <div className="mt-4">{children}</div> : null}
  </header>
);

/** Secondary (outline) button styling shared by page headers. */
export const pageButtonSecondary =
  'inline-flex items-center gap-1.5 rounded-md border border-pg-border bg-pg-surface px-3 py-1.5 text-sm font-medium text-pg-text transition-colors hover:bg-pg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pg-accent disabled:opacity-50';

/**
 * Primary (accent) button styling shared by page headers.
 * Note: light theme remaps Tailwind's `text-white`, so we use an explicit #fff
 * plus the unlayered `pg-btn-primary` class to keep text readable on indigo.
 */
export const pageButtonPrimary =
  'pg-btn-primary inline-flex items-center gap-1.5 rounded-md bg-pg-accent px-3 py-1.5 text-sm font-medium text-[#fff] transition-colors hover:bg-pg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pg-accent focus-visible:ring-offset-2 focus-visible:ring-offset-pg-bg disabled:opacity-50';

export default PageHeader;
