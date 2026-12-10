import { raw } from 'hono/html';
import type { SyncPage } from '@uw/contracts';
import { formatLocalInstant } from '@uw/core/dates';
import { pageNow, type PageNow } from '@uw/sync-client/page-text';
import { ButtonLink } from '@uw/ui/components/button.tsx';
import { EmptyState } from '@uw/ui/components/empty-state.tsx';
import { FactList } from '@uw/ui/components/kanban-card.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { reasonText } from '@uw/ui/components/text.ts';
import { DocumentShape } from '@uw/ui/shapes/document.tsx';
import { changeableHere } from '../offline-eligible.ts';
import { CommentForm, Comments } from './comments.tsx';
import type { ScreenContext, Shown } from './context.ts';
import { markdownHtml } from './markdown.ts';
import { offlinePaths, PAGES_ENDPOINT, pageEditPath } from './paths.ts';

export function missingScreen(title: string, current: string): Shown {
  const body = (
    <DocumentShape head={{ title: 'Not On This Device' }}>
      <EmptyState title={title} text="It opens again when you are back online." />
    </DocumentShape>
  );
  return { title: 'Not On This Device', current, crumbs: [{ label: 'Not On This Device' }], body };
}

function Facts(props: { readonly page: SyncPage; readonly context: ScreenContext }) {
  const { page, context } = props;
  const facts = [
    { label: 'Area', value: page.jdArea },
    { label: 'Status', value: reasonText(page.status) },
    { label: 'Version', value: String(page.version) },
    { label: 'Updated', value: formatLocalInstant(new Date(page.updatedAt), context.clock) },
  ];
  return <FactList facts={facts} roomy />;
}

export function ReadOnlyNote() {
  return (
    <Note tone="held">
      This is kept on this device to read. Changes to it are made on the full platform.
    </Note>
  );
}

function EditLink(props: { readonly page: SyncPage; readonly changeable: boolean }) {
  return (
    <ButtonLink href={pageEditPath(props.page.id)} icon="pen">
      {props.changeable ? 'Edit offline' : 'Edit on the full platform'}
    </ButtonLink>
  );
}

function ChangeNote(props: { readonly now: PageNow }) {
  if (props.now.held) {
    return <Note tone="held">Your change was not sent. It waits for you in Reconnect Review.</Note>;
  }
  if (!props.now.waiting) return null;
  return <Note>Your change is saved on this device. It is sent when you are back online.</Note>;
}

export async function pageDocument(context: ScreenContext, row: SyncPage) {
  const now = await pageNow(context.store, row);
  const page = { ...row, title: now.title, bodyMd: now.bodyMd };
  const comments = await context.store.listByIndex('page_comments_by_page', page.id);
  const changeable = changeableHere(context.held, page.jdArea);
  return (
    <DocumentShape
      head={{
        title: page.title,
        eyebrow: page.jdArea,
        actions: <EditLink page={page} changeable={changeable} />,
      }}
      rail={<Facts page={page} context={context} />}
    >
      <ChangeNote now={now} />
      <div data-page-body="">{raw(markdownHtml(page.bodyMd))}</div>
      <Comments context={context} comments={comments} />
      {changeable ? (
        <CommentForm
          command="comment_page"
          endpoint={PAGES_ENDPOINT}
          target={{ name: 'pageId', id: page.id }}
        />
      ) : (
        <ReadOnlyNote />
      )}
    </DocumentShape>
  );
}

export async function pageScreen(
  context: ScreenContext,
  params: ReadonlyMap<string, string>,
): Promise<Shown> {
  const page = await context.store.getRow('pages', params.get('id') ?? '');
  if (page === null) return missingScreen('This page is not on this device', offlinePaths.wiki);
  const { title } = await pageNow(context.store, page);
  return {
    title,
    current: offlinePaths.wiki,
    crumbs: [{ label: 'Pages', href: offlinePaths.wiki }, { label: title }],
    body: await pageDocument(context, page),
  };
}
