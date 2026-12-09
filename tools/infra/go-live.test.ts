import { readFileSync } from 'node:fs';
import { parse } from 'smol-toml';
import { describe, expect, it } from 'vitest';
import { MEASURE_RUN_SLOTS } from '../../apps/uw-platform/measures/sandbox.ts';
import { goLiveSwitchedOn } from './switch.ts';

type Block = Record<string, unknown>;
type Binding = { binding?: string; queue?: string; id?: string };
type Queues = {
  consumers?: { queue: string; max_retries?: number; dead_letter_queue?: string }[];
  producers?: Binding[];
};

const goLiveOnly = [
  'logpush',
  'hyperdrive',
  'queues',
  'triggers',
  'durable_objects',
  'migrations',
  'workflows',
  'containers',
];
const goLiveVars = [
  'ACCESS_TEAM_DOMAIN',
  'ACCESS_AUD',
  'ACCESS_MCP_AUD',
  'APP_ORIGIN',
  'VAPID_PUBLIC_KEY',
  'VAPID_SUBJECT',
  'ZULIP_SITE',
  'ZULIP_BOT_EMAIL',
  'ZULIP_BOT_USER_ID',
  'ZULIP_CHANNELS',
];
const movedSecretBySecret = ['secrets_store_secrets'];
const apps = ['uw-platform', 'uw-ingest'] as const;
const deployedEnvironments = ['staging', 'production'] as const;
const placeholder = 'set-at-go-live';

function load(path: string): Block {
  return parse(readFileSync(path, 'utf8')) as Block;
}

function omit(block: Block, keys: string[]): Block {
  return Object.fromEntries(Object.entries(block).filter(([key]) => !keys.includes(key)));
}

function environments(config: Block): Record<string, Block> {
  return (config['env'] ?? {}) as Record<string, Block>;
}

function withoutGoLiveBindings(config: Block): Block {
  const stripped = Object.fromEntries(
    Object.entries(environments(config)).map(([name, block]) => [
      name,
      {
        ...omit(block, [...goLiveOnly, ...movedSecretBySecret]),
        vars: omit((block['vars'] ?? {}) as Block, goLiveVars),
      },
    ]),
  );
  return { ...omit(config, goLiveOnly), env: stripped };
}

function goLiveKeysIn(config: Block): string[] {
  const blocks: [string, Block][] = [
    ['top level', config],
    ...Object.entries(environments(config)),
  ];
  return blocks.flatMap(([name, block]) => [
    ...goLiveOnly.filter((key) => key in block).map((key) => `${name}: ${key}`),
    ...goLiveVars.filter((key) => key in varsOf(block)).map((key) => `${name}: vars.${key}`),
  ]);
}

function environment(app: string, name: string, file: string): Block {
  return environments(load(`infra/${app}/${file}`))[name] ?? {};
}

function queuesOf(block: Block): Queues {
  return (block['queues'] ?? {}) as Queues;
}

function hyperdriveOf(block: Block): Binding[] {
  return (block['hyperdrive'] ?? []) as Binding[];
}

function varsOf(block: Block): Record<string, string> {
  return (block['vars'] ?? {}) as Record<string, string>;
}

const goLive = 'wrangler.go-live.toml';
const live = 'wrangler.toml';
const idShape = new RegExp(`^(${placeholder}|[0-9a-f]{32})$`);
const audienceShape = new RegExp(`^(${placeholder}|[0-9a-f]{64})$`);

function producerQueue(queues: Queues, binding: string): string {
  return queues.producers?.find((producer) => producer.binding === binding)?.queue ?? '';
}

function expectQueueWiring(name: string): void {
  const app = queuesOf(environment('uw-platform', name, goLive));
  const ingest = queuesOf(environment('uw-ingest', name, goLive));
  const events = `uw-ingest-events-${name}`;
  expect(app.consumers).toEqual([
    { queue: events, max_retries: 3, dead_letter_queue: `${events}-dlq` },
  ]);
  expect(producerQueue(ingest, 'INGEST_QUEUE')).toBe(events);
  expect(producerQueue(app, 'INGEST_DLQ')).toBe(`${events}-dlq`);
}

describe('FD-12 the go-live config is the live config plus the bindings whose resources do not exist yet', () => {
  it.each(apps)('%s go-live minus its bindings equals the live file', (app) => {
    const withBindings = withoutGoLiveBindings(load(`infra/${app}/${goLive}`));
    const deployed = withoutGoLiveBindings(load(`infra/${app}/${live}`));
    expect(withBindings).toEqual(deployed);
  });

  it.each(apps)('%s live file declares the go-live bindings only once the switch is on', (app) => {
    const twin = goLiveSwitchedOn() ? load(`infra/${app}/${goLive}`) : {};
    expect(goLiveKeysIn(load(`infra/${app}/${live}`))).toEqual(goLiveKeysIn(twin));
  });

  it('flags a live file that declares a Durable Object binding, a migration or a go-live variable', () => {
    const planted = parse(
      [
        'name = "uw-platform"',
        '[[migrations]]',
        'tag = "v1"',
        'new_sqlite_classes = ["HarnessHub"]',
        '[[env.staging.durable_objects.bindings]]',
        'name = "HARNESS_HUB"',
        'class_name = "HarnessHub"',
        '[env.staging.vars]',
        'VAPID_SUBJECT = "mailto:x@example.org"',
        '[env.production.vars]',
        'ACCESS_AUD = "x"',
      ].join('\n'),
    ) as Block;
    expect(goLiveKeysIn(planted)).toEqual([
      'top level: migrations',
      'staging: durable_objects',
      'staging: vars.VAPID_SUBJECT',
      'production: vars.ACCESS_AUD',
    ]);
  });
});

type HubBinding = { name?: string; class_name?: string };
type Migration = { tag?: string; new_sqlite_classes?: string[] };

function hubBindingsOf(block: Block): HubBinding[] {
  return ((block['durable_objects'] ?? {}) as { bindings?: HubBinding[] }).bindings ?? [];
}

describe('WB-3 the live hub Durable Object is declared for go-live only', () => {
  it.each(['staging', 'production', 'preview'])(
    '%s binds HARNESS_HUB to the HarnessHub class',
    (name) => {
      expect(hubBindingsOf(environment('uw-platform', name, goLive))).toContainEqual({
        name: 'HARNESS_HUB',
        class_name: 'HarnessHub',
      });
    },
  );

  it('binds HARNESS_HUB at the top level and declares HarnessHub as a SQLite class', () => {
    const config = load(`infra/uw-platform/${goLive}`);
    expect(hubBindingsOf(config)).toEqual([
      { name: 'HARNESS_HUB', class_name: 'HarnessHub' },
      { name: 'PAGE_DRAFT', class_name: 'PageDraft' },
    ]);
    expect(config['migrations'] as Migration[]).toContainEqual({
      tag: 'v1',
      new_sqlite_classes: ['HarnessHub'],
    });
  });
});

describe('#175 the page draft Durable Object is declared beside the hub', () => {
  it.each(['staging', 'production', 'preview'])(
    '%s binds PAGE_DRAFT to the PageDraft class',
    (name) => {
      expect(hubBindingsOf(environment('uw-platform', name, goLive))).toContainEqual({
        name: 'PAGE_DRAFT',
        class_name: 'PageDraft',
      });
    },
  );

  it('declares PageDraft as a SQLite class in its own migration', () => {
    const config = load(`infra/uw-platform/${goLive}`);
    expect(config['migrations'] as Migration[]).toContainEqual({
      tag: 'v3',
      new_sqlite_classes: ['PageDraft'],
    });
  });
});

type WorkflowBlock = { name?: string; binding?: string; class_name?: string };

function workflowSites(config: Block): string[] {
  const blocks: [string, Block][] = [
    ['top level', config],
    ...Object.entries(environments(config)),
  ];
  return blocks.flatMap(([name, block]) =>
    ((block['workflows'] ?? []) as WorkflowBlock[]).map(
      (flow) => `${name}: ${flow.binding ?? ''} ${flow.name ?? ''} ${flow.class_name ?? ''}`,
    ),
  );
}

function strayWorkflows(config: Block): string[] {
  return workflowSites(config).filter(
    (site) => !deployedEnvironments.some((name) => site.startsWith(`${name}: `)),
  );
}

describe('HE-1 the HarnessRun, PdfExportRun, AssistantTurn, MeasureRun and meeting Workflows are declared for go-live only, in staging and production', () => {
  it('#198 #254 PA-17 binds HARNESS_RUN, PDF_EXPORT, ASSISTANT_TURN, MEASURE_RUN, MEETING_ARTIFACTS and MEETING_ASSIST to their classes under staging and production only', () => {
    expect(workflowSites(load(`infra/uw-platform/${goLive}`))).toEqual([
      'staging: HARNESS_RUN harness-run-staging HarnessRun',
      'staging: PDF_EXPORT pdf-export-staging PdfExportRun',
      'staging: ASSISTANT_TURN assistant-turn-staging AssistantTurn',
      'staging: MEASURE_RUN measure-run-staging MeasureRun',
      'staging: MEETING_ARTIFACTS meeting-artifacts-staging MeetingArtifactsRun',
      'staging: MEETING_ASSIST meeting-assist-staging MeetingAssistRun',
      'production: HARNESS_RUN harness-run-production HarnessRun',
      'production: PDF_EXPORT pdf-export-production PdfExportRun',
      'production: ASSISTANT_TURN assistant-turn-production AssistantTurn',
      'production: MEASURE_RUN measure-run-production MeasureRun',
      'production: MEETING_ARTIFACTS meeting-artifacts-production MeetingArtifactsRun',
      'production: MEETING_ASSIST meeting-assist-production MeetingAssistRun',
    ]);
  });

  it('declares a Workflow in the live file only once the switch is on', () => {
    const twin = goLiveSwitchedOn() ? load(`infra/uw-platform/${goLive}`) : {};
    expect(workflowSites(load(`infra/uw-platform/${live}`))).toEqual(workflowSites(twin));
  });

  it('flags a planted Workflow under preview, at the top level, or in the live file', () => {
    const planted = parse(
      [
        '[[workflows]]',
        'name = "harness-run"',
        'binding = "HARNESS_RUN"',
        'class_name = "HarnessRun"',
        '[[env.preview.workflows]]',
        'name = "harness-run-preview"',
        'binding = "HARNESS_RUN"',
        'class_name = "HarnessRun"',
        '[[env.staging.workflows]]',
        'name = "harness-run-staging"',
        'binding = "HARNESS_RUN"',
        'class_name = "HarnessRun"',
      ].join('\n'),
    ) as Block;
    expect(strayWorkflows(planted)).toEqual([
      'top level: HARNESS_RUN harness-run HarnessRun',
      'preview: HARNESS_RUN harness-run-preview HarnessRun',
    ]);
    expect(goLiveKeysIn(planted)).toEqual([
      'top level: workflows',
      'preview: workflows',
      'staging: workflows',
    ]);
  });
});

function browserOf(block: Block): unknown {
  return block['browser'];
}

describe('#198 the Browser Run binding is declared in every deployed environment and on previews', () => {
  it.each(
    ['staging', 'production', 'preview'].flatMap((name) => [
      [name, live],
      [name, goLive],
    ]),
  )('#198 %s in %s binds BROWSER', (name, file) => {
    expect(browserOf(environment('uw-platform', name, file))).toEqual({ binding: 'BROWSER' });
  });

  it('#198 binds no browser at the top level, since environments do not inherit it', () => {
    expect(browserOf(load(`infra/uw-platform/${live}`))).toBeUndefined();
    expect(browserOf(load(`infra/uw-platform/${goLive}`))).toBeUndefined();
  });
});

type ContainerBlock = { class_name?: string; image?: string; max_instances?: number };

const sandboxClasses = ['ClaudeCodeSandbox', 'CodexSandbox'];
const sandboxBindings = ['CLAUDE_CODE_SANDBOX', 'CODEX_SANDBOX', 'MEASURE_SANDBOX'];

function sandboxSites(config: Block): string[] {
  const blocks: [string, Block][] = [
    ['top level', config],
    ...Object.entries(environments(config)),
  ];
  return blocks.flatMap(([name, block]) => [
    ...((block['containers'] ?? []) as ContainerBlock[]).map(
      (box) => `${name}: container ${box.class_name ?? ''} ${box.image ?? ''}`,
    ),
    ...hubBindingsOf(block)
      .filter((binding) => sandboxBindings.includes(binding.name ?? ''))
      .map((binding) => `${name}: binding ${binding.name ?? ''} ${binding.class_name ?? ''}`),
  ]);
}

function straySandboxes(config: Block): string[] {
  return sandboxSites(config).filter(
    (site) => !deployedEnvironments.some((name) => site.startsWith(`${name}: `)),
  );
}

describe('the sandbox containers are declared for go-live only, in staging and production', () => {
  it('binds every sandbox class and its image under staging and production only', () => {
    const sites = deployedEnvironments.flatMap((name) => [
      `${name}: container ClaudeCodeSandbox ../containers/claude-code/Dockerfile`,
      `${name}: container CodexSandbox ../containers/codex/Dockerfile`,
      `${name}: container MeasureSandbox ../containers/measure/Dockerfile`,
      `${name}: binding CLAUDE_CODE_SANDBOX ClaudeCodeSandbox`,
      `${name}: binding CODEX_SANDBOX CodexSandbox`,
      `${name}: binding MEASURE_SANDBOX MeasureSandbox`,
    ]);
    expect(sandboxSites(load(`infra/uw-platform/${goLive}`)).sort()).toEqual(sites.sort());
    const config = load(`infra/uw-platform/${goLive}`);
    expect(config['migrations'] as Migration[]).toContainEqual({
      tag: 'v2',
      new_sqlite_classes: sandboxClasses,
    });
  });
});

const MEASURE_HEADROOM = 2;

function measureInstances(path: string): (number | undefined)[] {
  return Object.values(environments(load(path))).flatMap((block) =>
    ((block['containers'] ?? []) as ContainerBlock[])
      .filter((box) => box.class_name === 'MeasureSandbox')
      .map((box) => box.max_instances),
  );
}

describe('the measure sandbox has room for every run the scheduler starts', () => {
  it('allows more containers than scheduled runs, leaving room for trials and Run now', () => {
    const wanted = MEASURE_RUN_SLOTS + MEASURE_HEADROOM;
    expect(measureInstances(`infra/uw-platform/${goLive}`)).toEqual([wanted, wanted]);
    const deployed = measureInstances(`infra/uw-platform/${live}`);
    expect(deployed).toEqual(goLiveSwitchedOn() ? [wanted, wanted] : []);
  });
});

describe('the measure sandbox class migration', () => {
  it.each(deployedEnvironments)(
    '%s adds the measure sandbox class in its own migration after the recreate step',
    (name) => {
      const steps = (environment('uw-platform', name, goLive)['migrations'] ?? []) as Migration[];
      expect(steps.map((step) => step.tag)).toEqual(['v1', 'v2', 'v3', 'v4', 'v5', 'v6']);
      expect(steps.at(-1)).toEqual({ tag: 'v6', new_sqlite_classes: ['MeasureSandbox'] });
    },
  );

  it('declares a container, sandbox binding or migration in the live file only once the switch is on', () => {
    const config = load(`infra/uw-platform/${live}`);
    const twin = goLiveSwitchedOn() ? load(`infra/uw-platform/${goLive}`) : {};
    expect(sandboxSites(config)).toEqual(sandboxSites(twin));
    expect(config['migrations']).toEqual(twin['migrations']);
  });

  it('flags a planted sandbox under preview, at the top level, or in the live file', () => {
    const planted = parse(
      [
        '[[containers]]',
        'class_name = "ClaudeCodeSandbox"',
        'image = "../containers/claude-code/Dockerfile"',
        '[[env.preview.durable_objects.bindings]]',
        'name = "CODEX_SANDBOX"',
        'class_name = "CodexSandbox"',
        '[[env.staging.containers]]',
        'class_name = "CodexSandbox"',
        'image = "../containers/codex/Dockerfile"',
      ].join('\n'),
    ) as Block;
    expect(straySandboxes(planted)).toEqual([
      'top level: container ClaudeCodeSandbox ../containers/claude-code/Dockerfile',
      'preview: binding CODEX_SANDBOX CodexSandbox',
    ]);
    expect(goLiveKeysIn(planted)).toEqual([
      'top level: containers',
      'preview: durable_objects',
      'staging: containers',
    ]);
  });
});

describe('FD-10 the ingest queue, its producer and its dead-letter queue agree', () => {
  it.each(deployedEnvironments)(
    '%s producer, consumer and dead-letter queue are one wiring',
    (name) => {
      expectQueueWiring(name);
    },
  );

  it.each(deployedEnvironments)('%s binds Hyperdrive as HYPERDRIVE in both Workers', (name) => {
    for (const app of apps) {
      expect(hyperdriveOf(environment(app, name, goLive)).map((entry) => entry.binding)).toEqual([
        'HYPERDRIVE',
      ]);
    }
  });

  it.each(deployedEnvironments)('%s turns Logpush on in both Workers', (name) => {
    for (const app of apps) {
      expect(environment(app, name, goLive)['logpush']).toBe(true);
    }
  });
});

describe('FD-7 the Access variables and ids are placeholders or well formed', () => {
  it.each(apps)('%s Hyperdrive ids are the placeholder or 32 lowercase hex characters', (app) => {
    const blocks = Object.values(environments(load(`infra/${app}/${goLive}`)));
    const ids = blocks.flatMap(hyperdriveOf).map((entry) => entry.id ?? '');
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every((id) => idShape.test(id))).toBe(true);
  });

  it('uw-platform Access AUD tags and team domains are well formed in every environment', () => {
    const blocks = Object.values(environments(load(`infra/uw-platform/${goLive}`)));
    const settings = blocks.map(varsOf);
    expect(settings.every((vars) => audienceShape.test(vars['ACCESS_AUD'] ?? ''))).toBe(true);
    expect(settings.every((vars) => audienceShape.test(vars['ACCESS_MCP_AUD'] ?? ''))).toBe(true);
    expect(
      settings.every((vars) =>
        /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(vars['ACCESS_TEAM_DOMAIN'] ?? ''),
      ),
    ).toBe(true);
  });
});

describe('P13 per-PR Workers never register as a queue consumer', () => {
  it.each([live, goLive])(
    'uw-platform %s has a preview environment with no queue consumer',
    (file) => {
      const preview = environment('uw-platform', 'preview', file);
      expect(Object.keys(preview).length).toBeGreaterThan(0);
      expect(queuesOf(preview).consumers ?? []).toEqual([]);
    },
  );

  it('only staging and production declare a consumer', () => {
    const consumers = Object.entries(environments(load(`infra/uw-platform/${goLive}`)))
      .filter(([, block]) => (queuesOf(block).consumers ?? []).length > 0)
      .map(([name]) => name);
    expect(consumers.sort()).toEqual(['production', 'staging']);
  });
});

type Bucket = { bucket_name?: string };

function bucketsOf(block: Block): Bucket[] {
  return (block['r2_buckets'] ?? []) as Bucket[];
}

function dataResourceNames(file: string): string[] {
  return deployedEnvironments
    .map((name) => environment('uw-platform', name, file))
    .flatMap((block) => [
      ...hyperdriveOf(block).map((entry) => entry.id ?? ''),
      ...bucketsOf(block).map((bucket) => bucket.bucket_name ?? ''),
    ])
    .filter((name) => name !== '' && name !== placeholder);
}

describe('a per-PR Worker holds no data binding', () => {
  it.each([live, goLive])('uw-platform %s preview declares no Hyperdrive and no bucket', (file) => {
    const preview = environment('uw-platform', 'preview', file);
    expect(Object.keys(preview).length).toBeGreaterThan(0);
    expect(preview['hyperdrive']).toBeUndefined();
    expect(preview['r2_buckets']).toBeUndefined();
  });

  it.each([live, goLive])(
    'uw-platform %s preview names no Hyperdrive id or bucket of staging or production',
    (file) => {
      const names = dataResourceNames(file);
      const preview = JSON.stringify(environment('uw-platform', 'preview', file));
      expect(names.length).toBeGreaterThanOrEqual(4);
      expect(names.filter((name) => preview.includes(name))).toEqual([]);
    },
  );

  it.each([live, goLive])('uw-ingest %s declares no preview environment', (file) => {
    expect(environments(load(`infra/uw-ingest/${file}`))['preview']).toBeUndefined();
  });
});
