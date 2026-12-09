import { and, asc, eq, gt, inArray, type SQL } from 'drizzle-orm';
import { jdAreaSchema, syncPageCommentSchema, type JdArea } from '@uw/contracts';
import { pageComments, pages } from '@uw/db/schema';
import { pageOf, type Keyed, type SyncReader, type SyncSource } from '../source.ts';
import { isoOf, uuidAfter, uuidKeys } from './keys.ts';
import { visiblePages } from './pages.ts';

type CommentRow = typeof pageComments.$inferSelect;

function synced(row: CommentRow, area: JdArea): Keyed<'page_comments'> {
  return {
    key: row.id,
    area,
    row: syncPageCommentSchema.parse({
      id: row.id,
      pageId: row.pageId,
      author: row.author,
      bodyMd: row.bodyMd,
      quote: row.quote,
      createdAt: isoOf(row.createdAt),
      resolvedAt: isoOf(row.resolvedAt),
    }),
  };
}

async function commentsWhere(
  reader: SyncReader,
  where: SQL | undefined,
  limit: number,
): Promise<Keyed<'page_comments'>[]> {
  const visible = visiblePages(reader);
  if (visible === null) return [];
  const rows = await reader.db
    .select({ comment: pageComments, area: pages.jdArea })
    .from(pageComments)
    .innerJoin(pages, eq(pages.id, pageComments.pageId))
    .where(and(visible, where))
    .orderBy(asc(pageComments.id))
    .limit(limit);
  return rows.map((row) => synced(row.comment, jdAreaSchema.parse(row.area)));
}

export const pageCommentsSource: SyncSource<'page_comments'> = {
  table: 'page_comments',
  eligibility: 'sync',
  scope: 'interest',
  read: async (reader, keys) => {
    const ids = uuidKeys(keys);
    if (ids.length === 0) return [];
    return commentsWhere(reader, inArray(pageComments.id, ids), ids.length);
  },
  boot: async (reader, { after, limit }) => {
    const from = uuidAfter(after);
    const rows = await commentsWhere(
      reader,
      from === null ? undefined : gt(pageComments.id, from),
      limit,
    );
    return pageOf(rows, limit);
  },
};
