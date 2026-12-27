import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PicaState } from '../src/types/pica';
import { scanInstalledAgents } from './agentConfig';
import { CORS_HEADERS, MicroRouter, sendJson } from './httpRouter';
import { GatewayRouter } from './router';
import { registerAgentRoutes } from './routes/agentRoutes';
import { registerGatewayRoutes, type RouteDeps } from './routes/gatewayRoutes';
import { registerSecurityRoutes } from './routes/securityRoutes';
import { registerWorkspaceRoutes } from './routes/workspaceRoutes';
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

function serveStaticAsset(
  res: http.ServerResponse,
  distDir: string,
  pathname: string
): boolean {
  if (!fs.existsSync(distDir)) return false;
  let rel = pathname;
  if (rel.startsWith('/pica/')) rel = rel.slice('/pica'.length);
  if (rel === '/' || rel === '') rel = '/index.html';
  const safeRel = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  let candidate = path.join(distDir, safeRel);
  if (!fs.existsSync(candidate) || fs.statSync(candidate).isDirectory()) {
    candidate = path.join(distDir, 'index.html');
  }
  if (!fs.existsSync(candidate)) return false;

  const ext = path.extname(candidate).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(candidate).pipe(res);
  return true;
}

export async function createPicaServer(
  options: PicaServerOptions = {}
): Promise<PicaServerHandle> {
  const port = options.port ?? Number(process.env.PICA_PORT || 3425);
  const host =
    options.host ?? (process.env.PICA_LAN === '1' ? '0.0.0.0' : '127.0.0.1');
  const store = new PicaLocalStore(options.picaHome);
  const gatewayRouter = new GatewayRouter();
  const userHome = options.userHome;
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const distDir =
    options.distDir ??
    (fs.existsSync(path.join(__dirname, 'index.html'))
      ? __dirname
      : path.resolve(__dirname, '../dist'));

  let boundPort = port;

  const hydrate = (tenantIdOverride?: string): PicaState => {
    const base = store.getHydratedState(tenantIdOverride);
    const scannedAgents = scanInstalledAgents(base.agents, userHome);
    return {
      ...base,
      agents: scannedAgents,
      providers: base.providers.map((p) => {
        const eff = gatewayRouter.getEffectiveHealth(p);
        return {
          ...p,
          health: eff.health,
          retryAfterSec: eff.retryAfterSec,
        };
      }),
    };
  };

  const deps: RouteDeps = {
    store,
    gatewayRouter,
    userHome,
    getLivePort: () => boundPort,
    hydrate,
  };

  const app = new MicroRouter();
  registerGatewayRoutes(app, deps);
  registerSecurityRoutes(app, deps);
  registerWorkspaceRoutes(app, deps);
  registerAgentRoutes(app, deps);

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': CORS_HEADERS,
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
      });
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${boundPort}`);
    const handled = await app.dispatch(req, res, reqUrl, store);
    if (handled) return;

    if (req.method === 'GET' && serveStaticAsset(res, distDir, reqUrl.pathname)) {
      return;
    }

    sendJson(res, 404, { error: 'Not Found', endpoint: reqUrl.pathname });
  });

  await new Promise<void>((resolve) => {
    server.listen(port, host, () => resolve());
  });

  const addr = server.address();
  boundPort = typeof addr === 'object' && addr ? addr.port : port;
  const displayHost = host === '0.0.0.0' ? '127.0.0.1' : host;

  return {
    server,
    store,
    router: gatewayRouter,
    port: boundPort,
    host,
    baseUrl: `http://${displayHost}:${boundPort}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
