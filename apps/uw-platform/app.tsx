import { assistantRoutes } from './commands/assistant-routes.ts';
import { Hono } from 'hono';
import { errorFields } from '@uw/core/log';
import { aclRoutes, directoryScreenRoutes } from './acl/routes.ts';
import { agentRoutes } from './agents/routes.ts';
import { assetRoutes } from './assets/routes.ts';
import { meRoutes } from './auth/me.ts';
import { withPrincipal } from './auth/principal-middleware.ts';
import { platformPersonDeps, type PersonDeps } from './commands/person-deps.ts';
import { chartRoutes, chartScreenRoutes, teamChartScreenRoutes } from './charts/routes.ts';
import { harnessRoutes } from './commands/routes.ts';
import { credentialRoutes, credentialScreenRoutes } from './credentials/routes.ts';
import { mountCrosswalk } from './crosswalk/routes.ts';
import { securityHeaders } from './http/security-headers.ts';
import { shareReadsOnPages, withDatabase } from './database.ts';
import { platformDeps, type AppDeps, type AppEnv } from './deps.ts';
import { withFrameHealth } from './health/frame-health.ts';
import { healthScreenRoutes, probeRoutes } from './health/routes.tsx';
import { mcpRoutes } from './mcp/routes.ts';
import { measureRoutes, measureScreenRoutes } from './measures/routes.ts';
import { pushRoutes } from './notify/routes.ts';
import { teamRoutes } from './people/routes.ts';
import { observe, serverTiming } from './observe.ts';
import { mountCollections } from './collections/routes.ts';
import { commsRoutes, commsScreenRoutes } from './comms/routes.ts';
import { mountKnowledgeBase } from './pages/routes.ts';
import { mountExports } from './pdf/routes.ts';
import { storyRoutes, storyScreenRoutes } from './stories/routes.ts';
import { syncRoutes, syncScreenRoutes } from './sync/routes.ts';
import { requestLogger } from './request-logger.ts';
import { viewRoutes } from './views/routes.tsx';
import { notFound } from './views/screens/not-found.tsx';

function mountContent(app: Hono<AppEnv>, deps: AppDeps): void {
  mountKnowledgeBase(app);
  mountCollections(app);
  mountCrosswalk(app);
  mountExports(app);
  app.route('/api/measures', measureRoutes());
  app.route('/measures', measureScreenRoutes());
  app.route('/api/charts', chartRoutes());
  app.route('/charts', chartScreenRoutes());
  app.route('/api/team', teamRoutes());
  app.route('/team-charts', teamChartScreenRoutes());
  app.route('/api/stories', storyRoutes());
  app.route('/stories', storyScreenRoutes());
  app.route('/api/comms', commsRoutes(deps));
  app.route('/meetings', commsScreenRoutes());
}

function mountPersonCommands(app: Hono<AppEnv>, deps: AppDeps): void {
  app.route('/api/acl', aclRoutes());
  app.route('/api/assistant', assistantRoutes(deps.fetch));
  app.route('/api/sync', syncRoutes());
  app.route('/', syncScreenRoutes());
}

export function createApp(
  deps: AppDeps = platformDeps,
  person: PersonDeps = platformPersonDeps,
): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use(securityHeaders());
  app.use(observe(deps));
  app.use(withDatabase(deps));
  app.use(serverTiming());
  app.use(shareReadsOnPages());

  app.onError((error, c) => {
    c.set('outcome', 'internal_error');
    requestLogger(c).error('request failed', {
      outcome: 'internal_error',
      ...errorFields(error),
    });
    return c.json({ status: 'error', reason: 'internal_error' }, 500);
  });

  app.route('/health/probe', probeRoutes(deps));
  app.route('/', assetRoutes());

  app.use(withPrincipal(deps));
  app.use(withFrameHealth(deps));
  app.route('/api/me', meRoutes());
  mountPersonCommands(app, deps);
  app.route('/api/agents', agentRoutes(deps));
  app.route('/api/credentials', credentialRoutes(deps));
  mountContent(app, deps);
  app.route('/api/push', pushRoutes());
  app.route('/api/harness', harnessRoutes(deps, person));
  app.route('/mcp', mcpRoutes(deps));
  app.route('/health', healthScreenRoutes(deps));
  app.route('/', directoryScreenRoutes());
  app.route('/credentials', credentialScreenRoutes());

  app.route('/', viewRoutes());
  app.notFound((c) =>
    c.req.method === 'GET' && !c.req.path.startsWith('/api/')
      ? notFound(c)
      : c.text('404 Not Found', 404),
  );

  return app;
}
