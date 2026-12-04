import { pageTypeRegistry, verbRegistry } from '@uw/contracts';
import { describe, expect, it } from 'vitest';
import { moduleSchema, modules, type Module } from './modules.ts';

const keys = modules.map((declared) => declared.key);

function moduleOf(key: string): Module {
  const found = modules.find((declared) => declared.key === key);
  if (found === undefined) throw new Error(`no module ${key}`);
  return found;
}

const undeclaredDependencies = (declared: (typeof modules)[number]): string[] =>
  declared.depends_on.filter((dependency) => !keys.includes(dependency));

const dependsOnLaterModule = (declared: (typeof modules)[number], position: number): boolean =>
  declared.depends_on.some((dependency) => keys.indexOf(dependency) >= position);

describe('the module registry', () => {
  it('declares core, agents, strategy, charts, story_bank and comms', () => {
    expect(keys).toEqual(['core', 'agents', 'strategy', 'charts', 'story_bank', 'comms']);
  });

  it.each(modules)('declares $key in the plan §14 shape', (declared) => {
    expect(moduleSchema.parse(declared)).toEqual(declared);
  });

  it('has unique keys', () => {
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('depends only on declared modules', () => {
    const undeclared = modules.flatMap(undeclaredDependencies);
    expect(undeclared).toEqual([]);
  });

  it('declares each module after everything it depends on', () => {
    const outOfOrder = modules.filter(dependsOnLaterModule);
    expect(outOfOrder).toEqual([]);
  });

  it('lets no two modules claim the same table', () => {
    const tables = modules.flatMap((declared) => [...declared.tables]);
    expect(new Set(tables).size).toBe(tables.length);
  });
});

describe('the module registry claims every page type and verb once', () => {
  it('declares every registered page type once: knowledge, entry, profile and policy under core, the cascade and charters under strategy, resources, measures and dashboards under charts, the rest, decisions, evidence ledgers and plans among them, under agents', () => {
    expect(moduleOf('core').page_types).toEqual(['knowledge', 'entry', 'profile', 'policy']);
    expect(moduleOf('strategy').page_types).toEqual([
      'portfolio',
      'program',
      'project',
      'okr',
      'charter',
    ]);
    expect(moduleOf('charts').page_types).toEqual(['resource', 'measure', 'dashboard']);
    expect(moduleOf('story_bank').page_types).toEqual(['impact_story']);
    expect(moduleOf('comms').page_types).toEqual(['meeting', 'transcript', 'intake']);
    expect(moduleOf('agents').page_types.slice(-2)).toEqual(['evidence_ledger', 'plan']);
    expect(
      ['agents', 'core', 'strategy', 'charts', 'story_bank', 'comms']
        .flatMap((key) => moduleOf(key).page_types)
        .sort(),
    ).toEqual(Object.keys(pageTypeRegistry).sort());
  });

  it('declares the measure verbs and render_chart under charts, the story verbs under story_bank and every other registered verb under agents', () => {
    expect(moduleOf('charts').mcp_tools).toEqual([
      'save_measure',
      'save_dashboard',
      'run_measure',
      'read_measure_run',
      'read_metric',
      'read_observations',
      'preview_dashboard',
      'render_chart',
    ]);
    expect([
      ...moduleOf('agents').mcp_tools,
      ...moduleOf('charts').mcp_tools,
      ...moduleOf('story_bank').mcp_tools,
      ...moduleOf('comms').mcp_tools,
    ]).toEqual(verbRegistry.map((entry) => entry.name));
  });

  it('ADR 0036 gives charts the measures tables, none of them offline', () => {
    expect(moduleOf('charts')).toMatchObject({
      tables: ['measure_activations', 'measure_runs', 'observations'],
      depends_on: ['core', 'strategy'],
      offline_eligibility: 'never',
    });
  });

  it('refuses a module outside the §14 shape', () => {
    expect(moduleSchema.safeParse({ key: 'core', name: 'Core' }).success).toBe(false);
  });
});

describe('#201 the story bank module', () => {
  it('#201 gives story_bank the story tables, restricted and never offline', () => {
    expect(moduleOf('story_bank')).toMatchObject({
      data_classification: 'restricted',
      offline_eligibility: 'never',
    });
  });

  it('ADR 0041 gives story_bank the expressions table and the four story verbs, reading program pages from strategy', () => {
    expect(moduleOf('story_bank')).toMatchObject({
      tables: [
        'story_levels',
        'story_consents',
        'story_consent_history',
        'story_media_levels',
        'story_uses',
        'story_expressions',
      ],
      depends_on: ['core', 'strategy'],
      mcp_tools: ['add_story_expression', 'update_story_expression', 'read_story', 'list_stories'],
    });
  });
});

describe('#254 the comms module', () => {
  it('CM-22 declares comms with its twelve tables, three page types and eight verbs, optional', () => {
    expect(moduleOf('comms')).toMatchObject({
      tables: [
        'page_topic_links',
        'chat_filings',
        'channel_checks',
        'calendar_sources',
        'calendar_events',
        'calendar_event_attendees',
        'meeting_series',
        'meetings',
        'meeting_creates',
        'meeting_recordings',
        'meeting_link_suggestions',
        'task_origins',
      ],
      routes: ['/api/comms/commands/:name', '/meetings'],
      mcp_tools: [
        'list_meetings',
        'read_meeting',
        'read_transcript',
        'suggest_meeting_link',
        'suggest_meeting_task',
        'file_intake',
        'read_conversation',
        'add_to_conversation',
      ],
      depends_on: ['core', 'strategy'],
      data_classification: 'restricted',
      offline_eligibility: 'never',
      status: 'optional',
    });
  });
});

describe('#198 the pdf export routes', () => {
  it('#198 declares the pdf export routes and the export screen under core', () => {
    const core = modules.find((declared) => declared.key === 'core');
    expect(core?.routes).toEqual(
      expect.arrayContaining([
        '/api/exports',
        '/api/exports/:exportId',
        '/api/exports/:exportId/file',
        '/exports/:exportId',
      ]),
    );
  });
});
