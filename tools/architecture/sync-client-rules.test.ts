import { afterEach, describe, expect, it } from 'vitest';
import { leaf, removePlanted, violations } from './planted-cruise.ts';

afterEach(removePlanted);

const npmStub = (name: string): Record<string, string> => ({
  [`node_modules/${name}/index.js`]: 'export default 1;',
  [`node_modules/${name}/package.json`]: JSON.stringify({ name, main: 'index.js' }),
});

const packages = {
  ...npmStub('diff'),
  ...npmStub('idb'),
  ...npmStub('fake-indexeddb'),
  ...npmStub('vitest'),
  ...npmStub('hono'),
  'packages/contracts/index.ts': leaf,
  'packages/core/b.ts': leaf,
  'packages/db/b.ts': leaf,
  'packages/ui/b.ts': leaf,
  'packages/harness/b.ts': leaf,
  'apps/uw-platform/b.ts': leaf,
};

async function rules(files: Record<string, string>): Promise<string[]> {
  return (await violations({ ...packages, ...files })).map((violation) => violation.rule);
}

describe('the sync client is host-agnostic and imports the contracts only', () => {
  it('lets it import the contracts, zod, diff, idb and its own files', async () => {
    expect(
      await rules({
        'packages/sync-client/store.ts': leaf,
        'packages/sync-client/a.ts':
          "import '../contracts/index.ts'; import 'zod'; import 'diff'; import 'idb'; import './store.ts';",
      }),
    ).toEqual([]);
  });

  it('lets its tests and test helpers import Vitest and fake-indexeddb', async () => {
    expect(
      await rules({
        'packages/sync-client/testing/rows.ts': "import '../../contracts/index.ts';",
        'packages/sync-client/a.test.ts':
          "import 'vitest'; import 'fake-indexeddb'; import './testing/rows.ts';",
      }),
    ).toEqual([]);
  });

  it('lets an island import it', async () => {
    expect(
      await rules({
        'packages/sync-client/engine.ts': leaf,
        'apps/uw-platform/islands/worker/a.ts':
          "import '../../../../packages/sync-client/engine.ts';",
      }),
    ).toEqual([]);
  });

  it.each([
    ['the database', "import '../db/b.ts';"],
    ['the kernel', "import '../harness/b.ts';"],
    ['the ui', "import '../ui/b.ts';"],
    ['core', "import '../core/b.ts';"],
    ['an app', "import '../../apps/uw-platform/b.ts';"],
    ['hono', "import 'hono';"],
    ['fake-indexeddb outside a test', "import 'fake-indexeddb';"],
  ])('refuses an import of %s', async (_name, source) => {
    expect(await rules({ 'packages/sync-client/a.ts': source })).toContain(
      'sync-client-imports-contracts-only',
    );
  });

  it('refuses a test that imports the database', async () => {
    expect(await rules({ 'packages/sync-client/a.test.ts': "import '../db/b.ts';" })).toContain(
      'sync-client-tests-import-the-client-vitest-and-fake-indexeddb-only',
    );
  });
});

describe('the sync client test helpers stay in tests', () => {
  it('lets its store contract helper import Vitest, and keeps that helper out of non-test code', async () => {
    const helper = {
      'packages/sync-client/testing/store-contract.ts': "import 'vitest'; import '../store.ts';",
      'packages/sync-client/store.ts': leaf,
    };
    expect(await rules(helper)).toEqual([]);
    expect(
      await rules({
        ...helper,
        'apps/uw-desktop/src/a.ts':
          "import '../../../packages/sync-client/testing/store-contract.ts';",
      }),
    ).toContain('sync-client-testing-only-in-tests');
    expect(
      await rules({
        ...helper,
        'apps/uw-desktop/src/a.test.ts':
          "import '../../../packages/sync-client/testing/store-contract.ts';",
      }),
    ).toEqual([]);
  });

  it('refuses a sync client file outside testing that imports Vitest', async () => {
    expect(await rules({ 'packages/sync-client/a.ts': "import 'vitest';" })).toContain(
      'sync-client-imports-contracts-only',
    );
  });
});
