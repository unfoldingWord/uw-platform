import { afterEach, describe, expect, it } from 'vitest';
import { leaf, removePlanted, violations } from './planted-cruise.ts';

afterEach(removePlanted);

const npmStub = (name: string): Record<string, string> => ({
  [`node_modules/${name}/index.js`]: 'export default 1;',
  [`node_modules/${name}/package.json`]: JSON.stringify({ name, main: 'index.js' }),
});

const hono = {
  'node_modules/hono/index.js': leaf,
  'node_modules/hono/jsx/index.js': leaf,
  'node_modules/hono/html/index.js': leaf,
  'node_modules/hono/package.json': JSON.stringify({
    name: 'hono',
    exports: { '.': './index.js', './jsx': './jsx/index.js', './html': './html/index.js' },
  }),
};

const allowedPackages = [
  'unified',
  'remark-parse',
  'rehype-stringify',
  'hast-util-to-html',
  'unist-util-visit',
  '@tanstack/table-core',
];

const refusedPackages = [
  'drizzle-orm',
  'echarts',
  'zrender',
  'yaml',
  'idb',
  'jsdom',
  'vitest',
  'axe-core',
];

const packages = {
  ...hono,
  ...Object.assign({}, ...[...allowedPackages, ...refusedPackages].map(npmStub)),
  'packages/contracts/index.ts': leaf,
  'packages/core/dates.ts': leaf,
  'packages/core/acl.ts': leaf,
  'packages/ui/components/note.tsx': leaf,
  'packages/db/b.ts': leaf,
  'packages/harness/b.ts': leaf,
  'packages/sync-client/store.ts': leaf,
  'packages/offline-ui/label.ts': leaf,
  'packages/views/kernel/known.ts': leaf,
  'packages/views/testing/skeleton.ts': leaf,
  'apps/uw-platform/b.ts': leaf,
  'sim/b.ts': leaf,
};

async function rules(files: Record<string, string>): Promise<string[]> {
  return (await violations({ ...packages, ...files })).map((violation) => violation.rule);
}

const imports = (names: readonly string[]): string =>
  names.map((name) => `import '${name}';`).join(' ');

describe('the views import contracts, core, ui and their rendering libraries only', () => {
  it('lets a view import the contracts, core, the ui, its own files and its libraries', async () => {
    expect(
      await rules({
        'packages/views/page/draw.tsx': [
          "import '../../contracts/index.ts';",
          "import '../../core/acl.ts';",
          "import '../../ui/components/note.tsx';",
          "import '../kernel/known.ts';",
          "import 'zod'; import 'hono/jsx'; import 'hono/html';",
          imports(allowedPackages),
        ].join(' '),
        ...npmStub('zod'),
      }),
    ).toEqual([]);
  });

  it.each([
    ['the platform', "import '../../../apps/uw-platform/b.ts';"],
    ['the sim', "import '../../../sim/b.ts';"],
    ['the database', "import '../../db/b.ts';"],
    ['the kernel', "import '../../harness/b.ts';"],
    ['the sync client', "import '../../sync-client/store.ts';"],
    ['the offline ui', "import '../../offline-ui/label.ts';"],
    ['hono itself', "import 'hono';"],
    ['node', "import 'node:fs';"],
    ...refusedPackages.map((name) => [name, `import '${name}';`]),
  ])('refuses an import of %s', async (_name, source) => {
    expect(await rules({ 'packages/views/page/draw.tsx': source })).toContain(
      'views-imports-contracts-core-ui-only',
    );
  });
});

describe('the views test helpers stay in tests', () => {
  it('lets a test and a test helper import Vitest, jsdom, axe-core, node files and the helpers', async () => {
    expect(
      await rules({
        'packages/views/testing/skeleton.ts': "import 'jsdom';",
        'packages/views/testing/checks.ts': "import 'axe-core';",
        'packages/views/page/draw.test.tsx':
          "import 'vitest'; import 'axe-core'; import '../testing/skeleton.ts';",
        'packages/views/kernel/slot.test.ts': "import 'node:fs'; import 'node:url';",
        'apps/uw-platform/views/parity/a.test.ts':
          "import '../../../../packages/views/testing/skeleton.ts';",
        'apps/uw-desktop/e2e/skeleton.ts': "import '../../../packages/views/testing/skeleton.ts';",
      }),
    ).toEqual([]);
  });

  it('refuses a views test that imports the database', async () => {
    expect(await rules({ 'packages/views/a.test.ts': "import '../db/b.ts';" })).toContain(
      'views-tests-import-the-views-vitest-jsdom-axe-and-node-files-only',
    );
  });

  it.each([
    ['a view', 'packages/views/page/draw.tsx', "import '../testing/skeleton.ts';"],
    ['a copy screen', 'packages/offline-ui/a.tsx', "import '../views/testing/skeleton.ts';"],
    [
      'an island',
      'apps/uw-platform/islands/worker/a.ts',
      "import '../../../../packages/views/testing/skeleton.ts';",
    ],
    [
      'the desktop app',
      'apps/uw-desktop/src/a.ts',
      "import '../../../packages/views/testing/a.ts';",
    ],
  ])('refuses %s that imports the test helpers', async (_name, path, source) => {
    expect(await rules({ 'packages/views/testing/a.ts': leaf, [path]: source })).toContain(
      'views-testing-only-in-tests',
    );
  });
});

describe('the copy hosts may draw through the views', () => {
  it.each([
    ['the offline ui', 'packages/offline-ui/a.tsx', "import '../views/kernel/known.ts';"],
    [
      'the desktop app',
      'apps/uw-desktop/src/a.ts',
      "import '../../../packages/views/kernel/known.ts';",
    ],
  ])('lets %s import the views', async (_name, path, source) => {
    expect(await rules({ [path]: source })).toEqual([]);
  });
});

describe('no lower layer imports the views', () => {
  it.each([
    ['contracts-imports-nothing', 'packages/contracts/a.ts', "import '../views/kernel/known.ts';"],
    ['core-imports-contracts-only', 'packages/core/a.ts', "import '../views/kernel/known.ts';"],
    ['db-imports-contracts-and-core', 'packages/db/a.ts', "import '../views/kernel/known.ts';"],
    [
      'harness-imports-contracts-and-core-only',
      'packages/harness/a.ts',
      "import '../views/kernel/known.ts';",
    ],
    [
      'sync-client-imports-contracts-only',
      'packages/sync-client/a.ts',
      "import '../views/kernel/known.ts';",
    ],
    [
      'sim-imports-harness-contracts-db-and-node-only',
      'sim/a.ts',
      "import '../packages/views/kernel/known.ts';",
    ],
  ])('%s refuses an import of the views', async (rule, path, source) => {
    expect(await rules({ [path]: source })).toContain(rule);
  });
});
