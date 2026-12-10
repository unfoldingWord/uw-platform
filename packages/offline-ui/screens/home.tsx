import { syncStatus } from '@uw/sync-client/status';
import { Kpi } from '@uw/ui/components/kpi.tsx';
import { ListRow, RowList } from '@uw/ui/components/list-row.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { OverviewShape } from '@uw/ui/shapes/overview.tsx';
import { statusLine } from '../status-words.ts';
import type { ScreenContext, Shown } from './context.ts';
import { offlinePaths } from './paths.ts';

const offlineLinks = [
  { title: 'Pages', href: offlinePaths.wiki, meta: 'Pages from the areas you work in' },
  { title: 'Tasks', href: offlinePaths.tasks, meta: 'Every task on this device' },
  { title: 'Collections', href: offlinePaths.collections, meta: 'Every row, without saved views' },
  { title: 'New page', href: offlinePaths.newPage, meta: 'Saved here and sent when you connect' },
  { title: 'New task', href: offlinePaths.newTask, meta: 'Saved here and sent when you connect' },
  { title: 'Reconnect review', href: offlinePaths.reconnect, meta: 'What was sent and what waits' },
] as const;

export function OfflineLinks() {
  return (
    <RowList label="On this device">
      {offlineLinks.map((link) => (
        <ListRow title={link.title} href={link.href} meta={link.meta} />
      ))}
    </RowList>
  );
}

async function figures(context: ScreenContext) {
  const { store } = context;
  const outbox = await store.listOutbox();
  const waiting = outbox.filter((entry) => entry.state === 'waiting' || entry.state === 'sending');
  return [
    { label: 'Pages', value: (await store.listRows('pages')).length },
    { label: 'Tasks', value: (await store.listRows('tasks')).length },
    { label: 'Collections', value: (await store.listRows('collections')).length },
    { label: 'Waiting to send', value: waiting.length },
  ];
}

function HeldAreas(props: { readonly held: readonly string[] }) {
  if (props.held.length === 0) {
    return <Note tone="held">No areas are held on this device yet.</Note>;
  }
  return (
    <RowList label="Held areas">
      {props.held.map((area) => (
        <ListRow title={area} />
      ))}
    </RowList>
  );
}

export async function homeScreen(context: ScreenContext): Promise<Shown> {
  const outbox = await context.store.listOutbox();
  const status = syncStatus({
    meta: context.meta,
    outbox,
    now: context.now,
    syncing: false,
    online: false,
    erased: context.erased,
    refused: null,
    updateNeeded: false,
  });
  const counts = await figures(context);
  const body = (
    <OverviewShape
      head={{ title: 'On This Device', lede: statusLine(status) }}
      figures={counts.map((figure) => (
        <Kpi label={figure.label} value={String(figure.value)} />
      ))}
    >
      <Note>
        Some screens need a connection. What you used recently is kept here, and your changes are
        sent when you are back online.
      </Note>
      <Section title="Held areas">
        <HeldAreas held={context.held} />
      </Section>
      <Section title="Available offline">
        <OfflineLinks />
      </Section>
    </OverviewShape>
  );
  return { title: 'On This Device', current: offlinePaths.home, crumbs: [], body };
}
