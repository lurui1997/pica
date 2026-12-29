import type { PicaState, WireProtocol } from '../../src/types/pica';
import type { MicroRouter } from '../httpRouter';
import { handleGatewayProxy } from '../proxy';
import { listTraces } from '../trace';
import type { GatewayRouter } from '../router';
import type { PicaLocalStore } from '../storage';

export interface RouteDeps {
  store: PicaLocalStore;
  gatewayRouter: GatewayRouter;
  userHome?: string;
  getLivePort: () => number;
  hydrate: (tenantIdOverride?: string) => PicaState;
}

export function registerGatewayRoutes(app: MicroRouter, deps: RouteDeps): void {
  const gatewayAuth = {
    requiredPermission: 'gateway:invoke' as const,
    requiredScope: 'gateway:invoke' as const,
    gatewayErrorFormat: true,
  };

  app.get(
    '/api/traces',
    (ctx) => {
      ctx.send(200, { traces: listTraces() });
    },
    { requiredPermission: 'workspace:read' }
  );

  app.get(
    '/v1/models',
    (ctx) => {
      const state = deps.hydrate(ctx.sec?.tenantId);
      const data = [
        ...state.groups.map((g) => ({
          id: `group/${g.id}`,
          object: 'model',
          owned_by: 'pica-group',
        })),
        ...state.providers
          .filter((p) => p.enabled)
          .flatMap((p) =>
            p.models.map((m) => ({
              id: `${p.id}/${m.id}`,
              object: 'model',
              owned_by: p.id,
            }))
          ),
      ];
      ctx.send(200, { object: 'list', data });
    },
    gatewayAuth
  );

  const registerProxyEndpoint = (
    pattern: string | RegExp,
    proto: WireProtocol,
    extractUrlModel?: (params: Record<string, string>) => string | undefined
  ) => {
    app.post(
      pattern,
      async (ctx) => {
        const body = await ctx.jsonBody();
        if (ctx.url.searchParams.get('alt') === 'sse') {
          body.stream = true;
        }
        await handleGatewayProxy(
          ctx.req,
          ctx.res,
          proto,
          body,
          deps.store,
          deps.gatewayRouter,
          extractUrlModel?.(ctx.params),
          ctx.sec
        );
      },
      gatewayAuth
    );
  };

  registerProxyEndpoint('/v1/chat/completions', 'openai-chat');
  registerProxyEndpoint('/v1/messages', 'anthropic-messages');
  registerProxyEndpoint('/v1/responses', 'openai-responses');
  registerProxyEndpoint(
    /^\/v1beta\/models\/([^:]+):/,
    'google-gemini',
    (params) => params['1'] || undefined
  );
}
