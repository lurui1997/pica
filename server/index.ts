import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PicaState } from '../src/types/pica';
import { scanInstalledAgents } from './agentConfig';
import { applyCorsHeaders, MicroRouter, sendJson } from './httpRouter';
import { GatewayRouter } from './router';
import { registerAgentRoutes } from './routes/agentRoutes';
import { registerGatewayRoutes, type RouteDeps } from './routes/gatewayRoutes';
import { registerSecurityRoutes } from './routes/securityRoutes';
import { registerWorkspaceRoutes } from './routes/workspaceRoutes';
import { denyControlPlaneRequest } from './security';
import { PicaLocalStore } from './storage';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

export interface PicaServerOptions {
  port?: number;
  host?: string;
  picaHome?: string;
  userHome?: string;
  distDir?: string;
}

export interface PicaServerHandle {
  server: http.Server;
  store: PicaLocalStore;
  router: GatewayRouter;
  port: number;
  host: string;
  baseUrl: string;
  close: () => Promise<void>;
}

function hydrateWithRuntimeHealth(
  store: PicaLocalStore,
  router: GatewayRouter,
  userHome?: string,
  tenantIdOverride?: string
): PicaState {
  const base = store.getHydratedState(tenantIdOverride);
  const scannedAgents = scanInstalledAgents(base.agents, userHome);
  return {
    ...base,
    agents: scannedAgents,
    providers: base.providers.map((p) => {
      const eff = router.getEffectiveHealth(p);
      return {
        ...p,
        health: eff.health,
        retryAfterSec: eff.retryAfterSec,
      };
    }),
  };
}

function serveStaticAsset(
  res: http.ServerResponse,
  distDir: string,
  pathname: string
): boolean {
  if (!fs.existsSync(distDir)) return false;
  const rel = pathname === '/' ? '/index.html' : pathname;
  const target = path.resolve(distDir, `.${rel}`);
  if (!target.startsWith(path.resolve(distDir))) return false;

  const finalPath =
    fs.existsSync(target) && fs.statSync(target).isFile()
      ? target
      : path.join(distDir, 'index.html');
  if (!fs.existsSync(finalPath)) return false;

  const ext = path.extname(finalPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(finalPath).pipe(res);
  return true;
}

export async function createPicaServer(
  options: PicaServerOptions = {}
): Promise<PicaServerHandle> {
  const store = new PicaLocalStore(options.picaHome);
  const gatewayRouter = new GatewayRouter();
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? store.getConfig().gatewayPort ?? 3425;

  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const distDir =
    options.distDir ??
    (fs.existsSync(path.join(__dirname, 'index.html'))
      ? __dirname
      : path.resolve(__dirname, '../dist'));

  let livePort = port;

  const deps: RouteDeps = {
    store,
    gatewayRouter,
    userHome: options.userHome,
    getLivePort: () => livePort,
    hydrate: (tenantIdOverride?: string) =>
      hydrateWithRuntimeHealth(store, gatewayRouter, options.userHome, tenantIdOverride),
  };

  const app = new MicroRouter();
  registerGatewayRoutes(app, deps);
  registerSecurityRoutes(app, deps);
  registerWorkspaceRoutes(app, deps);
  registerAgentRoutes(app, deps);

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${livePort}`);
    const pathname = reqUrl.pathname;
    const controlPlane = pathname === '/api' || pathname.startsWith('/api/');

    if (req.method === 'OPTIONS') {
      if (controlPlane) {
        const denied = denyControlPlaneRequest(req);
        if (denied) {
          sendJson(
            res,
            denied.status,
            { error: denied.message, type: denied.errorType },
            undefined,
            req,
            'control'
          );
          return;
        }
      }
      const headers: Record<string, string> = {};
      applyCorsHeaders(req, headers, controlPlane ? 'control' : 'proxy');
      res.writeHead(204, headers);
      res.end();
      return;
    }

    if (controlPlane) {
      const denied = denyControlPlaneRequest(req);
      if (denied) {
        sendJson(
          res,
          denied.status,
          { error: denied.message, type: denied.errorType },
          undefined,
          req,
          'control'
        );
        return;
      }
    }

    const handled = await app.dispatch(req, res, reqUrl, store);
    if (handled) return;

    if (req.method === 'GET' && !controlPlane && !pathname.startsWith('/v1')) {
      if (serveStaticAsset(res, distDir, pathname)) return;
    }

    sendJson(
      res,
      404,
      { error: `Route not found: ${req.method} ${pathname}` },
      undefined,
      req,
      controlPlane ? 'control' : 'proxy'
    );
  });

  await new Promise<void>((resolve) => {
    server.listen(port, host, () => resolve());
  });

  const addr = server.address();
  livePort = typeof addr === 'object' && addr ? addr.port : port;
  const baseUrl = `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${livePort}`;

  return {
    server,
    store,
    router: gatewayRouter,
    port: livePort,
    host,
    baseUrl,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
