import type { Child } from 'hono/jsx';
import type { PropertyDefinition } from '@uw/contracts';
import { FactList, type ShownFact } from '@uw/ui/components/kanban-card.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { valueOf } from '../../collections/display.ts';
import { currentChoices, merged } from './cell-picker.tsx';
import { CellValue } from './collection-cells.tsx';
import { EditInPlace, PropertyEditor } from './collection-edit.tsx';
import { collectionRowPath } from './paths.ts';
import { RelationFinder, SearchAll } from './relation-picker.tsx';
import { mayChange, propertyNamed, type TaskScene } from './task-scene.ts';

const PROPERTIES = [
  'assignees',
  'due',
  'priority',
  'status',
  'area',
  'project',
  'tags',
  'related',
  'source',
];
const HISTORY = ['created_by', 'created_time', 'edited_time', 'completed_time'];

function editorOf(scene: TaskScene, property: PropertyDefinition, place: string): Child {
  const value = valueOf(scene.row, property.key);
  const found = scene.found.get(property.key);
  const current = currentChoices(value, scene.personChips);
  const { type } = property.config;
  const target = {
    collection: scene.stored.definition.key,
    rowId: scene.row.id,
    rowTitle: scene.row.title,
    property,
    value,
    compact: false,
    people: merged(scene.people, type === 'person' ? current : []),
    rows: merged(found?.choices ?? [], type === 'relation' ? current : []),
    areas: scene.areas,
    place,
  };
  return (
    <>
      {found === undefined || place === '' ? null : (
        <SearchAll
          collection={scene.stored.definition.key}
          rowId={scene.row.id}
          property={property}
        />
      )}
      {found === undefined || place !== '' ? null : (
        <RelationFinder
          path={collectionRowPath(scene.stored.definition.key, scene.row.id)}
          property={property}
          found={found}
        />
      )}
      <PropertyEditor target={target} />
    </>
  );
}

function factOf(scene: TaskScene, property: PropertyDefinition, place: string): ShownFact {
  const value = valueOf(scene.row, property.key);
  const shown = <CellValue property={property} value={value} people={scene.personChips} />;
  const editable = mayChange(scene, property) && property.config.type !== 'files';
  if (!editable) return { label: property.name, value: shown };
  return {
    label: property.name,
    value: (
      <EditInPlace
        id={`${place}${property.key}`}
        open={place === '' && scene.finding.property === property.key}
        label={`Change ${property.name.toLowerCase()}`}
        editor={editorOf(scene, property, place)}
      >
        {shown}
      </EditInPlace>
    ),
  };
}

function present(scene: TaskScene, keys: readonly string[]): readonly PropertyDefinition[] {
  return keys.flatMap((key) => {
    const property = propertyNamed(scene, key);
    return property === undefined || !Object.hasOwn(scene.row.values, key) ? [] : [property];
  });
}

function filled(scene: TaskScene, property: PropertyDefinition): boolean {
  const value = valueOf(scene.row, property.key);
  return !(
    value === null ||
    value === undefined ||
    value === '' ||
    (Array.isArray(value) && value.length === 0)
  );
}

export function TaskProperties(props: {
  readonly scene: TaskScene;
  readonly only?: readonly string[];
  readonly place?: string;
}) {
  const { scene } = props;
  const shown = present(scene, props.only ?? PROPERTIES).filter(
    (property) => mayChange(scene, property) || filled(scene, property),
  );
  const place = props.place ?? '';
  return <FactList roomy facts={shown.map((property) => factOf(scene, property, place))} />;
}

export function TaskHistory(props: { readonly scene: TaskScene }) {
  const { scene } = props;
  const shown = present(scene, HISTORY).filter((property) => filled(scene, property));
  return (
    <Section title="History" tight>
      <FactList
        facts={shown.map((property) => ({
          label: property.name,
          value: (
            <CellValue
              property={property}
              value={valueOf(scene.row, property.key)}
              people={scene.personChips}
            />
          ),
        }))}
      />
    </Section>
  );
}
