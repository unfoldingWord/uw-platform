import type { Child } from 'hono/jsx';
import type { LearningKind } from '@uw/contracts';
import type { Executor } from '@uw/db/client';
import { ListRow, RowList } from '@uw/ui/components/list-row.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { learningLinks, type LearningLinks } from '../../pages/learning-links.ts';
import type { ScreenKernel } from './frame.tsx';
import { pageLink } from './page-shown.ts';
import { pageStatusWords } from './page-status.tsx';
import { pagePath } from './paths.ts';

type Shown = { readonly id: string; readonly type: string; readonly frontmatter: unknown };
type Linked = Extract<LearningLinks, { type: 'learning' }>['decisions'][number];

const kindWords: Readonly<Record<LearningKind, string>> = {
  lesson: 'Lesson',
  post_mortem: 'Post-mortem',
  audit_finding: 'Audit finding',
  pivot: 'Pivot',
};

function LinkedRows(props: {
  readonly label: string;
  readonly pages: readonly (Linked & { readonly kind?: LearningKind })[];
}) {
  return (
    <RowList label={props.label}>
      {props.pages.map((linked) => (
        <ListRow
          title={linked.title}
          href={pagePath(linked.id)}
          meta={[
            linked.kind === undefined ? null : kindWords[linked.kind],
            pageStatusWords(linked.status),
          ]
            .filter((words) => words !== null)
            .join(', ')}
        />
      ))}
    </RowList>
  );
}

function Linking(props: {
  readonly title: string;
  readonly empty: string;
  readonly pages: readonly (Linked & { readonly kind?: LearningKind })[];
}) {
  return (
    <Section title={props.title} attrs={{ 'data-learning-links': '' }}>
      {props.pages.length === 0 ? (
        <p class="m-0 text-sm text-text-3">{props.empty}</p>
      ) : (
        <LinkedRows label={props.title} pages={props.pages} />
      )}
    </Section>
  );
}

function Contradiction(props: { readonly older: readonly Linked[] }) {
  if (props.older.length === 0) return null;
  return (
    <div data-contradiction="">
      <Note>
        This learning contradicts an older learning that is not retired:{' '}
        {props.older.map((older, index) => (
          <>
            {index === 0 ? null : ', '}
            <a href={pagePath(older.id)} class={pageLink}>
              {older.title}
            </a>
          </>
        ))}
        . Retire the one that no longer holds.
      </Note>
    </div>
  );
}

function linksView(links: LearningLinks): Child {
  if (links.type === 'decision') {
    return (
      <Linking
        title="Learnings that modify this decision"
        empty="No learning modifies this decision yet."
        pages={links.learnings}
      />
    );
  }
  return (
    <>
      <Contradiction older={links.contradicted} />
      <Linking
        title="Decisions this learning modifies"
        empty="This learning modifies no decision."
        pages={links.decisions}
      />
    </>
  );
}

export async function learningParts(
  db: Executor,
  screen: ScreenKernel,
  page: Shown,
): Promise<Child> {
  const links = await learningLinks(db, screen.caller.actor, page, screen.at);
  return links === null ? null : linksView(links);
}
