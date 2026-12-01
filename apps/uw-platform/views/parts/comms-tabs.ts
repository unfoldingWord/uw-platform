import type { Principal } from '@uw/contracts';
import { adminAreas } from '@uw/core/acl';
import type { Crumb, Tab } from '@uw/ui/components/top-bar.tsx';
import { moduleCodes, pageNames } from './names.ts';
import {
  commsChannelsPath,
  commsSettingsPath,
  intakePath,
  meetingLinksPath,
  meetingsPath,
  suggestedTasksPath,
} from './paths.ts';

export type CommsTab = 'meetings' | 'links' | 'suggested' | 'intake' | 'channels' | 'settings';

export type CommsCounts = { readonly links: number; readonly suggested: number };

const noCounts: CommsCounts = { links: 0, suggested: 0 };

export function administers(actor: Principal, at: Date): boolean {
  const areas = adminAreas(actor, at);
  return areas.kind === 'all' || areas.areas.length > 0;
}

function counted(count: number) {
  return count === 0 ? {} : { count };
}

export function commsTabs(
  current: CommsTab,
  admin: boolean,
  counts: CommsCounts = noCounts,
): readonly Tab[] {
  const tabs: Tab[] = [
    { label: pageNames.meetings, href: meetingsPath(), current: current === 'meetings' },
    {
      label: pageNames.meetingLinks,
      href: meetingLinksPath(),
      current: current === 'links',
      ...counted(counts.links),
    },
    {
      label: pageNames.suggestedTasks,
      href: suggestedTasksPath(),
      current: current === 'suggested',
      ...counted(counts.suggested),
    },
    { label: pageNames.intake, href: intakePath(), current: current === 'intake' },
  ];
  if (!admin) return tabs;
  return [
    ...tabs,
    { label: pageNames.commsChannels, href: commsChannelsPath(), current: current === 'channels' },
    { label: pageNames.commsSettings, href: commsSettingsPath(), current: current === 'settings' },
  ];
}

function commsCrumbs(last: string | null): readonly Crumb[] {
  if (last === null) return [{ label: pageNames.meetings }];
  return [{ label: pageNames.meetings, href: meetingsPath() }, { label: last }];
}

export function commsSpec(
  title: string,
  current: string,
  tabs: readonly Tab[],
): {
  readonly title: string;
  readonly current: string;
  readonly code: string;
  readonly crumbs: readonly Crumb[];
  readonly tabs: readonly Tab[];
} {
  const last = title === pageNames.meetings ? null : title;
  return { title, current, code: moduleCodes.meetings, crumbs: commsCrumbs(last), tabs };
}
