import type { Harness, ItemState, PlanReport } from '@uw/contracts';
import { planBodyMd } from '../github/formats.ts';
import { draft, readAllEvents, recordItemEvents, type RecordContext } from '../items/record.ts';
import type { Ports, RunRow, StoreTransaction } from '../ports.ts';

const TITLE_LIMIT = 200;

export type PlanScene = {
  readonly item: ItemState;
  readonly harness: Pick<Harness, 'jdArea'>;
  readonly run: RunRow;
};

async function attachedBy(tx: StoreTransaction, item: ItemState, runId: string) {
  const events = await readAllEvents(tx, item.harnessId, item.itemId);
  return events.some(
    (event) => event.name === 'plan_attached' && event.evidence['runId'] === runId,
  );
}

function planTitle(itemTitle: string): string {
  return `Plan for ${itemTitle}`.slice(0, TITLE_LIMIT).trimEnd();
}

export async function writeItemPlan(
  tx: StoreTransaction,
  ports: Pick<Ports, 'ids'>,
  context: RecordContext,
  { item, harness, run }: PlanScene,
  report: PlanReport,
): Promise<void> {
  if (await attachedBy(tx, item, run.id)) return;
  const page = await tx.pages.write.writePlan({
    pageId: ports.ids.next(),
    itemId: item.itemId,
    jdArea: harness.jdArea,
    slug: `plan-${item.itemId}`,
    title: planTitle(item.title),
    frontmatter: {
      item: item.itemId,
      risk_tier: report.riskTier,
      risk_domains: [...report.riskDomains],
      files: [...report.files],
    },
    bodyMd: planBodyMd(report),
    editSource: run.persona,
    traceId: run.traceId,
  });
  await recordItemEvents(tx, context, item.itemId, [
    draft('plan_attached', { pageId: page.id, runId: run.id }),
  ]);
}
