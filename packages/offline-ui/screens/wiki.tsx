import type { SyncPage } from '@uw/contracts';
import { ListRow, RowList } from '@uw/ui/components/list-row.tsx';
import { EmptyState } from '@uw/ui/components/empty-state.tsx';
import { Section, SubHeading } from '@uw/ui/components/section.tsx';
import { reasonText } from '@uw/ui/components/text.ts';
import { ListShape } from '@uw/ui/shapes/list.tsx';
import type { ScreenContext, Shown } from './context.ts';
import { offlinePaths, pagePath } from './paths.ts';

const NO_CATEGORY = 'No category';

function categoryOf(page: SyncPage): string {
  const code = new Map(Object.entries(page.frontmatter)).get('jd_category');
  return typeof code === 'string' ? code : '';
}

function grouped<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return new Map([...groups].sort(([left], [right]) => left.localeCompare(right)));
}

function PageRows(props: { readonly label: string; readonly pages: readonly SyncPage[] }) {
  const sorted = [...props.pages].sort((left, right) => left.title.localeCompare(right.title));
  return (
    <RowList label={props.label}>
      {sorted.map((page) => (
        <ListRow title={page.title} href={pagePath(page.id)} meta={reasonText(page.status)} />
      ))}
    </RowList>
  );
}

function Area(props: {
  readonly area: string;
  readonly pages: readonly SyncPage[];
  readonly names: ReadonlyMap<string, string>;
}) {
  return (
    <Section title={props.area}>
      {[...grouped(props.pages, categoryOf)].map(([code, pages]) => {
        const name = code === '' ? NO_CATEGORY : (props.names.get(code) ?? code);
        return (
          <>
            <SubHeading title={name} />
            <PageRows label={name} pages={pages} />
          </>
        );
      })}
    </Section>
  );
}

export async function wikiScreen(context: ScreenContext): Promise<Shown> {
  const pages = (await context.store.listRows('pages')).filter(
    (page) => page.collectionId === null,
  );
  const categories = await context.store.listRows('jd_categories');
  const names = new Map(categories.map((category) => [category.code, category.name]));
  const areas = grouped(pages, (page) => page.jdArea);
  const body = (
    <ListShape head={{ title: 'Pages', lede: 'The pages held on this device, by area.' }}>
      {areas.size === 0 ? (
        <EmptyState title="No pages on this device" text="Pages you open online are kept here." />
      ) : (
        [...areas].map(([area, held]) => <Area area={area} pages={held} names={names} />)
      )}
    </ListShape>
  );
  return { title: 'Pages', current: offlinePaths.wiki, crumbs: [{ label: 'Pages' }], body };
}
