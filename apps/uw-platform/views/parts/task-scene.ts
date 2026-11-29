import {
  isWritableProperty,
  type CollectionRow,
  type PropertyDefinition,
  type TaskFile,
} from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Executor } from '@uw/db/client';
import { allCollections, type StoredCollection } from '../../collections/definitions.ts';
import { personIdsIn, valueOf } from '../../collections/display.ts';
import { renderMarkdown } from '../../markdown/render.ts';
import { activePeople } from '../../people/directory.ts';
import { descriptionRevision } from '../../tasks/check-item.ts';
import { checklistItems, checklistOf, tickable, type Checklist } from '../../tasks/checklist.ts';
import { taskCommentsOf } from '../../tasks/comments.ts';
import { filesOfTask } from '../../tasks/files.ts';
import { areaChoices } from './area-choices.ts';
import type { Choice } from './collection-edit.tsx';
import type { ScreenKernel } from './frame.tsx';
import {
  namesOf,
  personChipsFor,
  shownIdentity,
  type PersonChips,
  type Someone,
} from './person.tsx';
import { relationChoices, type Finding, type Found } from './relation-picker.tsx';

type ShownComment = {
  readonly id: string;
  readonly when: Date;
  readonly who: Someone;
  readonly html: string;
};

export type TaskScene = {
  readonly stored: StoredCollection;
  readonly row: CollectionRow;
  readonly personChips: PersonChips;
  readonly people: readonly Choice[];
  readonly areas: readonly Choice[];
  readonly found: ReadonlyMap<string, Found>;
  readonly finding: Finding;
  readonly writable: boolean;
  readonly description: string;
  readonly descriptionHtml: string;
  readonly checklist: Checklist;
  readonly tickable: boolean;
  readonly revision: string;
  readonly comments: readonly ShownComment[];
  readonly earlierComments: string | null;
  readonly commentsBefore: string | null;
  readonly files: readonly TaskFile[];
};

const CHECKBOX = /<input type="checkbox"/g;

function attribute(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

function boxesIn(html: string): number {
  return html.match(CHECKBOX)?.length ?? 0;
}

function numberedChecks(html: string, labels: readonly string[], numbered: boolean): string {
  let item = -1;
  return html.replace(CHECKBOX, () => {
    item += 1;
    const label = labels.at(item) ?? `Checklist item ${String(item + 1)}`;
    const index = numbered ? ` data-task-item="${String(item)}"` : '';
    return `<input type="checkbox"${index} aria-label="${attribute(label)}"`;
  });
}

function describedOf(description: string) {
  const html = renderMarkdown(description).html;
  const ticks = tickable(description, boxesIn(html));
  return {
    descriptionHtml: numberedChecks(html, checklistItems(description), ticks),
    checklist: checklistOf(description),
    tickable: ticks,
  };
}

export function textOf(row: CollectionRow, key: string): string {
  const value = valueOf(row, key);
  return typeof value === 'string' ? value : '';
}

export function propertyNamed(scene: TaskScene, key: string): PropertyDefinition | undefined {
  return scene.stored.definition.properties.find((property) => property.key === key);
}

export function mayChange(scene: TaskScene, property: PropertyDefinition | undefined): boolean {
  return property !== undefined && scene.writable && isWritableProperty(property);
}

async function commentsShown(
  db: Executor,
  screen: ScreenKernel,
  taskId: string,
  before: string | null,
) {
  const reader = { actor: screen.caller.actor, at: screen.at };
  const page = await taskCommentsOf(db, reader, taskId, before);
  const names = await namesOf(
    db,
    page.comments.map((comment) => comment.author),
  );
  return {
    comments: page.comments.map((comment) => ({
      id: comment.id,
      when: new Date(comment.createdAt),
      who: shownIdentity(comment.author, names, (author) => author),
      html: renderMarkdown(comment.bodyMd).html,
    })),
    earlierComments: page.earlier,
    commentsBefore: before,
  };
}

async function choicesOf(
  db: Executor,
  screen: ScreenKernel,
  stored: StoredCollection,
  finding: Finding,
) {
  const collections = new Map((await allCollections(db)).map((s) => [s.definition.key, s]));
  const reach = { db, actor: screen.caller.actor, at: screen.at, all: collections };
  return relationChoices(reach, stored, finding);
}

export async function taskScene(
  db: Executor,
  screen: ScreenKernel,
  loaded: {
    readonly stored: StoredCollection;
    readonly row: CollectionRow;
    readonly finding: Finding;
    readonly commentsBefore: string | null;
  },
): Promise<TaskScene> {
  const { stored, row, finding } = loaded;
  const { actor } = screen.caller;
  const reading = { reader: actor, at: screen.at };
  const description = textOf(row, 'description');
  return {
    stored,
    row,
    personChips: await personChipsFor(
      db,
      reading,
      personIdsIn([row], stored.definition.properties),
    ),
    people: (await activePeople(db)).map((p) => ({ value: p.personId, label: p.email })),
    areas: areaChoices(actor, screen.at),
    found: await choicesOf(db, screen, stored, finding),
    finding,
    writable:
      row.jdArea !== null && can(actor, 'write', { kind: 'area', area: row.jdArea }, screen.at),
    description,
    ...describedOf(description),
    revision: await descriptionRevision(description),
    ...(await commentsShown(db, screen, row.id, loaded.commentsBefore)),
    files: await filesOfTask(db, { actor, at: screen.at }, row.id),
  };
}
