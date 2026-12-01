import type { ListItem, Root } from 'mdast';
import { MAX_CHECKLIST_ITEMS } from '@uw/contracts';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { visit } from 'unist-util-visit';
import { visitParents } from 'unist-util-visit-parents';

const MARKER = /^(?:[-*+]|\d{1,9}[.)])[ \t]+\[( |x|X)\]/;
const BOX_LENGTH = 3;

export type Checklist = { readonly done: number; readonly total: number };

type Item = {
  readonly checked: boolean;
  readonly box: number | null;
  readonly text: string;
  readonly moved: boolean;
};

const RAW_INPUT = /<input\b/i;

const parser = unified().use(remarkParse).use(remarkGfm);

function textOf(node: ListItem, markdown: string): string {
  const first = node.children[0];
  const start = first?.position?.start.offset;
  const end = first?.position?.end.offset;
  if (start === undefined || end === undefined) return '';
  return markdown.slice(start, end).replace(/\s+/g, ' ').trim();
}

function boxOf(node: ListItem, markdown: string): number | null {
  const start = node.position?.start.offset;
  if (start === undefined) return null;
  const match = MARKER.exec(markdown.slice(start, start + 20));
  return match === null ? null : start + match[0].length - BOX_LENGTH;
}

function itemsOf(markdown: string): readonly Item[] {
  return itemsIn(parser.parse(markdown) as Root, markdown);
}

function itemsIn(tree: Root, markdown: string): readonly Item[] {
  const found: Item[] = [];
  visitParents(tree, 'listItem', (node: ListItem, ancestors) => {
    if (typeof node.checked !== 'boolean') return;
    found.push({
      checked: node.checked,
      box: boxOf(node, markdown),
      text: textOf(node, markdown),
      moved: ancestors.some((ancestor) => ancestor.type === 'footnoteDefinition'),
    });
  });
  return found;
}

function hasRawInput(tree: Root): boolean {
  let raw = false;
  visit(tree, 'html', (node: { readonly value: string }) => {
    if (RAW_INPUT.test(node.value)) raw = true;
  });
  return raw;
}

export function tickableShape(markdown: string): boolean {
  const tree = parser.parse(markdown) as Root;
  const items = itemsIn(tree, markdown);
  return (
    items.length > 0 &&
    items.length <= MAX_CHECKLIST_ITEMS &&
    items.every((item) => item.box !== null && !item.moved) &&
    !hasRawInput(tree)
  );
}

export function checklistOf(markdown: string): Checklist {
  const items = itemsOf(markdown);
  return { done: items.filter((item) => item.checked).length, total: items.length };
}

export function checklistItems(markdown: string): readonly string[] {
  return itemsOf(markdown).map((item) => item.text);
}

export function tickable(markdown: string, renderedBoxes: number): boolean {
  return tickableShape(markdown) && checklistOf(markdown).total === renderedBoxes;
}

export type Toggled =
  | { readonly ok: true; readonly markdown: string }
  | { readonly ok: false; readonly reason: 'row_not_found' | 'stale_version' };

export function toggledItem(markdown: string, index: number, checked: boolean): Toggled {
  const item = index < 0 ? undefined : itemsOf(markdown).at(index);
  if (item === undefined || item.box === null) return { ok: false, reason: 'row_not_found' };
  if (item.checked === checked) return { ok: false, reason: 'stale_version' };
  const box = checked ? '[x]' : '[ ]';
  return {
    ok: true,
    markdown: `${markdown.slice(0, item.box)}${box}${markdown.slice(item.box + BOX_LENGTH)}`,
  };
}
