import {
  areaOfCategory,
  isCollectionPageType,
  pageTypeRegistry,
  type PageTypeDefinition,
  type SyncCategory,
} from '@uw/contracts';
import { Button, ButtonLink } from '@uw/ui/components/button.tsx';
import { OfflineCommandForm } from '@uw/ui/components/command-form.tsx';
import { EmptyState } from '@uw/ui/components/empty-state.tsx';
import { SelectField, TextAreaField, TextField } from '@uw/ui/components/field.tsx';
import { reasonText } from '@uw/ui/components/text.ts';
import { FormActions, FormShape } from '@uw/ui/shapes/form.tsx';
import type { ScreenContext, Shown } from './context.ts';
import { offlinePaths, PAGES_ENDPOINT } from './paths.ts';

const WIKI_TYPE = 'knowledge';
const WRITTEN_BY_ITS_PERSON = 'profile';
const SCOPE = 'offline-new-page';

function offlineCreatable([type, definition]: readonly [string, PageTypeDefinition]): boolean {
  if (definition.offlineEligibility !== 'sync' || isCollectionPageType(type)) return false;
  if (type === WRITTEN_BY_ITS_PERSON || definition.bodyProblems !== undefined) return false;
  return type === WIKI_TYPE || definition.frontmatter.safeParse({}).success;
}

function offlinePageTypes(): readonly string[] {
  return Object.entries(pageTypeRegistry)
    .filter(offlineCreatable)
    .map(([type]) => type);
}

async function heldCategories(context: ScreenContext): Promise<readonly SyncCategory[]> {
  const held = new Set<string>(context.held);
  const categories = await context.store.listRows('jd_categories');
  return categories
    .filter((category) => held.has(areaOfCategory(category.code)))
    .sort((left, right) => left.code.localeCompare(right.code));
}

function Fields(props: { readonly categories: readonly SyncCategory[] }) {
  const categories = props.categories.map((category) => ({
    value: category.code,
    label: `${category.code} ${category.name}`,
  }));
  const types = offlinePageTypes().map((type) => ({ value: type, label: reasonText(type) }));
  return (
    <>
      <SelectField name="category" label="Category" scope={SCOPE} choices={categories} />
      <SelectField name="type" label="Type" scope={SCOPE} choices={types} selected={WIKI_TYPE} />
      <TextField name="title" label="Title" scope={SCOPE} maxLength={200} required />
      <TextAreaField name="bodyMd" label="Body" scope={SCOPE} maxLength={1_000_000} rows={14} />
    </>
  );
}

function NewPageForm(props: { readonly categories: readonly SyncCategory[] }) {
  return (
    <OfflineCommandForm
      command="create_page"
      endpoint={PAGES_ENDPOINT}
      scope={SCOPE}
      go={offlinePaths.reconnect}
    >
      <Fields categories={props.categories} />
      <FormActions>
        <ButtonLink href={offlinePaths.wiki}>Cancel</ButtonLink>
        <Button type="submit" variant="primary">
          Save on this device
        </Button>
      </FormActions>
    </OfflineCommandForm>
  );
}

export async function newPageScreen(context: ScreenContext): Promise<Shown> {
  const categories = await heldCategories(context);
  const lede = 'It is saved as a draft on this device and sent when you are back online.';
  const body = (
    <FormShape head={{ title: 'New Page', lede }}>
      {categories.length === 0 ? (
        <EmptyState
          title="No category to file a page in"
          text="A new page goes in a category of an area this device holds."
        />
      ) : (
        <NewPageForm categories={categories} />
      )}
    </FormShape>
  );
  const crumbs = [{ label: 'Pages', href: offlinePaths.wiki }, { label: 'New Page' }];
  return { title: 'New Page', current: offlinePaths.newPage, crumbs, body };
}
