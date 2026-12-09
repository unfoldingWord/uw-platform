import { raw } from 'hono/html';
import type { SyncPage } from '@uw/contracts';
import { formatInstant } from '@uw/core/dates';
import { ButtonLink } from '@uw/ui/components/button.tsx';
import { EmptyState } from '@uw/ui/components/empty-state.tsx';
import { FactList } from '@uw/ui/components/kanban-card.tsx';
import { reasonText } from '@uw/ui/components/text.ts';
import { DocumentShape } from '@uw/ui/shapes/document.tsx';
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

function Facts(props: { readonly page: SyncPage }) {
  const { page } = props;
  const facts = [
    { label: 'Area', value: page.jdArea },
    { label: 'Status', value: reasonText(page.status) },
    { label: 'Version', value: String(page.version) },
    { label: 'Updated', value: formatInstant(new Date(page.updatedAt)) },
  ];
  return <FactList facts={facts} roomy />;
}

export async function pageDocument(context: ScreenContext, page: SyncPage) {
  const comments = await context.store.listByIndex('page_comments_by_page', page.id);
  const edit = (
    <ButtonLink href={pageEditPath(page.id)} icon="pen">
      Edit offline
    </ButtonLink>
  );
  return (
    <DocumentShape
      head={{ title: page.title, eyebrow: page.jdArea, actions: edit }}
      rail={<Facts page={page} />}
    >
      <div data-page-body="">{raw(markdownHtml(page.bodyMd))}</div>
      <Comments context={context} comments={comments} />
      <CommentForm
        command="comment_page"
        endpoint={PAGES_ENDPOINT}
        target={{ name: 'pageId', id: page.id }}
      />
    </DocumentShape>
  );
}

export async function pageScreen(
  context: ScreenContext,
  params: ReadonlyMap<string, string>,
): Promise<Shown> {
  const page = await context.store.getRow('pages', params.get('id') ?? '');
  if (page === null) return missingScreen('This page is not on this device', offlinePaths.wiki);
  return {
    title: page.title,
    current: offlinePaths.wiki,
    crumbs: [{ label: 'Pages', href: offlinePaths.wiki }, { label: page.title }],
    body: await pageDocument(context, page),
  };
}
