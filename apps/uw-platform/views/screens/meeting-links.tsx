import type { Context } from 'hono';
import { formatDate } from '@uw/core/dates';
import { Badge } from '@uw/ui/components/badge.tsx';
import { Button, ButtonLink } from '@uw/ui/components/button.tsx';
import { PlatformCommandForm } from '@uw/ui/components/command-form.tsx';
import { EmptyState } from '@uw/ui/components/empty-state.tsx';
import { EvidenceLabel } from '@uw/ui/components/evidence-label.tsx';
import { HumanActionButton } from '@uw/ui/components/human-action.tsx';
import { ListRow, RowList } from '@uw/ui/components/list-row.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { SidePanel } from '@uw/ui/components/side-panel.tsx';
import { ListShape } from '@uw/ui/shapes/list.tsx';
import { pendingLinks, type PendingLink } from '../../comms/lists/link-queue.ts';
import type { AppEnv } from '../../deps.ts';
import { administers, commsSpec, commsTabs } from '../parts/comms-tabs.ts';
import { likelihoodWords, percentOf } from '../parts/comms-words.ts';
import { renderScreen, screenKernel, screenRefusal } from '../parts/frame.tsx';
import { pageLink } from '../parts/page-shown.ts';
import { areaLabel, pageNames } from '../parts/names.ts';
import { idParam } from '../parts/params.ts';
import { commsCommandsPath, meetingLinksPath, meetingsPath, pagePath } from '../parts/paths.ts';
import { namesOf, personIdOf } from '../parts/person.tsx';

const COMMAND = 'decide_link_suggestion';
type Names = Awaited<ReturnType<typeof namesOf>>;

function proposerWords(link: PendingLink, names: Names): string {
  if (link.engine !== null) return 'Proposed by a model run';
  if (link.proposedBy.startsWith('agent:')) return 'Proposed by an agent';
  const id = personIdOf(link.proposedBy);
  const person = id === null ? undefined : names.get(id);
  return `Proposed by ${person?.displayName ?? 'a person'}`;
}

function Rows(props: {
  readonly links: readonly PendingLink[];
  readonly names: Names;
  readonly peek: string | null;
}) {
  return (
    <RowList label="Proposed links">
      {props.links.map((link) => (
        <ListRow
          title={`${link.meetingTitle} → ${link.entityTitle}`}
          href={`${meetingLinksPath()}?peek=${link.suggestionId}`}
          selected={props.peek === link.suggestionId}
          meta={`${proposerWords(link, props.names)} · ${formatDate(link.startsAt)}`}
          trail={
            <Badge tone="info">{`${likelihoodWords(link.confidenceBp)} · ${percentOf(link.confidenceBp)}`}</Badge>
          }
        />
      ))}
    </RowList>
  );
}

function Decide(props: { readonly link: PendingLink; readonly decision: 'accept' | 'reject' }) {
  const { link, decision } = props;
  const scope = `${link.suggestionId}-${decision}`;
  const refusal = link.writer ? null : 'not_permitted';
  return (
    <PlatformCommandForm endpoint={commsCommandsPath()} command={COMMAND} scope={scope} inline>
      <input type="hidden" name="suggestionId" value={link.suggestionId} />
      <input type="hidden" name="decision" value={decision} />
      {decision === 'accept' ? (
        <HumanActionButton
          itemId={scope}
          label="Accept"
          name="command"
          value={COMMAND}
          disabledReason={refusal}
        />
      ) : (
        <Button type="submit" label="Reject" reasonId={`${scope}-reason`} disabledReason={refusal}>
          Reject
        </Button>
      )}
    </PlatformCommandForm>
  );
}

function Peek(props: { readonly link: PendingLink | undefined; readonly names: Names }) {
  const { link } = props;
  if (link === undefined) return null;
  return (
    <SidePanel
      id={link.suggestionId}
      title="Proposed link"
      closeHref={meetingLinksPath()}
      openHref={pagePath(link.meetingPageId)}
    >
      <p class="m-0 text-sm text-text-3">{`${link.meetingTitle} · ${formatDate(link.startsAt)} · ${areaLabel(link.meetingArea)}`}</p>
      <p class="m-0">
        Would belong to{' '}
        <a href={pagePath(link.entityPageId)} class={pageLink}>
          {link.entityTitle}
        </a>
      </p>
      <p class="m-0 flex flex-wrap items-center gap-2 text-sm text-text-3">
        <EvidenceLabel label="inferred" />
        {link.engine === null ? proposerWords(link, props.names) : 'Written by a model'}
      </p>
      <p class="m-0">{link.why}</p>
      <p class="m-0 text-sm text-text-3">{`Confidence ${percentOf(link.confidenceBp)}`}</p>
      <Decide link={link} decision="accept" />
      <Decide link={link} decision="reject" />
      {link.writer ? null : (
        <Note>{`You need edit on ${link.meetingArea} to decide this link.`}</Note>
      )}
    </SidePanel>
  );
}

export async function meetingLinksScreen(c: Context<AppEnv>): Promise<Response> {
  const screen = screenKernel(c);
  const database = c.get('database');
  if (screen === null || database === null) return screenRefusal(c);
  const { actor } = screen.caller;
  const links = await pendingLinks(database.db, actor, screen.at);
  const names = await namesOf(
    database.db,
    links.map((link) => link.proposedBy),
  );
  const peek = idParam(c.req.query('peek'));
  const opened = peek === null ? undefined : links.find((link) => link.suggestionId === peek);
  const tabs = commsTabs('links', administers(actor, screen.at), {
    links: links.length,
    suggested: 0,
  });
  return renderScreen(
    c,
    commsSpec(pageNames.meetingLinks, meetingLinksPath(), tabs),
    <ListShape
      head={{
        eyebrow: pageNames.meetings,
        title: pageNames.meetingLinks,
        lede: 'Links a person needs to decide. Sure links, 85% or more, are applied on their own with the reason on the meeting and an Undo. Links under 50% are dropped.',
      }}
      peek={opened === undefined ? undefined : <Peek link={opened} names={names} />}
    >
      {links.length === 0 ? (
        <EmptyState
          title="Nothing to review."
          text="Sure links are applied on their own, with the reason on the meeting."
          action={
            <ButtonLink href={meetingsPath()} variant="ghost">
              Back to meetings
            </ButtonLink>
          }
        />
      ) : (
        <Rows links={links} names={names} peek={opened === undefined ? null : peek} />
      )}
    </ListShape>,
  );
}
