import type http from 'node:http';
import { isLoopbackIp, normalizeIp } from '../src/engine/rbac';
import type { RbacPermission, TokenScope } from '../src/types/pica';
import {
  authenticateAndAuthorize,
  isAllowedControlPlaneOrigin,
  type RequestSecurityContext,
} from './security';
import type { PicaLocalStore } from './storage';

export const CORS_HEADERS =
  'Content-Type, Authorization, x-api-key, anthropic-version, x-goog-api-key, x-pica-agent, x-pica-tenant, x-pica-project, x-pica-role, x-pica-token';
export const CORS_METHODS = 'GET, POST, PATCH, PUT, DELETE, OPTIONS';

const MAX_JSON_BODY_BYTES = 4 * 1024 * 1024; // 4 MB guard for large prompts/diffs

export function applyCorsHeaders(
  req: http.IncomingMessage | undefined,
  headers: Record<string, string>,
  surface: 'control' | 'proxy'
): void {
  if (surface === 'proxy' || !req) {
    headers['Access-Control-Allow-Origin'] = '*';
    headers['Access-Control-Allow-Headers'] = CORS_HEADERS;
    headers['Access-Control-Allow-Methods'] = CORS_METHODS;
    return;
  }
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  const socketIp = normalizeIp(req.socket?.remoteAddress);
  if (
    origin &&
    isAllowedControlPlaneOrigin(origin, req.headers.host, isLoopbackIp(socketIp))
  ) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
    headers['Access-Control-Allow-Headers'] = CORS_HEADERS;
    headers['Access-Control-Allow-Methods'] = CORS_METHODS;
  }
}

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly errorType: string,
    message: string
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function sendJson(
  res: http.ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders?: Record<string, string>,
  req?: http.IncomingMessage,
  surface: 'control' | 'proxy' = 'proxy'
): void {
  if (res.headersSent) return;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...(extraHeaders ?? {}),
  };
  applyCorsHeaders(req, headers, surface);
  res.writeHead(status, headers);
  res.end(JSON.stringify(payload, null, 2));
}

export function readJsonBody(
  req: http.IncomingMessage
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk) => {
      const buf = Buffer.from(chunk);
      total += buf.length;
      if (total > MAX_JSON_BODY_BYTES) {
        reject(new HttpError(413, 'pica_payload_too_large', 'Request JSON exceeds 4 MB limit.'));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {});
      } catch (err) {
        reject(new HttpError(400, 'pica_invalid_json', `Invalid JSON body: ${String(err)}`));
      }
    });
    req.on('error', reject);
  });
}

export interface RouteAuthPolicy {
  requiredPermission?: RbacPermission;
  requiredScope?: TokenScope;
  gatewayErrorFormat?: boolean;
}

export interface RouteContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  pathname: string;
  params: Record<string, string>;
  sec?: RequestSecurityContext;
  jsonBody: () => Promise<Record<string, unknown>>;
  send: (status: number, payload: unknown, extraHeaders?: Record<string, string>) => void;
}

type RouteHandler = (ctx: RouteContext) => Promise<void> | void;

interface CompiledRoute {
  method: string;
  pattern: RegExp;
  paramNames: string[];
  auth?: RouteAuthPolicy;
  handler: RouteHandler;
}

function compilePattern(pathPattern: string | RegExp): {
  regex: RegExp;
  paramNames: string[];
} {
  if (pathPattern instanceof RegExp) {
    return { regex: pathPattern, paramNames: [] };
  }
  const paramNames: string[] = [];
  const escaped = pathPattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/:([a-zA-Z0-9_]+)/g, (_, name: string) => {
      paramNames.push(name);
      return '([^/]+)';
    });
  return { regex: new RegExp(`^${escaped}$`), paramNames };
}

export class MicroRouter {
  private routes: CompiledRoute[] = [];

  public register(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    pathPattern: string | RegExp,
    handler: RouteHandler,
    auth?: RouteAuthPolicy
  ): void {
    const { regex, paramNames } = compilePattern(pathPattern);
    this.routes.push({ method, pattern: regex, paramNames, auth, handler });
  }

  public get(path: string | RegExp, handler: RouteHandler, auth?: RouteAuthPolicy): void {
    this.register('GET', path, handler, auth);
  }
  public post(path: string | RegExp, handler: RouteHandler, auth?: RouteAuthPolicy): void {
    this.register('POST', path, handler, auth);
  }
  public patch(path: string | RegExp, handler: RouteHandler, auth?: RouteAuthPolicy): void {
    this.register('PATCH', path, handler, auth);
  }
  public delete(path: string | RegExp, handler: RouteHandler, auth?: RouteAuthPolicy): void {
    this.register('DELETE', path, handler, auth);
  }

  public async dispatch(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    url: URL,
    store: PicaLocalStore
  ): Promise<boolean> {
    const method = (req.method || 'GET').toUpperCase();
    const pathname = url.pathname;
    const surface: 'control' | 'proxy' =
      pathname === '/api' || pathname.startsWith('/api/') ? 'control' : 'proxy';

    for (const route of this.routes) {
      if (route.method !== method) continue;
      const match = pathname.match(route.pattern);
      if (!match) continue;

      const params: Record<string, string> = {};
      route.paramNames.forEach((name, idx) => {
        params[name] = decodeURIComponent(match[idx + 1] ?? '');
      });
      // Also expose numbered capture groups for RegExp routes
      for (let i = 1; i < match.length; i++) {
        params[String(i)] = match[i] ?? '';
      }

      let sec: RequestSecurityContext | undefined;
      if (route.auth) {
        const authResult = authenticateAndAuthorize(req, store, {
          requiredPermission: route.auth.requiredPermission,
          requiredScope: route.auth.requiredScope,
          targetLabel: pathname,
        });
        if (!authResult.ok) {
          const extra =
            authResult.retryAfterSec !== undefined
              ? { 'Retry-After': String(authResult.retryAfterSec) }
              : undefined;
          if (route.auth.gatewayErrorFormat) {
            sendJson(
              res,
              authResult.status,
              { error: { type: authResult.errorType, message: authResult.message } },
              extra,
              req,
              surface
            );
          } else {
            sendJson(
              res,
              authResult.status,
              { error: authResult.message, type: authResult.errorType },
              extra,
              req,
              surface
            );
          }
          return true;
        }
        sec = authResult.ctx;
      }

      let cachedBody: Record<string, unknown> | null = null;
      const ctx: RouteContext = {
        req,
        res,
        url,
        pathname,
        params,
        sec,
        jsonBody: async () => {
          if (!cachedBody) cachedBody = await readJsonBody(req);
          return cachedBody;
        },
        send: (status, payload, extraHeaders) =>
          sendJson(res, status, payload, extraHeaders, req, surface),
      };

      try {
        await route.handler(ctx);
      } catch (err) {
        if (err instanceof HttpError) {
          sendJson(
            res,
            err.status,
            { error: { type: err.errorType, message: err.message } },
            undefined,
            req,
            surface
          );
        } else {
          sendJson(
            res,
            500,
            { error: { type: 'pica_internal_error', message: String(err) } },
            undefined,
            req,
            surface
          );
        }
      }
      return true;
    }

    return false;
  }
}
