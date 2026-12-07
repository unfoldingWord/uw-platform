import { z } from 'zod';
import {
  createPageCommandSchema,
  intakeFiledViaSchema,
  intakeKindSchema,
  jdAreaSchema,
  pageTopicSchema,
} from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import { slugFor } from './copy.ts';
import { createPageAs, readPage, type PageRefusal, type PageResult } from './store.ts';

const INTAKE = 'intake';

const intakeFilingSchema = z.strictObject({
  pageId: z.uuid(),
  requestId: z.uuid(),
  jdArea: jdAreaSchema,
  title: z.string(),
  bodyMd: z.string(),
  parentId: z.uuid().nullable(),
  kind: intakeKindSchema,
  filedVia: intakeFiledViaSchema,
  entity: z.uuid().nullable(),
  topic: pageTopicSchema.nullable(),
});

export type IntakeFiling = z.infer<typeof intakeFilingSchema>;

type Write = { readonly traceId: string; readonly at: Date };

function commandOf(filing: IntakeFiling) {
  return createPageCommandSchema.safeParse({
    command: 'create_page',
    requestId: filing.requestId,
    pageId: filing.pageId,
    type: INTAKE,
    jdArea: filing.jdArea,
    slug: slugFor(filing.title, filing.pageId),
    title: filing.title,
    parentId: filing.parentId,
    frontmatter: {
      kind: filing.kind,
      filedVia: filing.filedVia,
      entity: filing.entity,
      topic: filing.topic,
    },
    bodyMd: filing.bodyMd,
    status: 'suggested',
  });
}

export async function fileIntake(
  db: Database,
  actor: Principal,
  raw: IntakeFiling,
  write: Write,
): Promise<PageResult | PageRefusal> {
  const filing = intakeFilingSchema.safeParse(raw);
  const command = filing.success ? commandOf(filing.data) : null;
  if (!filing.success || !command?.success) return { ok: false, reason: 'invalid_value' };
  const { entity } = filing.data;
  if (entity !== null && (await readPage(db, actor, entity, write.at)) === null) {
    return { ok: false, reason: 'page_not_found' };
  }
  return createPageAs(db, actor, command.data, { ...write, writer: null });
}
