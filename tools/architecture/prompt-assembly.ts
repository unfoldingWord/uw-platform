import type { SourceFiles } from './agent-boundary.ts';
import { closingParen, scannedFiles } from './untrusted-content.ts';

type Span = { readonly from: number; readonly to: number };
type FunctionSpan = Span & { readonly name: string; readonly body: Span };

const outsideTypes =
  /\b(\w+): (?:CalendarEntry|WebResult|PageText|FlightOffer|FlightLeg|UntrustedPart)\b/g;
const outsideLists = /\b(?:untrustedParts|results|offers|legs|entries)\b/g;
const itemOfList = /\.(?:map|flatMap|forEach|filter|find|some|every)\(\(?(\w+)/;
const outsideLoops =
  /\bfor\s*\(\s*const\s+(\w+)\s+of\s+[^)]*\b(?:untrustedParts|results|offers|legs|entries)\b/g;
const outsidePorts =
  /\bconst\s+(\w+)\s*=\s*await\s+[^;]*?\b(?:research\s*\.\s*(?:search|read|flights)|workspace\s*\.\s*listEvents)\s*\(/g;
const fieldRead =
  /\b(\w+)\??\.(title|location|description|snippet|text|airline|from|to|flights)\b/g;
const lengthAfter = /^\??\.length\b/;
const assemblyRoot =
  /^(?:packages\/harness\/(?!port-contracts\/)|apps\/uw-platform\/(?:mcp|runs|assistants\/turn)\/)/;

const functionHead = /\bfunction (\w+)[<(]/g;
const returned = /\breturn\s/g;
const calledName = /^(\w+)\(/;
const renderedWrap = /^renderUntrusted\(\s*untrusted\(/;

function itemsBound(text: string): string[] {
  return [...text.matchAll(outsideLists)].flatMap((match) => {
    const end = text.indexOf(';', match.index);
    const statement = text.slice(match.index, end < 0 ? text.length : end);
    const item = itemOfList.exec(statement)?.[1];
    return item === undefined ? [] : [item];
  });
}

function namesBound(text: string): ReadonlySet<string> {
  const patterns = [outsideTypes, outsideLoops, outsidePorts];
  const named = patterns.flatMap((pattern) => [...text.matchAll(pattern)].map((m) => m[1] ?? ''));
  return new Set([...named, ...itemsBound(text)]);
}

function outsideReads(text: string, names: ReadonlySet<string>): { at: number; read: string }[] {
  return [...text.matchAll(fieldRead)]
    .filter((m) => names.has(m[1] ?? '') && !lengthAfter.test(text.slice(m.index + m[0].length)))
    .map((m) => ({ at: m.index, read: `${m[1]}.${m[2]}` }));
}

function isWordChar(char: string | undefined): boolean {
  return char !== undefined && /[\w$]/.test(char);
}

function wordsAt(text: string, word: string): number[] {
  const found: number[] = [];
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    if (!isWordChar(text[at - 1]) && !isWordChar(text[at + word.length])) found.push(at);
  }
  return found;
}

function functionsIn(text: string): FunctionSpan[] {
  return [...text.matchAll(functionHead)].flatMap((match) => {
    const params = closingParen(text, text.indexOf('(', match.index));
    const open = text.indexOf('{', params);
    if (open < 0) return [];
    const close = closingBrace(text, open);
    return [
      { name: match[1] ?? '', from: match.index, to: close, body: { from: open, to: close } },
    ];
  });
}

function closingBrace(text: string, open: number): number {
  let depth = 0;
  for (let at = open; at < text.length; at += 1) {
    if (text[at] === '{') depth += 1;
    if (text[at] === '}') depth -= 1;
    if (depth === 0) return at;
  }
  return text.length;
}

function callSpans(text: string, name: string): Span[] {
  return wordsAt(text, name).flatMap((at) => {
    const open = at + name.length;
    return text[open] === '(' ? [{ from: at, to: closingParen(text, open) }] : [];
  });
}

function inside(spans: readonly Span[], at: number): boolean {
  return spans.some((span) => at >= span.from && at <= span.to);
}

function wrapsValue(value: string, wrappers: ReadonlySet<string>): boolean {
  if (renderedWrap.test(value)) return true;
  const name = calledName.exec(value)?.[1];
  return name === 'untrusted' || (name !== undefined && wrappers.has(name));
}

function returnsWrapped(text: string, fn: FunctionSpan, wrappers: ReadonlySet<string>): boolean {
  const body = text.slice(fn.body.from, fn.body.to);
  const values = [...body.matchAll(returned)].map((m) => body.slice(m.index + m[0].length));
  return values.length > 0 && values.every((value) => wrapsValue(value, wrappers));
}

function wrappersIn(text: string, functions: readonly FunctionSpan[]): ReadonlySet<string> {
  const wrappers = new Set<string>();
  let grew = true;
  while (grew) {
    const found = functions.filter(
      (fn) => !wrappers.has(fn.name) && returnsWrapped(text, fn, wrappers),
    );
    for (const fn of found) wrappers.add(fn.name);
    grew = found.length > 0;
  }
  return wrappers;
}

function referencesOf(text: string, fn: FunctionSpan): number[] {
  const declared = text.indexOf(fn.name, fn.from);
  return wordsAt(text, fn.name).filter((at) => at !== declared);
}

function wrappedSpans(text: string): Span[] {
  const functions = functionsIn(text);
  const wrappers = wrappersIn(text, functions);
  const spans: Span[] = [...callSpans(text, 'untrusted')];
  for (const fn of functions.filter((each) => wrappers.has(each.name))) {
    spans.push(fn.body, ...callSpans(text, fn.name));
  }
  let grew = true;
  while (grew) {
    const helpers = functions.filter((fn) => {
      if (inside(spans, fn.body.from)) return false;
      const references = referencesOf(text, fn);
      return references.length > 0 && references.every((at) => inside(spans, at));
    });
    spans.push(...helpers.map((fn) => fn.body));
    grew = helpers.length > 0;
  }
  return spans;
}

export function promptAssemblyFiles(sources: SourceFiles): string[] {
  return scannedFiles(sources)
    .filter((file) => assemblyRoot.test(file))
    .filter((file) => outsideReads(sources.read(file), namesBound(sources.read(file))).length > 0)
    .sort();
}

export function unwrappedAssemblyReads(sources: SourceFiles): string[] {
  return promptAssemblyFiles(sources).flatMap((file) => {
    const text = sources.read(file);
    const spans = wrappedSpans(text);
    return outsideReads(text, namesBound(text))
      .filter((found) => !inside(spans, found.at))
      .map((found) => `${file}: ${found.read}`);
  });
}
