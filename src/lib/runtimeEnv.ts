/** Direct loopback probes only make sense on this machine, or when explicitly requested. */
export function canProbeLocalGateway(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  const params = new URLSearchParams(window.location.search);
  if (params.get('local') === '1') return true;
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}
