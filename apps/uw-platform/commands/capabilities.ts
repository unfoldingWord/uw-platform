import {
  createPageCommandSchema,
  type ErrorReason,
  type Harness,
  type Page,
  type TemplateKey,
} from '@uw/contracts';
import type { Logger } from '@uw/core/log';
import { personaPageDraft, personasOf, type Caller, type Clock, type Kernel } from '@uw/harness';
import type { DatabaseHandle } from '../database.ts';
import { issueByNumber } from '../github/facts/queries.ts';
import { importStoredIssue, isImportable } from '../github/import.ts';
import {
  createInstructionsPage,
  discardUnusedInstructionsPage,
  type InstructionsCreated,
} from '../pages/instructions.ts';
import { setDispatchAllowed, type DispatchSet } from '../pages/platform-list.ts';
import { createPage, readPage } from '../pages/store.ts';
import type { LiveWiring } from '../kernel.ts';
import type { ShipGitHub } from '../ports/connectors.ts';
import { gateKernel } from './person/gate-kernel.ts';
import { personaActivation } from './person/persona-activation.ts';

type StoredIssue = NonNullable<Awaited<ReturnType<typeof issueByNumber>>>;
type Imported = { readonly ok: true } | { readonly ok: false; readonly reason: ErrorReason };

export type GateAccess = 'none' | 'ordinary' | 'github';

type PersonaCommands = ReturnType<typeof personaActivation>;

type Drafted = { readonly drafted: number; readonly skipped: number };
type DraftPersonas = (template: TemplateKey, harness: Harness) => Promise<Drafted>;

export type CommandCapabilities = {
  readonly pages: {
    readonly read: (pageId: string) => Promise<Page | null>;
    readonly draftPersonas: DraftPersonas;
    readonly createInstructions: (harness: Harness, title: string) => Promise<InstructionsCreated>;
    readonly discardInstructions: (pageId: string) => Promise<boolean>;
    readonly setDispatchAllowed: (harness: Harness, allowed: boolean) => Promise<DispatchSet>;
  };
  readonly githubIssues: {
    readonly byNumber: (repository: string, number: number) => Promise<StoredIssue | null>;
  };
  readonly importIssue: (issue: StoredIssue) => Promise<Imported>;
  readonly gateKernel: () => Kernel;
  readonly personaActivation: () => PersonaCommands;
};

export type CapabilityGrounds = {
  readonly command: string;
  readonly database: DatabaseHandle;
  readonly kernel: Kernel;
  readonly caller: Caller;
  readonly clock: Clock;
  readonly live: LiveWiring;
  readonly logger: Logger;
  readonly gate: GateAccess;
  readonly gateGitHub: () => ShipGitHub | null;
};

function gateKernelOf(grounds: CapabilityGrounds): () => Kernel {
  const { command, database, clock, live, logger } = grounds;
  if (grounds.gate === 'ordinary') return () => grounds.kernel;
  if (grounds.gate === 'github') {
    return () => gateKernel(database, clock, grounds.gateGitHub(), live, logger);
  }
  return () => {
    throw new TypeError(`the ${command} command builds no gate kernel`);
  };
}

function personaActivationOf(grounds: CapabilityGrounds): () => PersonaCommands {
  const { command, database, clock, live } = grounds;
  if (command === 'activate_persona') return () => personaActivation(database, clock, live);
  return () => {
    throw new TypeError(`the ${command} command builds no persona activation`);
  };
}

function importerOf(grounds: CapabilityGrounds): CommandCapabilities['importIssue'] {
  const { db } = grounds.database;
  const deps = { db, kernel: grounds.kernel, client: null, now: () => grounds.clock.now() };
  return async (issue) => {
    if (!isImportable(issue)) return { ok: false, reason: 'not_permitted' };
    const imported = await importStoredIssue(deps, grounds.caller, issue, grounds.logger, 'sweep');
    return imported.ok ? { ok: true } : imported;
  };
}

function drafterOf(grounds: CapabilityGrounds): DraftPersonas {
  const { db } = grounds.database;
  const { actor, traceId } = grounds.caller;
  return async (template, harness) => {
    let drafted = 0;
    const fixtures = personasOf(template);
    for (const fixture of fixtures) {
      const draft = personaPageDraft(fixture, harness, actor.identity);
      const command = createPageCommandSchema.parse({
        command: 'create_page',
        requestId: crypto.randomUUID(),
        pageId: crypto.randomUUID(),
        type: 'persona',
        jdArea: harness.jdArea,
        parentId: null,
        status: 'suggested',
        ...draft,
      });
      const created = await createPage(db, actor, command, traceId, grounds.clock.now());
      if (created.ok) drafted += 1;
      else if (created.reason !== 'slug_taken') {
        const fields = {
          outcome: 'persona_draft_refused',
          slug: draft.slug,
          reason: created.reason,
        };
        grounds.logger.warn('a template persona was not drafted', fields);
      }
    }
    return { drafted, skipped: fixtures.length - drafted };
  };
}

export function commandCapabilities(grounds: CapabilityGrounds): CommandCapabilities {
  const { db } = grounds.database;
  const { actor } = grounds.caller;
  return {
    pages: {
      read: (pageId) => readPage(db, actor, pageId, grounds.clock.now()),
      draftPersonas: drafterOf(grounds),
      createInstructions: (harness, title) =>
        createInstructionsPage(db, actor, {
          jdArea: harness.jdArea,
          title,
          traceId: grounds.caller.traceId,
          at: grounds.clock.now(),
        }),
      discardInstructions: (pageId) => discardUnusedInstructionsPage(db, pageId),
      setDispatchAllowed: async (harness, allowed) => {
        if (harness.repository === null) return { ok: false, reason: 'malformed_command' };
        return setDispatchAllowed(db, actor, {
          jdArea: harness.jdArea,
          repository: harness.repository,
          allowed,
          traceId: grounds.caller.traceId,
          at: grounds.clock.now(),
        });
      },
    },
    githubIssues: { byNumber: (repository, number) => issueByNumber(db, repository, number) },
    importIssue: importerOf(grounds),
    gateKernel: gateKernelOf(grounds),
    personaActivation: personaActivationOf(grounds),
  };
}
