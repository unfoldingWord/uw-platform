import type { Context } from 'hono';
import type { CollectionRow } from '@uw/contracts';
import { DocumentTitle } from '@uw/ui/components/page-head.tsx';
import { SidePanel } from '@uw/ui/components/side-panel.tsx';
import { DocumentShape } from '@uw/ui/shapes/document.tsx';
import type { AppEnv } from '../../deps.ts';
import type { StoredCollection } from '../../collections/definitions.ts';
import { EditInPlace, PropertyEditor } from './collection-edit.tsx';
import { renderScreen, type ScreenKernel } from './frame.tsx';
import { areaLabel, moduleCodes, pageNames } from './names.ts';
import { collectionPath, collectionRowPath, collectionsPath } from './paths.ts';
import type { Reading } from './person.tsx';
import { idParam } from './params.ts';
import { findingOf } from './relation-picker.tsx';
import { Comments, Description } from './task-body.tsx';
import { TaskFiles } from './task-files.tsx';
import { CompleteForm, StatusSwitch } from './task-controls.tsx';
import { TaskHistory, TaskProperties } from './task-rail.tsx';
import { mayChange, propertyNamed, taskScene, type TaskScene } from './task-scene.ts';

type Db = NonNullable<AppEnv['Variables']['database']>['db'];

function titleOf(row: CollectionRow): string {
  return row.title === '' ? 'Untitled' : row.title;
}

function Title(props: { readonly scene: TaskScene }) {
  const { scene } = props;
  const property = propertyNamed(scene, 'title');
  const heading = <DocumentTitle text={titleOf(scene.row)} />;
  const target = property === undefined || !mayChange(scene, property) ? null : property;
  return (
    <div class="flex min-w-0 items-start gap-3">
      <CompleteForm scene={scene} large />
      <div class="min-w-0 flex-1">
        {target === null ? (
          heading
        ) : (
          <EditInPlace
            id="title"
            open={false}
            label="Rename this task"
            editor={
              <PropertyEditor
                target={{
                  collection: scene.stored.definition.key,
                  rowId: scene.row.id,
                  rowTitle: scene.row.title,
                  property: target,
                  value: scene.row.title,
                  compact: false,
                  people: [],
                  rows: [],
                }}
              />
            }
          >
            {heading}
          </EditInPlace>
        )}
      </div>
    </div>
  );
}

function readingOf(screen: ScreenKernel): Reading {
  return { reader: screen.caller.actor, at: screen.at };
}

export async function taskRowScreen(
  c: Context<AppEnv>,
  screen: ScreenKernel,
  loaded: { readonly db: Db; readonly stored: StoredCollection; readonly row: CollectionRow },
): Promise<Response> {
  const params = new URL(c.req.url).searchParams;
  const finding = findingOf(params);
  const commentsBefore = idParam(params.get('comments_before') ?? undefined);
  const scene = await taskScene(loaded.db, screen, { ...loaded, finding, commentsBefore });
  const { definition } = loaded.stored;
  const title = titleOf(loaded.row);
  const spec = {
    title,
    current: collectionPath(definition.key),
    code: moduleCodes.collections,
    crumbs: [
      { label: pageNames.collections, href: collectionsPath() },
      { label: definition.name, href: collectionPath(definition.key) },
      { label: title },
    ],
  };
  const rail = (
    <>
      <TaskProperties scene={scene} />
      <TaskHistory scene={scene} />
    </>
  );
  return renderScreen(
    c,
    spec,
    <DocumentShape
      head={{
        eyebrow: loaded.row.jdArea === null ? 'Task' : areaLabel(loaded.row.jdArea),
        title,
        titleField: <Title scene={scene} />,
      }}
      rail={rail}
    >
      <StatusSwitch scene={scene} />
      <Description scene={scene} />
      <TaskFiles scene={scene} />
      <Comments scene={scene} reading={readingOf(screen)} />
    </DocumentShape>,
  );
}

const PANEL_FACTS = ['assignees', 'due', 'priority', 'area', 'project'];

export async function TaskPanel(props: {
  readonly db: Db;
  readonly screen: ScreenKernel;
  readonly stored: StoredCollection;
  readonly row: CollectionRow;
  readonly closeHref: string;
}) {
  const none = { property: null, text: '', after: null };
  const scene = await taskScene(props.db, props.screen, {
    ...props,
    finding: none,
    commentsBefore: null,
  });
  return (
    <SidePanel
      id={`task-${props.row.id}`}
      title={titleOf(props.row)}
      reference={props.row.jdArea === null ? undefined : areaLabel(props.row.jdArea)}
      closeHref={props.closeHref}
      openHref={collectionRowPath(props.stored.definition.key, props.row.id)}
    >
      <div class="flex flex-wrap items-center gap-3">
        <CompleteForm scene={scene} />
        <StatusSwitch scene={scene} />
      </div>
      <TaskProperties scene={scene} only={PANEL_FACTS} place="panel-" />
      <Description scene={scene} />
      <TaskFiles scene={scene} place="panel-" />
      <Comments scene={scene} reading={readingOf(props.screen)} />
    </SidePanel>
  );
}
