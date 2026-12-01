export type Insertion = { readonly at: number; readonly text: string };

export type CaptureHeading = 'Decisions' | 'Action items';

const nextHeading = /^#{1,2}\s/m;

const headingLine: ReadonlyMap<CaptureHeading, RegExp> = new Map<CaptureHeading, RegExp>([
  ['Decisions', /^## Decisions[ \t]*$/m],
  ['Action items', /^## Action items[ \t]*$/m],
]);

export function insertionUnder(body: string, heading: CaptureHeading, line: string): Insertion {
  const item = `- ${line}`;
  const found = headingLine.get(heading)?.exec(body) ?? null;
  if (found === null) {
    const at = body.trimEnd().length;
    return { at, text: `${at === 0 ? '' : '\n\n'}## ${heading}\n\n${item}` };
  }
  const headingEnd = found.index + found[0].length;
  const after = body.slice(headingEnd);
  const next = nextHeading.exec(after);
  const section = next === null ? after : after.slice(0, next.index);
  const kept = section.trimEnd();
  return { at: headingEnd + kept.length, text: `${kept.trim() === '' ? '\n\n' : '\n'}${item}` };
}

export function applied(body: string, insertion: Insertion): string {
  return `${body.slice(0, insertion.at)}${insertion.text}${body.slice(insertion.at)}`;
}
