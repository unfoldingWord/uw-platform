import { updatePageCommandSchema, type SyncPage } from '@uw/contracts';
import { accepted, refused, type Answer } from './server.ts';

export type PagesPlatform = {
  readonly pages: Map<string, SyncPage>;
  down: boolean;
  readonly route: (path: string, body: unknown) => Answer;
};

function requestIdOf(body: unknown): string {
  return String(new Map(Object.entries(body as object)).get('requestId'));
}

function updated(pages: Map<string, SyncPage>, body: unknown): SyncPage | null {
  const command = updatePageCommandSchema.parse(body);
  const current = pages.get(command.pageId);
  if (current === undefined || current.version !== command.expectedVersion) return null;
  return { ...current, title: command.title, bodyMd: command.bodyMd, version: current.version + 1 };
}

export function pagesPlatform(...rows: SyncPage[]): PagesPlatform {
  const pages = new Map(rows.map((row) => [row.id, row]));
  const committed = new Set<string>();
  const platform: PagesPlatform = {
    pages,
    down: false,
    route: (_path, body) => {
      if (platform.down) return 'network';
      const requestId = requestIdOf(body);
      if (committed.has(requestId)) return accepted(requestId);
      const next = updated(pages, body);
      if (next === null) return refused('stale_version');
      pages.set(next.id, next);
      committed.add(requestId);
      return accepted(requestId);
    },
  };
  return platform;
}
