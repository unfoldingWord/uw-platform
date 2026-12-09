import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandRegistry } from '../../apps/uw-platform/commands/registry.ts';
import { commandNames } from '../../packages/contracts/index.ts';
import { repoFiles } from '../repo-files.ts';

const appRoot = 'apps/uw-platform/';
const handlerRoots = ['apps/uw-platform/commands/handlers/', 'apps/uw-platform/commands/person/'];
const dispatcher = 'apps/uw-platform/commands/dispatch.ts';
const commandRoutes = 'apps/uw-platform/commands/routes.ts';
const viewRoutes = 'apps/uw-platform/views/routes.tsx';
const routeFiles = [
  'apps/uw-platform/app.tsx',
  commandRoutes,
  'apps/uw-platform/mcp/routes.ts',
  'apps/uw-platform/acl/routes.ts',
  'apps/uw-platform/commands/assistant-routes.ts',
  'apps/uw-platform/agents/routes.ts',
  'apps/uw-platform/credentials/routes.ts',
  'apps/uw-platform/crosswalk/routes.ts',
  'apps/uw-platform/pages/routes.ts',
  'apps/uw-platform/collections/routes.ts',
  'apps/uw-platform/pdf/routes.ts',
  'apps/uw-platform/measures/routes.ts',
  'apps/uw-platform/stories/routes.ts',
  'apps/uw-platform/comms/routes.ts',
  'apps/uw-platform/charts/routes.ts',
  'apps/uw-platform/people/routes.ts',
  'apps/uw-platform/health/routes.tsx',
  'apps/uw-platform/auth/me.ts',
  'apps/uw-platform/notify/routes.ts',
  'apps/uw-platform/sync/routes.ts',
  'apps/uw-platform/assets/routes.ts',
  viewRoutes,
];

const sourceFile = /\.tsx?$/;
const testFile = /\.test\.tsx?$/;
const routeCall = /\b(?:app|routes)\s*\.\s*(?:get|post|put|patch|delete|all|on)\(\s*['"`]/;
const routeCalls = /\b(?:app|routes)\s*\.\s*(?:get|post|put|patch|delete|all|on)\(\s*['"`]/g;
const honoBinding = /\bnew\s+Hono\b/;
const builderCall = /\b(?:commandHandler|notWiredCommand)\s*\(/;
const literalAction = /\baction\s*:\s*['"](?:read|write|admin)['"]/;
const notWiredLiteral =
  /\bnotWiredCommand\s*\(\s*['"]\w+['"]\s*,\s*['"](?:read|write|admin)['"]\s*\)/;
const declaresName = /\bname\s*:\s*['"]\w+['"]/;
const canCall = /\bcan\s*\(/;
const runCall = /\.run\s*\(/;
const routeRegistration = /\broutes\s*\.\s*(?:get|post|put|patch|delete|all|on)\(/;
const arrowCall = /^\(\w+\)\s*=>\s*(\w+)\(/;
const namedArgument = /^(\w+)\s*\)/;
const topLevelFunction = /\n(?=export function |export async function |async function |function )/;
const functionName = /\bfunction (\w+)\(/;
const localImport = /\bimport\s*\{([^}]*)\}\s*from\s+'(\.\.?\/[\w./-]+\.tsx?)'/g;
const guardedEntry =
  /\bexecuteCommand\s*\(|\bkernel\s*\.\s*reads\s*\.\s*\w+\s*\(|\bkernel\s*\.\s*events\s*\.\s*read\s*\(|\bkernel\s*\.\s*gates\s*\.\s*view\s*\(|\bkernel\s*\.\s*views\s*\.\s*\w+\s*\(/;

type Read = (file: string) => string;
const readReal: Read = (file) => readFileSync(file, 'utf8');

const plantedRoutes = [
  'async function handleCommand(c) {',
  '  return executeCommand(request, scope);',
  '}',
  'async function handleSneak(c) {',
  '  return c.json(await kernel.items.claim(caller, input));',
  '}',
  'async function handleEvents(c) {',
  '  return c.json(await kernel.events.read(caller, query));',
  '}',
  'export function harnessRoutes() {',
  "  routes.post('/:harness/commands/:name', (c) => handleCommand(c));",
  "  routes.get('/:harness/sneak', handleSneak);",
  "  routes.get('/:harness/events', handleEvents);",
  "  routes.get('/:harness/inline', async (c) => c.json({}));",
  '}',
].join('\n');

function appSources(files: readonly string[]): string[] {
  return files.filter(
    (file) =>
      file.startsWith(appRoot) &&
      sourceFile.test(file) &&
      !testFile.test(file) &&
      !file.includes('/testing/') &&
      !file.includes('node_modules/') &&
      !file.includes('/dist/'),
  );
}

function routesOutsideReviewedFiles(files: readonly string[], read: Read): string[] {
  return appSources(files)
    .filter((file) => !routeFiles.includes(file))
    .filter((file) => routeCall.test(read(file)) || honoBinding.test(read(file)))
    .sort();
}

function handlerFiles(files: readonly string[]): string[] {
  return files.filter(
    (file) =>
      handlerRoots.some((root) => file.startsWith(root)) &&
      sourceFile.test(file) &&
      !testFile.test(file),
  );
}

function builtWithLiteralAction(text: string): boolean {
  if (!builderCall.test(text)) return false;
  return literalAction.test(text) || notWiredLiteral.test(text);
}

function unbuiltHandlers(files: readonly string[], read: Read): string[] {
  return handlerFiles(files)
    .filter((file) => declaresName.test(read(file)) && !builtWithLiteralAction(read(file)))
    .sort();
}

function canPrecedesRun(text: string): boolean {
  const can = text.search(canCall);
  const run = text.search(runCall);
  return can >= 0 && run >= 0 && can < run;
}

function functionsIn(text: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  for (const chunk of text.split(topLevelFunction)) {
    const name = functionName.exec(chunk)?.[1];
    if (name !== undefined) found.set(name, chunk);
  }
  return found;
}

function handlerOf(line: string): string | null {
  const rest = line.slice(line.indexOf(',') + 1).trim();
  return arrowCall.exec(rest)?.[1] ?? namedArgument.exec(rest)?.[1] ?? null;
}

function handlerNames(text: string): string[] {
  const lines = text.split('\n').filter((line) => routeRegistration.test(line));
  return lines.map(handlerOf).filter((name): name is string => name !== null);
}

function unguardedRoutes(
  text: string,
  functions: ReadonlyMap<string, string> = functionsIn(text),
): string[] {
  const names = handlerNames(text);
  const registered = [...text.matchAll(routeCalls)].length;
  const unguarded = names.filter((name) => !guardedEntry.test(functions.get(name) ?? ''));
  const unresolved = registered - names.length;
  return [...unguarded, ...Array.from({ length: unresolved }, () => '<inline handler>')];
}

function importedNames(list: string): string[] {
  return list
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '' && !name.startsWith('type '));
}

function handlerSources(
  routesText: string,
  read: Read,
  routeFile: string = commandRoutes,
): ReadonlyMap<string, string> {
  const functions = new Map(functionsIn(routesText));
  const directory = posix.dirname(routeFile);
  for (const [, list = '', module = ''] of routesText.matchAll(localImport)) {
    const inModule = functionsIn(read(posix.join(directory, module)));
    for (const name of importedNames(list)) functions.set(name, inModule.get(name) ?? '');
  }
  return functions;
}

function plantedRead(texts: Readonly<Record<string, string>>): Read {
  return (file) => texts[file] ?? '';
}

describe('WB-1 the command routes are checked', () => {
  it('WB-1 the registry serves exactly the contract command names', () => {
    expect([...commandRegistry.keys()].sort()).toEqual([...commandNames].sort());
  });

  it('WB-1 every command handler is built by commandHandler or notWiredCommand with a literal action', () => {
    const files = repoFiles();
    expect(handlerFiles(files).length).toBeGreaterThan(0);
    expect(unbuiltHandlers(files, readReal)).toEqual([]);
  });

  it('WB-1 the dispatcher calls can() before it runs a handler', () => {
    expect(canPrecedesRun(readReal(dispatcher))).toBe(true);
  });

  it('WB-1 no route is registered outside the reviewed route files', () => {
    expect(routesOutsideReviewedFiles(repoFiles(), readReal)).toEqual([]);
  });

  it('WB-1 every route in the command routes reaches the dispatcher or a kernel read', () => {
    const text = readReal(commandRoutes);
    expect(handlerNames(text).length).toBeGreaterThan(3);
    expect(unguardedRoutes(text, handlerSources(text, readReal))).toEqual([]);
  });

  it('every route in the view routes reaches a guarded view read', () => {
    const text = readReal(viewRoutes);
    expect(handlerNames(text).length).toBeGreaterThan(0);
    expect(unguardedRoutes(text, handlerSources(text, readReal, viewRoutes))).toEqual([]);
  });

  it('WB-1 flags a planted handler without a builder, a planted action that is not a literal, and a planted route file', () => {
    const bare = 'apps/uw-platform/commands/handlers/bare.ts';
    const computed = 'apps/uw-platform/commands/person/computed.ts';
    const built = 'apps/uw-platform/commands/handlers/built.ts';
    const route = 'apps/uw-platform/commands/sneak.ts';
    const binding = 'apps/uw-platform/commands/sneak-binding.ts';
    const read = plantedRead({
      [bare]: "export const h = { name: 'claim', action: 'write', run };",
      [computed]: "export const h = commandHandler({ name: 'pause', action: level, run });",
      [built]: "export const h = commandHandler({ name: 'claim', action: 'write', run });",
      [route]: "routes.post('/x', (c) => c.json({}));",
      [binding]: 'const r = new Hono();',
    });
    expect(unbuiltHandlers([bare, computed, built], read)).toEqual([bare, computed].sort());
    expect(routesOutsideReviewedFiles([route, binding, built], read)).toEqual(
      [route, binding].sort(),
    );
  });
});

describe('the command route checks catch planted mistakes', () => {
  it('flags a planted dispatcher that runs before can()', () => {
    expect(canPrecedesRun('await handler.run(context, body); can(principal);')).toBe(false);
    expect(canPrecedesRun('await handler.run(context, body);')).toBe(false);
  });

  it('flags planted routes that skip the dispatcher and the kernel reads', () => {
    expect(unguardedRoutes(plantedRoutes)).toEqual(['handleSneak', '<inline handler>']);
    const route = "routes.get('/:harness/x', readSneak);";
    const sneak = 'async function readSneak(c) {\n  return c.json({});\n}';
    const guarded =
      'async function readSneak(c) {\n  return kernel.reads.inStage(caller, input);\n}';
    expect(unguardedRoutes(route, functionsIn(sneak))).toEqual(['readSneak']);
    expect(unguardedRoutes(route, functionsIn(guarded))).toEqual([]);
  });

  it('reads each handler from the module the command routes import it from', () => {
    const routes = [
      "import { gateView } from './person/gate-view.ts';",
      "import { harnessEvents } from './reads.ts';",
      "routes.get('/:harness/events', harnessEvents);",
      "routes.get('/:harness/gates/:item', gateView);",
    ].join('\n');
    const guardedView =
      'export async function gateView(c) {\n  return c.json(await kernel.gates.view(caller, input));\n}';
    const bareView = 'export async function gateView(c) {\n  return c.json(await viewOf(c));\n}';
    const events =
      'export async function harnessEvents(c) {\n  return kernel.events.read(caller, query);\n}';
    const files = (view: string) =>
      plantedRead({
        'apps/uw-platform/commands/person/gate-view.ts': view,
        'apps/uw-platform/commands/reads.ts': events,
      });
    expect(unguardedRoutes(routes, handlerSources(routes, files(guardedView)))).toEqual([]);
    expect(unguardedRoutes(routes, handlerSources(routes, files(bareView)))).toEqual(['gateView']);
    expect(unguardedRoutes(routes)).toEqual(['harnessEvents', 'gateView']);
  });

  it('reads a handler only from its own module, never from a same-named function elsewhere', () => {
    const routes = [
      "import { gateView } from './person/gate-view.ts';",
      "routes.get('/:harness/gates/:item', gateView);",
    ].join('\n');
    const read = plantedRead({
      'apps/uw-platform/commands/person/gate-view.ts':
        'export async function gateView(c) {\n  return c.json(await viewOf(c));\n}',
      'apps/uw-platform/commands/reads.ts':
        'export async function gateView(c) {\n  return kernel.gates.view(caller, input);\n}',
    });
    expect(unguardedRoutes(routes, handlerSources(routes, read))).toEqual(['gateView']);
  });
});

describe('the command route check follows imports outside the commands directory', () => {
  it('reads a handler from a module outside the commands directory by its relative path', () => {
    const routes = [
      "import { connectLive } from '../live/connect.ts';",
      "routes.get('/:harness/live', connectLive);",
    ].join('\n');
    const guarded =
      'export async function connectLive(c) {\n  return kernel.reads.harness(caller, input);\n}';
    const bare = 'export async function connectLive(c) {\n  return stub.fetch(url);\n}';
    const files = (live: string) => plantedRead({ 'apps/uw-platform/live/connect.ts': live });
    expect(unguardedRoutes(routes, handlerSources(routes, files(guarded)))).toEqual([]);
    expect(unguardedRoutes(routes, handlerSources(routes, files(bare)))).toEqual(['connectLive']);
  });
});

describe('the view route check', () => {
  it('reads a screen handler from the screens folder and flags one that skips the view reads', () => {
    const routes = [
      "import { homeScreen } from './screens/home.tsx';",
      "import { sneakScreen } from './screens/x.tsx';",
      "routes.get('/', homeScreen);",
      "routes.get('/x', sneakScreen);",
    ].join('\n');
    const read = plantedRead({
      'apps/uw-platform/views/screens/home.tsx':
        'export async function homeScreen(c) {\n  return c.html(await screen.kernel.views.waitingOn(caller));\n}',
      'apps/uw-platform/views/screens/x.tsx':
        'export async function sneakScreen(c) {\n  return c.html(await store.items());\n}',
    });
    expect(unguardedRoutes(routes, handlerSources(routes, read, viewRoutes))).toEqual([
      'sneakScreen',
    ]);
  });
});
