export type SkeletonSource = {
  readonly tagName: string;
  readonly children: ArrayLike<SkeletonSource>;
  getAttributeNames(): string[];
  getAttribute(name: string): string | null;
  matches(selectors: string): boolean;
};

export type Skeleton = {
  readonly tag: string;
  readonly classes: readonly string[];
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: readonly Skeleton[];
};

export type Drift = {
  readonly kind: 'missing' | 'extra' | 'changed';
  readonly path: string;
  readonly detail: string;
};

const dropped = ['script', '#status-facts', '[data-sync-status]'].join(', ');
const valued = ['role', 'type', 'data-part', 'data-slot', 'data-known', 'data-reach'];
const endpoints = ['aria-disabled', 'data-command', 'data-offline-command', 'data-endpoint'];

function isDropped(element: SkeletonSource): boolean {
  if (element.matches(dropped)) return true;
  return element.getAttributeNames().some((name) => name.startsWith('data-live'));
}

function attributeOf(element: SkeletonSource, name: string): readonly [string, string] | null {
  if (valued.includes(name)) return [name, element.getAttribute(name) ?? ''];
  if (name.startsWith('data-') || name.startsWith('aria-')) return [name, ''];
  return null;
}

function attributesOf(element: SkeletonSource, reach: boolean): Record<string, string> {
  const kept = element
    .getAttributeNames()
    .filter((name) => !(reach && endpoints.includes(name)))
    .sort()
    .map((name) => attributeOf(element, name))
    .filter((pair) => pair !== null);
  return Object.fromEntries(kept);
}

function classesOf(element: SkeletonSource): string[] {
  const tokens = (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
  return [...new Set(tokens)].sort();
}

function knownOf(element: SkeletonSource, tag: string): Skeleton {
  const attributes: Record<string, string> = {
    'data-known': element.getAttribute('data-known') ?? '',
  };
  const part = element.getAttribute('data-part');
  if (part !== null) attributes['data-part'] = part;
  return { tag, classes: [], attributes, children: [] };
}

function childrenOf(element: SkeletonSource, reach: boolean): Skeleton[] {
  return Array.from(element.children)
    .filter((child) => !isDropped(child))
    .map((child) => shapeOf(child, reach));
}

function shapeOf(element: SkeletonSource, inReach: boolean): Skeleton {
  const tag = element.tagName.toLowerCase();
  if (element.getAttribute('data-known') !== null) return knownOf(element, tag);
  const reach = inReach || element.getAttribute('data-reach') !== null;
  const slot = element.getAttribute('data-slot') !== null;
  return {
    tag,
    classes: classesOf(element),
    attributes: attributesOf(element, reach),
    children: slot ? [] : childrenOf(element, reach),
  };
}

export function skeletonOf(root: SkeletonSource): Skeleton {
  return shapeOf(root, false);
}

function keyOf(node: Skeleton): string {
  const mark = node.attributes['data-part'] ?? node.attributes['data-slot'];
  return mark === undefined ? node.tag : `${node.tag}[${mark}]`;
}

function classDrift(live: readonly string[], copy: readonly string[]): string[] {
  const removed = live.filter((token) => !copy.includes(token)).map((token) => `-${token}`);
  const added = copy.filter((token) => !live.includes(token)).map((token) => `+${token}`);
  const tokens = [...removed, ...added];
  return tokens.length === 0 ? [] : [`class ${tokens.join(' ')}`];
}

function attributeDrift(name: string, live: string | undefined, copy: string | undefined) {
  if (live === copy) return [];
  if (copy === undefined) return [`${name} -present`];
  if (live === undefined) return [`${name} +present`];
  return [`${name} ${live}→${copy}`];
}

function nodeDrift(live: Skeleton, copy: Skeleton): string[] {
  const before = new Map(Object.entries(live.attributes));
  const after = new Map(Object.entries(copy.attributes));
  const names = [...new Set([...before.keys(), ...after.keys()])];
  const attributes = names
    .sort()
    .flatMap((name) => attributeDrift(name, before.get(name), after.get(name)));
  return [...classDrift(live.classes, copy.classes), ...attributes];
}

type Pairing = readonly [number | null, number | null];

function rowAbove(item: string, below: readonly number[], copy: readonly string[]): number[] {
  return copy.reduceRight<number[]>(
    (built, key, j) => {
      const value =
        key === item ? (below.at(j + 1) ?? 0) + 1 : Math.max(below.at(j) ?? 0, built.at(0) ?? 0);
      return [value, ...built];
    },
    [0],
  );
}

function lengths(live: readonly string[], copy: readonly string[]): number[][] {
  const rows: number[][] = [new Array<number>(copy.length + 1).fill(0)];
  for (const item of [...live].reverse()) rows.unshift(rowAbove(item, rows.at(0) ?? [], copy));
  return rows;
}

type Walk = {
  readonly live: readonly string[];
  readonly copy: readonly string[];
  readonly table: number[][];
};

function stepOf(walk: Walk, i: number, j: number): Pairing {
  if (i >= walk.live.length) return [null, j];
  if (j >= walk.copy.length) return [i, null];
  if (walk.live.at(i) === walk.copy.at(j)) return [i, j];
  const down = walk.table.at(i + 1)?.at(j) ?? 0;
  const right = walk.table.at(i)?.at(j + 1) ?? 0;
  return down >= right ? [i, null] : [null, j];
}

function pairings(live: readonly string[], copy: readonly string[]): Pairing[] {
  const walk = { live, copy, table: lengths(live, copy) };
  const paired: Pairing[] = [];
  let i = 0;
  let j = 0;
  while (i < live.length || j < copy.length) {
    const step = stepOf(walk, i, j);
    paired.push(step);
    if (step[0] !== null) i += 1;
    if (step[1] !== null) j += 1;
  }
  return paired;
}

function pairDrift(live: Skeleton | undefined, copy: Skeleton | undefined, at: string): Drift[] {
  if (copy === undefined) return live === undefined ? [] : [missing(live, at)];
  if (live === undefined) return [{ kind: 'extra', path: `${at}>${keyOf(copy)}`, detail: '' }];
  return walk(live, copy, `${at}>${keyOf(live)}`);
}

function missing(node: Skeleton, at: string): Drift {
  return { kind: 'missing', path: `${at}>${keyOf(node)}`, detail: '' };
}

function walk(live: Skeleton, copy: Skeleton, path: string): Drift[] {
  const changed = nodeDrift(live, copy);
  const own: Drift[] =
    changed.length === 0 ? [] : [{ kind: 'changed', path, detail: changed.join('; ') }];
  const order = pairings(live.children.map(keyOf), copy.children.map(keyOf));
  const below = order.flatMap(([i, j]) =>
    pairDrift(
      i === null ? undefined : live.children.at(i),
      j === null ? undefined : copy.children.at(j),
      path,
    ),
  );
  return [...own, ...below];
}

export function skeletonDiff(live: Skeleton, copy: Skeleton): Drift[] {
  if (keyOf(live) !== keyOf(copy)) {
    return [
      { kind: 'missing', path: keyOf(live), detail: '' },
      { kind: 'extra', path: keyOf(copy), detail: '' },
    ];
  }
  return walk(live, copy, keyOf(live));
}

export function driftLines(drifts: readonly Drift[]): string[] {
  return drifts.map((drift) =>
    drift.detail === ''
      ? `${drift.kind} ${drift.path}`
      : `${drift.kind} ${drift.path} ${drift.detail}`,
  );
}
