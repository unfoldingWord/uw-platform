import {
  npm,
  vendorSdk,
  impure,
  harnessMayImport,
  contractsMayImport,
  syncClientMayImport,
  offlineUiMayImport,
  offlineUiTesting,
  viewsMayImport,
  viewsTesting,
  viewsTestFile,
  desktopMayImport,
  desktopFrontEnd,
  syncClientTesting,
  testFile,
  portContracts,
  simMayImport,
  appTesting,
  forbidden,
} from './shared.mjs';

export const layerRules = [
  {
    name: 'no-circular',
    comment: 'A circular import is a defect.',
    severity: 'error',
    from: {},
    to: { circular: true },
  },
  forbidden(
    'contracts-imports-nothing',
    'packages/contracts depends on no other workspace code.',
    '^packages/contracts/',
    '^(apps|sim|packages/(core|db|harness|ui|offline-ui|views))/',
  ),
  {
    name: 'contracts-imports-zod-only',
    comment:
      'packages/contracts imports zod and its own files and nothing else: no node, Workers or network module.',
    severity: 'error',
    from: { path: '^packages/contracts/', pathNot: testFile },
    to: { pathNot: contractsMayImport },
  },
  {
    name: 'contracts-tests-import-zod-vitest-and-fixture-reads-only',
    comment:
      'A packages/contracts test imports what contracts may, plus Vitest and node:fs and node:path to read its fixtures.',
    severity: 'error',
    from: { path: `^packages/contracts/.*${testFile}` },
    to: { pathNot: [...contractsMayImport, npm('vitest'), '^(node:)?(fs|path)$'] },
  },
  forbidden(
    'core-imports-contracts-only',
    'packages/core depends on packages/contracts and nothing else in the workspace.',
    '^packages/core/',
    '^(apps|sim|packages/(db|harness|ui|offline-ui|views))/',
  ),
  {
    name: 'sync-client-imports-contracts-only',
    comment:
      'packages/sync-client is host-agnostic: it imports packages/contracts, zod, diff and idb and nothing else.',
    severity: 'error',
    from: { path: '^packages/sync-client/', pathNot: [testFile, syncClientTesting] },
    to: { pathNot: syncClientMayImport },
  },
  {
    name: 'sync-client-tests-import-the-client-vitest-and-fake-indexeddb-only',
    comment:
      'A packages/sync-client test or test helper imports what the client may, plus Vitest and fake-indexeddb.',
    severity: 'error',
    from: { path: [`^packages/sync-client/.*${testFile}`, syncClientTesting] },
    to: { pathNot: [...syncClientMayImport, npm('vitest'), npm('fake-indexeddb')] },
  },
  {
    name: 'sync-client-testing-only-in-tests',
    comment:
      'Only tests and test helpers import the packages/sync-client test helpers, so Vitest never enters a service worker or desktop bundle.',
    severity: 'error',
    from: { path: '^(apps|packages)/', pathNot: [testFile, '/testing/'] },
    to: { path: syncClientTesting },
  },
  {
    name: 'offline-ui-imports-contracts-sync-client-and-ui-only',
    comment:
      'packages/offline-ui draws the offline screens over the replica: it imports packages/contracts, packages/sync-client, packages/ui, core dates, its own files and its rendering libraries, and no server or app code.',
    severity: 'error',
    from: { path: '^packages/offline-ui/', pathNot: [testFile, offlineUiTesting] },
    to: { pathNot: offlineUiMayImport },
  },
  {
    name: 'offline-ui-tests-import-the-offline-ui-vitest-jsdom-and-axe-only',
    comment:
      'A packages/offline-ui test or test helper imports what the offline ui may, plus Vitest, jsdom and axe-core.',
    severity: 'error',
    from: { path: [`^packages/offline-ui/.*${testFile}`, offlineUiTesting] },
    to: { pathNot: [...offlineUiMayImport, npm('vitest'), npm('jsdom'), npm('axe-core')] },
  },
  {
    name: 'offline-ui-testing-only-in-tests',
    comment:
      'Only tests import the packages/offline-ui test helpers, so jsdom and axe-core never enter a service worker or desktop bundle.',
    severity: 'error',
    from: { path: '^(apps|packages)/', pathNot: [testFile, offlineUiTesting] },
    to: { path: offlineUiTesting },
  },
  {
    name: 'views-imports-contracts-core-ui-only',
    comment:
      'packages/views is pure view code shared by the live and copy hosts: it imports packages/contracts, packages/core, packages/ui, its own files, hono/jsx, hono/html, zod, the markdown family and the table core, and no server, store or app code.',
    severity: 'error',
    from: { path: '^packages/views/', pathNot: [viewsTestFile, viewsTesting] },
    to: { pathNot: viewsMayImport },
  },
  {
    name: 'views-tests-import-the-views-vitest-jsdom-axe-and-node-files-only',
    comment:
      'A packages/views test or test helper imports what the views may, plus Vitest, jsdom, axe-core and the Node modules that find a file.',
    severity: 'error',
    from: { path: [viewsTestFile, viewsTesting] },
    to: {
      pathNot: [
        ...viewsMayImport,
        npm('vitest'),
        npm('jsdom'),
        npm('axe-core'),
        '^(node:)?(fs|path|url)$',
      ],
    },
  },
  {
    name: 'views-testing-only-in-tests',
    comment:
      'Only tests and the e2e harness import the packages/views test helpers, so jsdom and axe-core never enter a service worker, desktop or Worker bundle.',
    severity: 'error',
    from: {
      path: '^(apps|packages|sim)/',
      pathNot: ['\\.test\\.tsx?$', viewsTesting, '/testing/', '^apps/uw-desktop/e2e/'],
    },
    to: { path: viewsTesting },
  },
  {
    name: 'desktop-imports-sync-client-contracts-offline-ui-ui-and-tauri-only',
    comment:
      'The desktop front end is a client of the platform: it imports packages/sync-client, packages/contracts, packages/offline-ui, packages/ui, core dates, @tauri-apps, zod, hono and its own files, and no server or platform code.',
    severity: 'error',
    from: { path: desktopFrontEnd, pathNot: [testFile, '/testing/'] },
    to: { pathNot: desktopMayImport },
  },
  {
    name: 'desktop-tests-import-what-the-app-may-vitest-and-node-only',
    comment:
      'A desktop front-end test or test helper imports what the front end may, plus Vitest, jsdom and the Node modules that open a disk store.',
    severity: 'error',
    from: { path: [`${desktopFrontEnd}.*${testFile}`, `${desktopFrontEnd}.*testing/`] },
    to: {
      pathNot: [
        ...desktopMayImport,
        npm('vitest'),
        npm('jsdom'),
        '^(node:)?(sqlite|fs|fs/promises|os|path|url|process|child_process)$',
      ],
    },
  },
  forbidden(
    'db-imports-contracts-and-core',
    'packages/db imports nothing from apps, the kernel, the sim, the ui, the offline ui or the views.',
    '^packages/db/',
    '^(apps|sim|packages/(harness|ui|offline-ui|views))/',
  ),
  forbidden(
    'ui-imports-nothing',
    'packages/ui depends on no other workspace code.',
    '^packages/ui/',
    '^(apps|sim|packages/(contracts|core|db|harness|offline-ui))/',
  ),
  {
    name: 'harness-imports-contracts-and-core-only',
    comment:
      'packages/harness imports packages/contracts, packages/core and yaml (the agentskills header parser) and nothing else.',
    severity: 'error',
    from: { path: '^packages/harness/', pathNot: [testFile, portContracts] },
    to: { pathNot: harnessMayImport },
  },
  {
    name: 'harness-port-contracts-import-the-harness-and-vitest-only',
    comment: 'A port contract suite imports what the harness may, plus Vitest.',
    severity: 'error',
    from: { path: portContracts },
    to: { pathNot: [...harnessMayImport, npm('vitest')] },
  },
  {
    name: 'port-contracts-only-in-tests',
    comment:
      'Only test files import a port contract suite, so Vitest never enters a Worker bundle.',
    severity: 'error',
    from: { path: '^(apps|sim|packages)/', pathNot: [testFile, portContracts] },
    to: { path: portContracts },
  },
  {
    name: 'apps-never-import-the-embedded-database',
    comment:
      'Worker sources never import the embedded Postgres, so PGlite never enters a Worker bundle.',
    severity: 'error',
    from: { path: '^apps/' },
    to: { path: ['^packages/db/embedded\\.ts$', npm('@electric-sql/pglite')] },
  },
  {
    name: 'store-executor-stays-in-the-store',
    comment:
      'Only the Store and Grants gateways in packages/db/store unwrap a transaction to its Drizzle executor.',
    severity: 'error',
    from: { pathNot: '^packages/db/store/' },
    to: { path: '^packages/db/store/store\\.ts$' },
  },
  {
    name: 'test-seed-only-in-tests-and-sim',
    comment:
      'Only test files, the app test helpers and sim/ import the fixture seeding helpers, which write tables their owners write.',
    severity: 'error',
    from: { path: '^(apps|packages|tools)/', pathNot: [testFile, appTesting] },
    to: { path: '^packages/db/test-seed\\.ts$' },
  },
  {
    name: 'harness-tests-import-contracts-core-and-vitest-only',
    comment: 'A packages/harness test imports what the harness may, plus Vitest.',
    severity: 'error',
    from: { path: `^packages/harness/.*${testFile}` },
    to: { pathNot: [...harnessMayImport, npm('vitest')] },
  },
  forbidden(
    'harness-is-pure',
    'packages/harness imports nothing from Workers, Drizzle, a vendor SDK or the network.',
    '^packages/harness/',
    [...impure, ...vendorSdk],
  ),
  forbidden(
    'sim-imports-harness-contracts-and-db-only',
    'sim imports packages/harness, packages/contracts and packages/db and nothing else in the workspace.',
    '^sim/',
    '^(apps|packages/(core|ui|offline-ui))/',
  ),
  {
    name: 'sim-imports-harness-contracts-db-and-node-only',
    comment:
      'sim imports packages/harness, packages/contracts, packages/db, its own files and Node built-ins; its tests also Vitest.',
    severity: 'error',
    from: { path: '^sim/' },
    to: { pathNot: [...simMayImport, npm('vitest')] },
  },
  {
    name: 'sim-os-and-child-process-only-in-tests-cli-and-runner',
    comment:
      'Only sim tests, sim/cli and sim/runner reach the host through node:os or node:child_process.',
    severity: 'error',
    from: { path: '^sim/', pathNot: [testFile, '^sim/(cli|runner)/'] },
    to: { path: '^(node:)?(os|child_process)$' },
  },
  {
    name: 'sim-non-test-files-never-import-vitest',
    comment: 'Only sim tests import Vitest.',
    severity: 'error',
    from: { path: '^sim/', pathNot: testFile },
    to: { path: npm('vitest') },
  },
  forbidden(
    'ingest-never-touches-the-kernel',
    'apps/uw-ingest verifies webhooks and enqueues; it never imports the kernel.',
    '^apps/uw-ingest/',
    '^packages/harness/',
  ),
  forbidden(
    'islands-never-call-the-kernel',
    'Islands call the command API, never the kernel, the database or a server module.',
    '^apps/uw-platform/islands/',
    '^(?:packages/harness/|packages/db/|apps/uw-platform/(?!islands/))',
  ),
  {
    name: 'islands-bundle-only-in-assets-and-views',
    comment: 'The built islands bundle is served by the asset routes and named by the screens.',
    severity: 'error',
    from: { pathNot: ['^apps/uw-platform/(?:assets|views)/', testFile] },
    to: { path: '^apps/uw-platform/generated/islands\\.ts$' },
  },
];
