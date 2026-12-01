import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AppDeps, AppEnv } from '../deps.ts';
import { malformed, readJson } from '../http/commands.ts';
import { refuse, reply } from '../http/outcomes.ts';
import { idParam } from '../views/parts/params.ts';
import { commsChannelsScreen } from '../views/screens/comms-channels.tsx';
import { commsSettingsScreen } from '../views/screens/comms-settings.tsx';
import { intakeScreen } from '../views/screens/intake.tsx';
import { meetingLinksScreen } from '../views/screens/meeting-links.tsx';
import { meetingNewScreen } from '../views/screens/meeting-new.tsx';
import { meetingsScreen } from '../views/screens/meetings.tsx';
import { suggestedTasksScreen } from '../views/screens/suggested-tasks.tsx';
import { notFound } from '../views/screens/not-found.tsx';
import { commsRuns } from './command-runs.ts';
import { bucketReader } from './recordings/store.ts';
import { servedRecording } from './recordings/serve.ts';

const rangeSchema = z
  .string()
  .regex(/^bytes=\d{1,15}-\d{0,15}$/)
  .transform((value) => {
    const [from = '', to = ''] = value.slice('bytes='.length).split('-');
    return { start: Number(from), end: to === '' ? null : Number(to) };
  })
  .refine((range) => range.end === null || range.end >= range.start);

type Range = z.infer<typeof rangeSchema>;

function commandHandler(deps: AppDeps) {
  return async (c: Context<AppEnv>): Promise<Response> => {
    const run = commsRuns.get(c.req.param('name') ?? '');
    if (run === undefined) return refuse(c, 'not_wired');
    const database = c.get('database');
    if (database === null) return refuse(c, 'database_not_configured');
    const actor = c.get('principal');
    if (actor === null) return refuse(c, 'unauthenticated');
    const body = await readJson(c);
    const outcome = await run({ c, database, actor, deps }, body);
    return outcome === null ? malformed(c, body) : reply(c, outcome);
  };
}

export function commsRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.post('/commands/:name', commandHandler(deps));
  return routes;
}

function rangeOf(raw: string | undefined): Range | null {
  const parsed = rangeSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function fileHeaders(contentType: string, length: number): Record<string, string> {
  return {
    'content-type': contentType,
    'content-length': String(length),
    'accept-ranges': 'bytes',
    'content-disposition': 'inline',
    'cache-control': 'private, no-store',
  };
}

function unsatisfiable(size: number): Response {
  return new Response(null, {
    status: 416,
    headers: { 'content-range': `bytes */${String(size)}` },
  });
}

async function rangeResponse(store: ReturnType<typeof bucketReader>, key: string, range: Range) {
  const length = range.end === null ? undefined : range.end - range.start + 1;
  const opened = await store
    .open(key, { offset: range.start, ...(length === undefined ? {} : { length }) })
    .catch(() => null);
  if (opened === null || range.start >= opened.size) {
    await opened?.body.cancel();
    const whole = await store.open(key, null);
    await whole?.body.cancel();
    return whole === null ? null : unsatisfiable(whole.size);
  }
  const last = Math.min(range.end ?? opened.size - 1, opened.size - 1);
  const headers = {
    ...fileHeaders(opened.contentType, last - range.start + 1),
    'content-range': `bytes ${String(range.start)}-${String(last)}/${String(opened.size)}`,
  };
  return new Response(opened.body, { status: 206, headers });
}

async function recordingFile(c: Context<AppEnv>): Promise<Response> {
  const meetingPageId = idParam(c.req.param('meetingId'));
  const recordingId = idParam(c.req.param('recordingId'));
  const database = c.get('database');
  const actor = c.get('principal');
  if (meetingPageId === null || recordingId === null || database === null || actor === null) {
    return notFound(c);
  }
  const bucket = c.env.FILES;
  if (bucket === undefined) return refuse(c, 'not_wired');
  const place = { meetingPageId, recordingId };
  const served = await servedRecording(database.db, actor, place, c.get('now'));
  if (served === null) return notFound(c);
  const store = bucketReader(bucket);
  const range = rangeOf(c.req.header('range'));
  const ranged = range === null ? null : await rangeResponse(store, served.r2Key, range);
  if (ranged !== null) return ranged;
  const opened = await store.open(served.r2Key, null);
  if (opened === null) return notFound(c);
  const headers = fileHeaders(opened.contentType, opened.size);
  return new Response(opened.body, { status: 200, headers });
}

export function commsScreenRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.get('/', meetingsScreen);
  routes.get('/new', meetingNewScreen);
  routes.get('/links', meetingLinksScreen);
  routes.get('/suggested', suggestedTasksScreen);
  routes.get('/intake', intakeScreen);
  routes.get('/channels', commsChannelsScreen);
  routes.get('/settings', commsSettingsScreen);
  routes.get('/:meetingId/recordings/:recordingId', recordingFile);
  return routes;
}
