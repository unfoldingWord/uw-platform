export const npm = (name) => `(^|node_modules/)${name}(/|$)`;
export const vendorSdk = [
  npm('@anthropic-ai'),
  npm('openai'),
  npm('@openrouter'),
  '(^|node_modules/)openrouter',
];
export const impure = [
  npm('hono'),
  npm('drizzle-orm'),
  npm('wrangler'),
  npm('@cloudflare'),
  '^cloudflare:',
  npm('@neondatabase'),
  npm('pg'),
  npm('postgres'),
  '^(node:)?(http|https|http2|net|tls|dns|dgram)$',
];

export const harnessMayImport = ['^packages/(harness|contracts|core)/', npm('yaml')];
export const contractsMayImport = ['^packages/contracts/', npm('zod')];
export const syncClientMayImport = [
  '^packages/(sync-client|contracts)/',
  npm('zod'),
  npm('diff'),
  npm('idb'),
];
export const viewsTesting = '^packages/views/testing/';
export const viewsTestFile = '^packages/views/.*\\.test\\.tsx?$';
export const viewsMayImport = [
  '^packages/(views|contracts|ui|core)/',
  npm('hono/(jsx|html)'),
  '(^|node_modules/)hono/dist/(types/)?(jsx|helper/html)/',
  npm('zod'),
  npm('unified'),
  npm('(remark|rehype)[a-z-]*'),
  npm('(hast|unist)-util-[a-z-]+'),
  npm('@tanstack/table-core'),
];
export const offlineUiMayImport = [
  '^packages/(offline-ui|sync-client|contracts|ui|views)/',
  '^packages/core/dates\\.ts$',
  npm('zod'),
  npm('diff'),
  npm('hono'),
  npm('unified'),
  npm('remark-(gfm|parse|rehype)'),
  npm('rehype-(sanitize|stringify)'),
];
export const offlineUiTesting = '^packages/offline-ui/testing/';
export const desktopMayImport = [
  '^apps/uw-desktop/',
  '^packages/(sync-client|contracts|offline-ui|ui|views)/',
  '^packages/core/dates\\.ts$',
  npm('@tauri-apps'),
  npm('zod'),
  npm('hono'),
];
export const desktopFrontEnd = '^apps/uw-desktop/src/';
export const syncClientTesting = '^packages/sync-client/testing/';
export const testFile = '\\.test\\.ts$';
export const portContracts = '^packages/harness/port-contracts/';
export const simMayImport = [
  '^sim/',
  '^packages/(harness|contracts|db)/',
  '^(node:)?(fs|fs/promises|path|url|process|os|assert|assert/strict|child_process)$',
];

export const github = (file) => `^apps/uw-platform/github/${file}\\.ts$`;
export const octokitWebhookSignatures = npm('@octokit/webhooks-methods');
export const appTesting = '^apps/(uw-platform|uw-ingest)/(github/)?testing/';
export const gateKernel = '^apps/uw-platform/commands/person/gate-kernel\\.ts$';
export const gateGitHub = '^apps/uw-platform/commands/person/gate-github\\.ts$';
export const commandCapabilities = '^apps/uw-platform/commands/capabilities\\.ts$';
export const runHostDeps = '^apps/uw-platform/runs/deps\\.ts$';
export const delegatedExitJob = '^apps/uw-platform/cron/delegated-exits\\.ts$';
export const readRoots = [
  '^apps/uw-platform/queue/worker\\.ts$',
  gateKernel,
  gateGitHub,
  runHostDeps,
  delegatedExitJob,
];
export const appConfigRoots = [
  '^apps/uw-platform/(queue/worker|cron/github-sweep|cron/delegated-exits)\\.ts$',
  gateGitHub,
  runHostDeps,
];

export const engineKeys =
  '(claude-messages|openrouter-messages|claude-code-sandbox|codex-sandbox|claude-managed-agent|external)';
export const engineDirectory = `^apps/uw-platform/engines/${engineKeys}/`;

export const forbidden = (name, comment, from, to) => ({
  name,
  comment,
  severity: 'error',
  from: { path: from },
  to: { path: to },
});
