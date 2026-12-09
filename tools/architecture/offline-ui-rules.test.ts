import { afterEach, describe, expect, it } from 'vitest';
import { leaf, removePlanted, violations } from './planted-cruise.ts';

afterEach(removePlanted);

const npmStub = (name: string): Record<string, string> => ({
  [`node_modules/${name}/index.js`]: 'export default 1;',
  [`node_modules/${name}/package.json`]: JSON.stringify({ name, main: 'index.js' }),
});

const markdownPackages = [
  'rehype-sanitize',
  'rehype-stringify',
  'remark-gfm',
  'remark-parse',
  'remark-rehype',
  'unified',
];

const packages = {
  ...Object.assign({}, ...markdownPackages.map(npmStub)),
  ...npmStub('diff'),
  ...npmStub('hono'),
  ...npmStub('vitest'),
  ...npmStub('jsdom'),
  ...npmStub('axe-core'),
  ...npmStub('idb'),
  'packages/contracts/index.ts': leaf,
  'packages/sync-client/store.ts': leaf,
  'packages/ui/components/note.tsx': leaf,
  'packages/core/dates.ts': leaf,
  'packages/core/acl.ts': leaf,
  'packages/db/b.ts': leaf,
  'packages/harness/b.ts': leaf,
  'apps/uw-platform/b.ts': leaf,
  'apps/uw-desktop/b.ts': leaf,
};

async function rules(files: Record<string, string>): Promise<string[]> {
  return (await violations({ ...packages, ...files })).map((violation) => violation.rule);
}

const markdownImports = markdownPackages.map((name) => `import '${name}';`).join(' ');

describe('the offline ui draws screens over the replica and imports no server code', () => {
  it('lets it import the contracts, the sync client, the ui, core dates, its own files and its libraries', async () => {
    expect(
      await rules({
        'packages/offline-ui/label.ts': leaf,
        'packages/offline-ui/screens/a.tsx': [
          "import '../../contracts/index.ts';",
          "import '../../sync-client/store.ts';",
          "import '../../ui/components/note.tsx';",
          "import '../../core/dates.ts';",
          "import '../label.ts';",
          "import 'zod'; import 'diff'; import 'hono';",
          markdownImports,
        ].join(' '),
      }),
    ).toEqual([]);
  });

  it('lets its tests and test helpers import Vitest, jsdom and axe-core', async () => {
    expect(
      await rules({
        'packages/offline-ui/testing/checks.ts': "import 'jsdom'; import 'axe-core';",
        'packages/offline-ui/a.test.ts': "import 'vitest'; import './testing/checks.ts';",
      }),
    ).toEqual([]);
  });

  it('lets an island import it', async () => {
    expect(
      await rules({
        'packages/offline-ui/label.ts': leaf,
        'apps/uw-platform/islands/worker/a.ts':
          "import '../../../../packages/offline-ui/label.ts';",
      }),
    ).toEqual([]);
  });
});

describe('the offline ui refuses server and app code', () => {
  it.each([
    ['the database', "import '../db/b.ts';"],
    ['the kernel', "import '../harness/b.ts';"],
    ['core beyond dates', "import '../core/acl.ts';"],
    ['the platform', "import '../../apps/uw-platform/b.ts';"],
    ['the desktop app', "import '../../apps/uw-desktop/b.ts';"],
    ['idb', "import 'idb';"],
    ['jsdom outside a test', "import 'jsdom';"],
    ['vitest outside a test', "import 'vitest';"],
  ])('refuses an import of %s', async (_name, source) => {
    expect(await rules({ 'packages/offline-ui/a.ts': source })).toContain(
      'offline-ui-imports-contracts-sync-client-and-ui-only',
    );
  });

  it('refuses a test that imports the database', async () => {
    expect(await rules({ 'packages/offline-ui/a.test.ts': "import '../db/b.ts';" })).toContain(
      'offline-ui-tests-import-the-offline-ui-vitest-jsdom-and-axe-only',
    );
  });
});

describe('the offline ui test helpers stay out of shipped code', () => {
  it.each([
    ['a screen', 'packages/offline-ui/screens/a.tsx', "import '../testing/checks.ts';"],
    [
      'an island',
      'apps/uw-platform/islands/worker/a.ts',
      "import '../../../../packages/offline-ui/testing/checks.ts';",
    ],
    [
      'the desktop app',
      'apps/uw-desktop/src/a.ts',
      "import '../../../packages/offline-ui/testing/checks.ts';",
    ],
  ])('refuses %s that imports the test helpers', async (_name, path, source) => {
    expect(
      await rules({ 'packages/offline-ui/testing/checks.ts': "import 'jsdom';", [path]: source }),
    ).toContain('offline-ui-testing-only-in-tests');
  });
});

describe('no lower layer imports the offline ui', () => {
  it.each([
    ['ui-imports-nothing', 'packages/ui/components/a.tsx', "import '../../offline-ui/label.ts';"],
    ['core-imports-contracts-only', 'packages/core/a.ts', "import '../offline-ui/label.ts';"],
    ['db-imports-contracts-and-core', 'packages/db/a.ts', "import '../offline-ui/label.ts';"],
    ['contracts-imports-nothing', 'packages/contracts/a.ts', "import '../offline-ui/label.ts';"],
    [
      'sim-imports-harness-contracts-and-db-only',
      'sim/a.ts',
      "import '../packages/offline-ui/label.ts';",
    ],
  ])('%s refuses an import of the offline ui', async (rule, path, source) => {
    expect(await rules({ 'packages/offline-ui/label.ts': leaf, [path]: source })).toContain(rule);
  });
});
