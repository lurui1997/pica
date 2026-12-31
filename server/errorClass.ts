export type UpstreamErrorClass =
  | 'rate_limit'
  | 'quota'
  | 'context_overflow'
  | 'invalid_request'
  | 'auth'
  | 'overloaded'
  | 'network';

export interface ClassifiedUpstreamError {
  class: UpstreamErrorClass;
  status: number;
  summary: string;
}

const CONTEXT_PATTERNS = [
  /context[_ ]length/i,
  /maximum context/i,
  /context window/i,
  /too many tokens/i,
  /prompt is too long/i,
  /context_length_exceeded/i,
  /max(?:imum)?(?:_| )?tokens/i,
  /上下文超长/,
  /超过最大(?:上下文|长度)/,
];

const QUOTA_PATTERNS = [/insufficient[_ ]quota/i, /out of credit/i, /billing/i, /余额不足/, /quota exceeded/i];
const RATE_PATTERNS = [/rate[_ ]limit/i, /too many requests/i, /限流/];
const AUTH_PATTERNS = [/invalid api key/i, /unauthorized/i, /authentication/i, /invalid[_ ]key/i, /密钥/];
const OVERLOAD_PATTERNS = [/overloaded/i, /capacity/i, /temporarily unavailable/i, /server_error/i];
const INVALID_PATTERNS = [/invalid_request/i, /invalid request/i, /schema is invalid/i, /malformed/i];

export function classifyUpstreamError(input: {
  status?: number;
  body?: unknown;
  networkError?: string;
}): ClassifiedUpstreamError {
  if (input.networkError) {
    return {
      class: 'network',
      status: 502,
      summary: redactErrorSummary(input.networkError),
    };
  }

  const status = input.status ?? 502;
  const text = flattenBody(input.body);
  const summary = redactErrorSummary(text || `HTTP ${status}`);

  if (CONTEXT_PATTERNS.some((re) => re.test(text))) {
    return { class: 'context_overflow', status, summary };
  }
  if (status === 401 || status === 403 || AUTH_PATTERNS.some((re) => re.test(text))) {
    return { class: 'auth', status, summary };
  }
  if (status === 429 || RATE_PATTERNS.some((re) => re.test(text))) {
    return { class: 'rate_limit', status, summary };
  }
  if (status === 402 || QUOTA_PATTERNS.some((re) => re.test(text))) {
    return { class: 'quota', status, summary };
  }
  if (status === 400 || INVALID_PATTERNS.some((re) => re.test(text))) {
    return { class: 'invalid_request', status, summary };
  }
  if (status === 503 || status === 529 || OVERLOAD_PATTERNS.some((re) => re.test(text))) {
    return { class: 'overloaded', status, summary };
  }
  if (status >= 500) {
    return { class: 'overloaded', status, summary };
  }
  return { class: 'invalid_request', status, summary };
}

export function shouldFailover(errorClass: UpstreamErrorClass): boolean {
  return errorClass !== 'context_overflow' && errorClass !== 'invalid_request';
}

export function clientStatusForError(errorClass: UpstreamErrorClass, upstreamStatus: number): number {
  if (errorClass === 'context_overflow' || errorClass === 'invalid_request') return 400;
  if (errorClass === 'auth') return 401;
  if (errorClass === 'rate_limit') return 429;
  if (errorClass === 'quota') return 402;
  return upstreamStatus >= 400 ? upstreamStatus : 502;
}

export function redactErrorSummary(body: unknown): string {
  const raw = typeof body === 'string' ? body : flattenBody(body);
  return raw
    .replace(/sk-[a-zA-Z0-9_\-]{8,}/g, 'sk-••••')
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, 'Bearer ••••')
    .replace(/x-api-key["\s:=]+[^\s"]+/gi, 'x-api-key ••••')
    .replace(/\b(api[_-]?key|access[_-]?token)(["']?\s*[:=]\s*["']?)[^\s"'&,}]+/gi, '$1$2••••')
    .replace(/\bAIza[0-9A-Za-z_\-]{20,}/g, 'AIza••••')
    .slice(0, 280);
}

function flattenBody(body: unknown): string {
  if (body == null) return '';
  if (typeof body === 'string') return body;
  try {
    return JSON.stringify(body);
  } catch {
    return String(body);
  }
}
