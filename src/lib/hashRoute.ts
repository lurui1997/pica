import type { NavSection } from '../types/pica';
import { wantsLocalConsole } from './runtimeEnv';

export const NAV_SECTIONS: NavSection[] = [
  'quickstart',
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

/** Views a newcomer does not need on the first visit. */
export const GOVERNANCE_SECTIONS: NavSection[] = [
  'workspace',
  'tenants',
  'remote',
  'insights',
  'library',
];

const ALIASES: Record<string, NavSection> = {
  setup: 'quickstart',
};

export type AppSurface =
  | { kind: 'landing' }
  | { kind: 'console'; section: NavSection };

export function hashToken(hash: string): string {
  const path = hash.replace(/^#/, '').trim().split(/[?#]/)[0] ?? '';
  const parts = path.split('/').filter(Boolean);
  return (parts[0] ?? '').toLowerCase();
}

export function sectionFromToken(token: string): NavSection | null {
  const aliased = Object.hasOwn(ALIASES, token) ? ALIASES[token] : undefined;
  if (aliased) return aliased;
  return NAV_SECTIONS.includes(token as NavSection) ? (token as NavSection) : null;
}

export function sectionFromHash(hash: string): NavSection {
  return sectionFromToken(hashToken(hash)) ?? 'workspace';
}

export function isKnownSectionHash(hash: string): boolean {
  const token = hashToken(hash);
  if (!token || token === 'welcome' || Object.hasOwn(ALIASES, token)) return false;
  return sectionFromToken(token) !== null;
}

export function hashForSection(section: NavSection): string {
  return `#/${section}`;
}

export function isGovernanceSection(section: NavSection): boolean {
  return GOVERNANCE_SECTIONS.includes(section);
}

/**
 * Public demo hosts open on the product entry.
 * Loopback and `?local=1` open the console, unless the visitor explicitly asked for `#/welcome`.
 * A concrete view hash always wins.
 */
export function resolveSurface(input: {
  hostname: string;
  search: string;
  hash: string;
}): AppSurface {
  const token = hashToken(input.hash);
  if (token === 'welcome') return { kind: 'landing' };
  const section = sectionFromToken(token);
  if (section) return { kind: 'console', section };
  if (wantsLocalConsole(input.hostname, input.search)) {
    return { kind: 'console', section: 'workspace' };
  }
  return { kind: 'landing' };
}
