import type { NavSection } from '../types/pica';

export const NAV_SECTIONS: NavSection[] = [
  'workspace',
  'agents',
  'providers',
  'routing',
  'remote',
  'tenants',
  'masking',
  'gateway',
  'insights',
  'library',
];

export function sectionFromHash(hash: string): NavSection {
  const raw = hash.replace(/^#/, '').replace(/^\//, '').split(/[?#]/)[0];
  return NAV_SECTIONS.includes(raw as NavSection) ? (raw as NavSection) : 'workspace';
}

export function isKnownSectionHash(hash: string): boolean {
  if (!hash || hash === '#') return false;
  const raw = hash.replace(/^#/, '').replace(/^\//, '').split(/[?#]/)[0];
  return NAV_SECTIONS.includes(raw as NavSection);
}

export function hashForSection(section: NavSection): string {
  return `#/${section}`;
}
