import { afterEach, describe, expect, it } from 'vitest';
import { leaf, removePlanted, violations } from './planted-cruise.ts';

afterEach(removePlanted);

const assist = 'apps/uw-platform/comms/assist';
const steps = {
  [`${assist}/run.ts`]: leaf,
  [`${assist}/prompt.ts`]: leaf,
  [`${assist}/links.ts`]: leaf,
  [`${assist}/commands.ts`]: leaf,
  [`${assist}/workflow.ts`]: "import './run.ts';",
};

async function rules(files: Record<string, string>): Promise<string[]> {
  return (await violations({ ...steps, ...files })).map((violation) => violation.rule);
}

describe('#254 CM-14 model steps over a meeting run only from MeetingAssistRun', () => {
  it('lets the assist files and the Worker entry import the run, and a verb import the links', async () => {
    const found = await rules({
      'apps/uw-platform/index.ts': "import './comms/assist/workflow.ts';",
      'apps/uw-platform/mcp/verbs/comms-links.ts': "import '../../comms/assist/links.ts';",
      'apps/uw-platform/comms/routes.ts': "import './assist/commands.ts';",
    });
    expect(found).toEqual([]);
  });

  it.each([
    ['an MCP verb', 'apps/uw-platform/mcp/verbs/x.ts', '../../comms/assist/run.ts'],
    ['the comms routes', 'apps/uw-platform/comms/routes.ts', './assist/prompt.ts'],
    ['a run body', 'apps/uw-platform/runs/x.ts', '../comms/assist/run.ts'],
  ])('CM-14 refuses a model step imported by %s', async (_name, path, specifier) => {
    expect(await rules({ [path]: `import '${specifier}'; ${leaf}` })).toContain(
      'comms-assist-only-from-assist-workflow',
    );
  });

  it.each([
    ['a cron job', 'apps/uw-platform/cron/comms.ts', '../comms/assist/commands.ts'],
    ['the ingest queue', 'apps/uw-platform/queue/worker.ts', '../comms/assist/links.ts'],
    ['the artifacts Workflow', 'apps/uw-platform/comms/meetings/x.ts', '../assist/links.ts'],
    ['the Zoom handler', 'apps/uw-platform/comms/zoom/inbound.ts', '../assist/commands.ts'],
    ['the calendar sync', 'apps/uw-platform/comms/calendar/sync.ts', '../assist/links.ts'],
  ])('CM-14 refuses comms/assist in %s', async (_name, path, specifier) => {
    expect(await rules({ [path]: `import '${specifier}'; ${leaf}` })).toContain(
      'comms-assist-not-unattended',
    );
  });
});
