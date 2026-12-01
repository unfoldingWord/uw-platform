import { testFile } from './shared.mjs';

const modelSteps = '^apps/uw-platform/comms/assist/(run|workflow|apply|prompt|candidates)\\.ts$';
const assistRun = '^apps/uw-platform/comms/assist/';
const workflowExport = '^apps/uw-platform/index\\.ts$';
const unattended = [
  '^apps/uw-platform/(cron|queue)/',
  '^apps/uw-platform/comms/(meetings|calendar|zoom|chat|recordings)/',
  '^apps/uw-ingest/',
];

export const commsRules = [
  {
    name: 'comms-assist-only-from-assist-workflow',
    comment:
      'Model steps over a meeting run only inside MeetingAssistRun, which only request_meeting_assist starts, so no cron job, ingest handler, artifacts Workflow, route or verb reaches the prompt, the candidates or the apply step (#254, ADR 0059).',
    severity: 'error',
    from: { pathNot: [assistRun, workflowExport, testFile] },
    to: { path: modelSteps },
  },
  {
    name: 'comms-assist-not-unattended',
    comment:
      'Nothing that runs unattended (cron, the ingest queue, the calendar, Zoom, chat and meetings pipelines, or uw-ingest) imports comms/assist, so a model call over a meeting needs a person asking (#254, ADR 0059).',
    severity: 'error',
    from: { path: unattended, pathNot: [testFile] },
    to: { path: assistRun },
  },
];
