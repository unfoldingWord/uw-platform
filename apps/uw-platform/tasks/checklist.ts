const ITEM = /^(\s{0,3}(?:[-*+]|\d{1,9}[.)])\s+)\[( |x|X)\](?=\s|$)/;
const FENCE = /^\s{0,3}(```|~~~)/;

export type Checklist = { readonly done: number; readonly total: number };

type Item = { readonly line: number; readonly checked: boolean; readonly marker: string };

function itemsOf(lines: readonly string[]): readonly Item[] {
  const found: Item[] = [];
  let fenced = false;
  for (const [line, text] of lines.entries()) {
    if (FENCE.test(text)) fenced = !fenced;
    const match = fenced ? null : ITEM.exec(text);
    if (match !== null) {
      found.push({ line, checked: match[2] !== ' ', marker: match[1] ?? '' });
    }
  }
  return found;
}

export function checklistItems(markdown: string): readonly string[] {
  const lines = markdown.split('\n');
  return itemsOf(lines).map((item) => {
    const text = lines[item.line] ?? '';
    return text.slice(item.marker.length + 3).trim();
  });
}

export function checklistOf(markdown: string): Checklist {
  const items = itemsOf(markdown.split('\n'));
  return { done: items.filter((item) => item.checked).length, total: items.length };
}

export type Toggled =
  | { readonly ok: true; readonly markdown: string }
  | { readonly ok: false; readonly reason: 'row_not_found' | 'stale_version' };

export function toggledItem(markdown: string, index: number, checked: boolean): Toggled {
  const lines = markdown.split('\n');
  const item = itemsOf(lines).at(index);
  if (item === undefined || index < 0) return { ok: false, reason: 'row_not_found' };
  if (item.checked === checked) return { ok: false, reason: 'stale_version' };
  const text = lines[item.line] ?? '';
  const box = checked ? '[x]' : '[ ]';
  lines[item.line] = `${item.marker}${box}${text.slice(item.marker.length + 3)}`;
  return { ok: true, markdown: lines.join('\n') };
}
