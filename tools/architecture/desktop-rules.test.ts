import { afterEach, describe, expect, it } from 'vitest';
import { leaf, removePlanted, violations } from './planted-cruise.ts';

afterEach(removePlanted);

const npmStub = (name: string): Record<string, string> => ({
  [`node_modules/${name}/index.js`]: 'export default 1;',
  [`node_modules/${name}/package.json`]: JSON.stringify({ name, main: 'index.js' }),
});

const packages = {
  ...npmStub('@tauri-apps/api'),
  ...npmStub('vitest'),
  ...npmStub('jsdom'),
  ...npmStub('hono'),
  ...npmStub('diff'),
  'packages/contracts/index.ts': leaf,
  'packages/sync-client/store.ts': leaf,
  'packages/offline-ui/label.ts': leaf,
  'packages/ui/components/note.tsx': leaf,
  'packages/core/acl.ts': leaf,
  'packages/core/dates.ts': leaf,
  'packages/db/b.ts': leaf,
  'packages/harness/b.ts': leaf,
  'apps/uw-platform/b.ts': leaf,
  'apps/uw-desktop/src/store/sql-port.ts': leaf,
};

const appRule = 'desktop-imports-sync-client-contracts-offline-ui-ui-and-tauri-only';
const testRule = 'desktop-tests-import-what-the-app-may-vitest-and-node-only';

async function rules(files: Record<string, string>): Promise<string[]> {
  return (await violations({ ...packages, ...files })).map((violation) => violation.rule);
}

describe('the desktop front end imports the client side of the platform only', () => {
  it('lets it import the sync client, the contracts, the offline ui, the ui, core dates, Tauri, zod, hono and its own files', async () => {
    expect(
      await rules({
        'apps/uw-desktop/src/main.ts': [
          "import '../../../packages/sync-client/store.ts';",
          "import '../../../packages/contracts/index.ts';",
          "import '../../../packages/offline-ui/label.ts';",
          "import '../../../packages/ui/components/note.tsx';",
          "import '../../../packages/core/dates.ts';",
          "import '@tauri-apps/api'; import 'zod'; import 'hono';",
          "import './store/sql-port.ts';",
        ].join(' '),
      }),
    ).toEqual([]);
  });

  it('lets its tests and test helpers import Vitest, jsdom and the Node modules they read disks with', async () => {
    expect(
      await rules({
        'apps/uw-desktop/src/store/testing/disk.ts':
          "import 'node:fs'; import 'node:os'; import 'node:path'; import 'node:sqlite';",
        'apps/uw-desktop/src/store/a.test.ts':
          "import 'vitest'; import 'jsdom'; import './testing/disk.ts'; import './sql-port.ts';",
      }),
    ).toEqual([]);
  });

  it.each([
    ['the database', "import '../../../packages/db/b.ts';"],
    ['the kernel', "import '../../../packages/harness/b.ts';"],
    ['core', "import '../../../packages/core/acl.ts';"],
    ['the platform', "import '../../uw-platform/b.ts';"],
    ['vitest outside a test', "import 'vitest';"],
    ['node:fs outside a test', "import 'node:fs';"],
    ['jsdom outside a test', "import 'jsdom';"],
    ['a library it does not list', "import 'diff';"],
  ])('refuses an import of %s', async (_name, source) => {
    expect(await rules({ 'apps/uw-desktop/src/a.ts': source })).toContain(appRule);
  });

  it.each([
    ['the database', "import '../../../packages/db/b.ts';"],
    ['the platform', "import '../../uw-platform/b.ts';"],
  ])('refuses a test that imports %s', async (_name, source) => {
    expect(await rules({ 'apps/uw-desktop/src/a.test.ts': source })).toContain(testRule);
  });
});
