import { pageNow, type PageNow } from '@uw/sync-client/page-text';
import type { RowOf } from '@uw/sync-client/store';
import { Button, ButtonLink } from '@uw/ui/components/button.tsx';
import { OfflineCommandForm } from '@uw/ui/components/command-form.tsx';
import { TextAreaField, TextField } from '@uw/ui/components/field.tsx';
import { EmptyState } from '@uw/ui/components/empty-state.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { DocumentShape } from '@uw/ui/shapes/document.tsx';
import { FormActions, FormShape } from '@uw/ui/shapes/form.tsx';
import { changeableHere } from '../offline-eligible.ts';
import type { ScreenContext, Shown } from './context.ts';
import { missingScreen } from './page.tsx';
import { offlinePaths, PAGES_ENDPOINT, pageEditPath, pagePath } from './paths.ts';

function pageEditBody(page: RowOf<'pages'>, now: PageNow) {
  return (
    <FormShape
      head={{
        title: `Edit ${now.title}`,
        lede: 'Saved on this device and sent when you are back online.',
      }}
    >
      <Note>Offline, a page is edited as plain markdown. The live editor needs a connection.</Note>
      <OfflineCommandForm
        command="update_page"
        endpoint={PAGES_ENDPOINT}
        scope={page.id}
        go={pagePath(page.id)}
      >
        <input type="hidden" name="pageId" value={page.id} />
        <input type="hidden" name="base" value={JSON.stringify(now.base)} />
        <TextField
          name="title"
          label="Title"
          scope={page.id}
          value={now.title}
          maxLength={200}
          required
        />
        <TextAreaField
          name="bodyMd"
          label="Body"
          scope={page.id}
          value={now.bodyMd}
          maxLength={1_000_000}
          rows={20}
        />
        <FormActions>
          <ButtonLink href={pagePath(page.id)}>Cancel</ButtonLink>
          <Button type="submit" variant="primary">
            Save on this device
          </Button>
        </FormActions>
      </OfflineCommandForm>
    </FormShape>
  );
}

function platformEdit() {
  return (
    <DocumentShape head={{ title: 'Edit On The Full Platform' }}>
      <EmptyState
        title="This page is changed on the full platform"
        text="It is kept on this device to read."
      />
    </DocumentShape>
  );
}

export async function pageEditScreen(
  context: ScreenContext,
  params: ReadonlyMap<string, string>,
): Promise<Shown> {
  const page = await context.store.getRow('pages', params.get('id') ?? '');
  if (page === null) return missingScreen('This page is not on this device', offlinePaths.wiki);
  const now = await pageNow(context.store, page);
  const changeable = changeableHere(context.held, page.jdArea);
  const body = changeable ? pageEditBody(page, now) : platformEdit();
  const crumbs = [
    { label: 'Pages', href: offlinePaths.wiki },
    { label: now.title, href: pagePath(page.id) },
    { label: 'Edit' },
  ];
  return { title: `Edit ${now.title}`, current: pageEditPath(page.id), crumbs, body };
}
