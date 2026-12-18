import type React from 'react';

export type DocGroupId =
  | 'get-started'
  | 'install'
  | 'send-data'
  | 'instrument'
  | 'use'
  | 'admin'
  | 'reference';

export interface DocGroup {
  id: DocGroupId;
  title: string;
}

export interface DocPageDef {
  /** URL segment, rendered at /docs/<slug>. */
  slug: string;
  /** Page heading and sidebar label. */
  title: string;
  /** Optional shorter label for the sidebar. */
  navTitle?: string;
  group: DocGroupId;
  /** One-sentence summary used under the title and in search results. */
  description: string;
  /** Extra search terms (aliases, frameworks, package managers, distro names). */
  keywords: string[];
  body: React.ComponentType;
}

export const DOC_GROUPS: readonly DocGroup[] = [
  { id: 'get-started', title: 'Get started' },
  { id: 'install', title: 'Install the server' },
  { id: 'send-data', title: 'Send data' },
  { id: 'instrument', title: 'Instrument your app' },
  { id: 'use', title: 'Use PulseGrid' },
  { id: 'admin', title: 'Administration' },
  { id: 'reference', title: 'Reference' },
];
