/** True for the machine serving this page, not for a public demo host. */
export function isLocalHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

/** Loopback, or an explicit `?local=1` opt-in from a non-local host. */
export function wantsLocalConsole(hostname: string, search: string): boolean {
  if (isLocalHostname(hostname)) return true;
  return new URLSearchParams(search).get('local') === '1';
}

/** Direct loopback probes only make sense on this machine, or when explicitly requested. */
export function canProbeLocalGateway(): boolean {
  if (typeof window === 'undefined') return false;
  return wantsLocalConsole(window.location.hostname, window.location.search);
}
