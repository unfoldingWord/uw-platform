import type { Context } from 'hono';
import { intakeKindSchema, type IntakeKind } from '@uw/contracts';
import { formatDate } from '@uw/core/dates';
import { Badge } from '@uw/ui/components/badge.tsx';
import { ButtonLink } from '@uw/ui/components/button.tsx';
import { EmptyState } from '@uw/ui/components/empty-state.tsx';
import { HumanActionButton } from '@uw/ui/components/human-action.tsx';
import { ListRow, RowList } from '@uw/ui/components/list-row.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { SidePanel } from '@uw/ui/components/side-panel.tsx';
import { ListShape } from '@uw/ui/shapes/list.tsx';
import { titlesOf } from '../../comms/lists/entities.ts';
import { suggestedIntake, type IntakeLine } from '../../comms/lists/intake-queue.ts';
import type { AppEnv } from '../../deps.ts';
import { KindFilter } from '../parts/comms-filters.tsx';
import { administers, commsSpec, commsTabs } from '../parts/comms-tabs.ts';
import { filedViaWords, kindWords } from '../parts/comms-words.ts';
import { renderScreen, screenKernel, screenRefusal } from '../parts/frame.tsx';
import { pageLink } from '../parts/page-shown.ts';
import { areaLabel, pageNames } from '../parts/names.ts';
import { idParam } from '../parts/params.ts';
import { intakePath, pageConfirmPath, pageManagePath, pagePath } from '../parts/paths.ts';
import { namesOf, personIdOf } from '../parts/person.tsx';

type Names = Awaited<ReturnType<typeof namesOf>>;
type Shown = { readonly names: Names; readonly entities: ReadonlyMap<string, string> };

function filerOf(line: IntakeLine, names: Names): string {
  const id = personIdOf(line.filedBy);
  const name = id === null ? undefined : names.get(id)?.displayName;
  return name ?? (line.filedBy?.startsWith('agent:') === true ? 'An agent' : 'Someone');
}

function metaOf(line: IntakeLine, shown: Shown): string {
  const via = filedViaWords[line.intake.filedVia].toLowerCase();
  return `${filerOf(line, shown.names)} · ${via} · ${areaLabel(line.jdArea)} · ${formatDate(line.createdAt)}`;
}

function Rows(props: {
  readonly lines: readonly IntakeLine[];
  readonly shown: Shown;
  readonly peek: string | null;
}) {
  return (
    <RowList label="Intake">
      {props.lines.map((line) => (
        <ListRow
          title={line.title}
          href={`${intakePath()}?peek=${line.pageId}`}
          selected={props.peek === line.pageId}
          meta={metaOf(line, props.shown)}
          trail={<Badge tone="info">{kindWords[line.intake.kind]}</Badge>}
        />
      ))}
    </RowList>
  );
}

function Confirm(props: { readonly line: IntakeLine }) {
  const { line } = props;
  const refusal = line.writer ? null : 'not_permitted';
  return (
    <form
      method="post"
      action={pageConfirmPath(line.pageId)}
      class="flex flex-wrap items-center gap-2"
    >
      <input type="hidden" name="requestId" value={crypto.randomUUID()} />
      <input type="hidden" name="expectedVersion" value={String(line.version)} />
      <HumanActionButton
        itemId={line.pageId}
        label="Confirm"
        name="intent"
        value="confirm"
        disabledReason={refusal}
      />
      <ButtonLink href={pageManagePath(line.pageId)} variant="ghost">
        Retire
      </ButtonLink>
    </form>
  );
}

function Peek(props: { readonly line: IntakeLine | undefined; readonly shown: Shown }) {
  const { line, shown } = props;
  if (line === undefined) return null;
  const entity = line.intake.entity === null ? undefined : shown.entities.get(line.intake.entity);
  return (
    <SidePanel
      id={line.pageId}
      title={line.title}
      reference={kindWords[line.intake.kind]}
      closeHref={intakePath()}
      openHref={pagePath(line.pageId)}
    >
      <p class="m-0">{line.bodyMd === '' ? 'No detail given.' : line.bodyMd}</p>
      <p class="m-0 text-sm text-text-3">
        {entity === undefined || line.intake.entity === null ? (
          'Not linked to anything'
        ) : (
          <>
            Linked to{' '}
            <a href={pagePath(line.intake.entity)} class={pageLink}>
              {entity}
            </a>
          </>
        )}
      </p>
      <p class="m-0 text-sm text-text-3">
        {line.intake.topic === null
          ? filedViaWords[line.intake.filedVia]
          : `${filedViaWords[line.intake.filedVia]}, topic ${line.intake.topic}`}
      </p>
      <Confirm line={line} />
      <Note>{`Confirming makes it an active intake page in ${line.jdArea}. Retiring keeps it, out of the way.`}</Note>
    </SidePanel>
  );
}

function kindOf(raw: string | undefined): IntakeKind | null {
  const parsed = intakeKindSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export async function intakeScreen(c: Context<AppEnv>): Promise<Response> {
  const screen = screenKernel(c);
  const database = c.get('database');
  if (screen === null || database === null) return screenRefusal(c);
  const { actor } = screen.caller;
  const kind = kindOf(c.req.query('kind'));
  const lines = await suggestedIntake(database.db, actor, kind, screen.at);
  const entityIds = lines.flatMap((line) =>
    line.intake.entity === null ? [] : [line.intake.entity],
  );
  const shown: Shown = {
    names: await namesOf(
      database.db,
      lines.map((line) => line.filedBy),
    ),
    entities: await titlesOf(database.db, actor, entityIds, screen.at),
  };
  const peek = idParam(c.req.query('peek'));
  const opened = peek === null ? undefined : lines.find((line) => line.pageId === peek);
  return renderScreen(
    c,
    commsSpec(pageNames.intake, intakePath(), commsTabs('intake', administers(actor, screen.at))),
    <ListShape
      head={{
        eyebrow: pageNames.meetings,
        title: pageNames.intake,
        lede: 'Requests and ideas waiting for a person. Anyone with edit on an area can file from chat in a linked topic.',
      }}
      filters={<KindFilter kind={kind} />}
      peek={opened === undefined ? undefined : <Peek line={opened} shown={shown} />}
    >
      {lines.length === 0 ? (
        <EmptyState
          title="Nothing waits in intake."
          text="A request or idea filed from chat, the web or an agent waits here until a person confirms it."
        />
      ) : (
        <Rows lines={lines} shown={shown} peek={opened === undefined ? null : peek} />
      )}
    </ListShape>,
  );
}
