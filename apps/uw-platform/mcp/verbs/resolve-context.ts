import { declarationInstructions, ledgerInstructions } from '@uw/harness';
import { entityMeasures } from '../../measures/entity-measures.ts';
import { contextPages, decisionLearnings } from '../../pages/context.ts';
import { contextDecisions } from '../../pages/decisions.ts';
import { itemLedger } from '../../pages/ledgers.ts';
import { itemPlan } from '../../pages/plans.ts';
import { contextPolicies, policyChainFor } from '../../pages/policies.ts';
import { callerOf, type VerbContext } from '../context.ts';
import { gatedHandler, refusal, type Found, type VerbInput, type VerbRefusal } from '../handler.ts';
import { hiddenItem } from './item-scene.ts';

type ContextScope = Parameters<typeof contextPages>[2] & { readonly itemId: string };

async function itemScope(
  context: VerbContext,
  input: VerbInput<'resolve_context'>,
): Promise<Found<ContextScope> | VerbRefusal> {
  const scene = await context.kernel.reads.item(
    callerOf(context),
    { itemId: input.itemId },
    { at: context.at },
  );
  if (scene.status === 'error') return refusal(scene.reason, scene.detail);
  const { item, stage, harness } = scene.value;
  return {
    resource: { kind: 'area', area: harness.jdArea },
    found: {
      itemId: item.itemId,
      itemPageId: item.pageId,
      instructionsPageId: stage.instructionsPageId,
      area: harness.jdArea,
    },
  };
}

async function premiseOf(context: VerbContext, itemId: string) {
  const read = await context.kernel.reads.premise(
    callerOf(context),
    { itemId },
    { at: context.at },
  );
  return read.status === 'accepted' ? read.value : null;
}

export const resolveContext = gatedHandler({
  name: 'resolve_context',
  hidden: hiddenItem,
  resource: itemScope,
  run: async (context, input, scope) => {
    const { db, principal, at, logger } = context;
    const dropped = (pageId: string) =>
      logger.warn('learning frontmatter invalid', { outcome: 'learning_dropped', pageId });
    const asked = { ...scope, channel: input.channel };
    const pages = await contextPages(db, principal, asked, at, dropped);
    const invalid = (kind: string) => (pageId: string) =>
      logger.warn(`${kind} frontmatter invalid`, { outcome: `${kind}_dropped`, pageId });
    const chain = await policyChainFor(db, scope);
    const policies = await contextPolicies(db, principal, chain, at, invalid('policy'));
    const decisions = await contextDecisions(db, principal, chain, at, invalid('decision'));
    const measures = await entityMeasures({ db, actor: principal, at }, scope.itemPageId);
    const modified = await decisionLearnings(db, principal, decisions, asked, at);
    const ledger = await itemLedger(db, principal, asked, at);
    const plan = await itemPlan(db, principal, asked, at);
    const premise = await premiseOf(context, scope.itemId);
    return {
      status: 'accepted',
      output: {
        decisions: [...modified],
        plan,
        premise,
        policies: [...policies],
        learnings: [...pages.learnings],
        instructions: pages.instructions,
        package: [...pages.package],
        measures: [...measures],
        ledger,
        formats: {
          declaration: declarationInstructions().join('\n'),
          ledger: ledgerInstructions().join('\n'),
        },
      },
    };
  },
});
