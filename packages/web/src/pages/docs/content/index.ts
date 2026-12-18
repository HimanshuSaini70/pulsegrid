import { DOC_GROUPS, type DocGroupId, type DocPageDef } from '../types';
import { getStartedPages } from './getStarted';
import { architecturePages } from './architecture';
import { installServerPages } from './installServer';
import { distroPages } from './distros';
import { sendDataPages } from './sendData';
import { languagePages } from './languages';
import { usePulseGridPages } from './usePulseGrid';
import { adminPages, referencePages } from './adminAndRef';

export { DOC_GROUPS };
export type { DocGroupId, DocPageDef };

export const ALL_DOC_PAGES: DocPageDef[] = [
  ...getStartedPages,
  ...architecturePages,
  ...installServerPages,
  ...distroPages,
  ...sendDataPages,
  ...languagePages,
  ...usePulseGridPages,
  ...adminPages,
  ...referencePages,
];

const BY_SLUG = new Map<string, DocPageDef>(ALL_DOC_PAGES.map((p) => [p.slug, p]));

export function getDocPage(slug: string): DocPageDef | undefined {
  return BY_SLUG.get(slug);
}

export function getDocNeighbors(slug: string): { prev?: DocPageDef; next?: DocPageDef } {
  const index = ALL_DOC_PAGES.findIndex((p) => p.slug === slug);
  if (index === -1) return {};
  return {
    prev: index > 0 ? ALL_DOC_PAGES[index - 1] : undefined,
    next: index < ALL_DOC_PAGES.length - 1 ? ALL_DOC_PAGES[index + 1] : undefined,
  };
}
