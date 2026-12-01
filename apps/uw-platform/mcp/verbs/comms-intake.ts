import { fileIntake } from '../../pages/intake-pages.ts';
import type { VerbContext } from '../context.ts';
import { gatedHandler, refusal, type VerbInput } from '../handler.ts';

type IntakeInput = VerbInput<'file_intake'>;

async function intakeArea(_context: VerbContext, input: IntakeInput) {
  return { resource: { kind: 'area' as const, area: input.jdArea }, found: null };
}

export const fileIntakeVerb = gatedHandler({
  name: 'file_intake',
  hidden: () => refusal('not_permitted'),
  resource: intakeArea,
  run: async (context, input) => {
    const filing = {
      pageId: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      jdArea: input.jdArea,
      title: input.title,
      bodyMd: input.bodyMd,
      parentId: null,
      kind: input.kind,
      filedVia: 'mcp' as const,
      entity: input.entityPageId,
      topic: null,
    };
    const write = { traceId: context.traceId, at: context.at };
    const filed = await fileIntake(context.db, context.principal, filing, write);
    if (!filed.ok) {
      const entity = filed.reason === 'page_not_found' && input.entityPageId !== null;
      return refusal(filed.reason, entity ? { pageId: input.entityPageId } : {});
    }
    return { status: 'accepted', output: { pageId: filed.page.id, status: 'suggested' } };
  },
});
