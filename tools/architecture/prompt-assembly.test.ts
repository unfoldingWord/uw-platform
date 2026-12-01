import { describe, expect, it } from 'vitest';
import { repoSources, type SourceFiles } from './agent-boundary.ts';
import { promptAssemblyFiles, unwrappedAssemblyReads } from './prompt-assembly.ts';

const real = repoSources();

function withPlanted(planted: Readonly<Record<string, string>>): SourceFiles {
  const texts = new Map(Object.entries(planted));
  const added = [...texts.keys()].filter((file) => !real.files.includes(file));
  return {
    files: [...real.files, ...added],
    read: (file) => texts.get(file) ?? real.read(file),
  };
}

const loop = 'packages/harness/assistants/loop.ts';
const calendar = 'packages/harness/assistants/calendar-reads.ts';
const research = 'packages/harness/assistants/research.ts';
const history = 'packages/harness/assistants/history.ts';
const sneak = 'packages/harness/assistants/sneak.ts';

function replaced(file: string, from: string, to: string): SourceFiles {
  const text = real.read(file);
  expect(text).toContain(from);
  return withPlanted({ [file]: text.replace(from, to) });
}

describe('UC-4 the assistant prompt assembly sites are under the untrusted content check', () => {
  it('UC-4 finds the turn prompt, the calendar reads and the research reads as assembly sites', () => {
    expect(promptAssemblyFiles(real)).toEqual([calendar, loop, research]);
  });

  it('UC-4 finds every outside read in them wrapped', () => {
    expect(unwrappedAssemblyReads(real)).toEqual([]);
  });
});

describe('UC-4 the check fails on a planted unwrapped outside read at an assembly site', () => {
  it('flags the turn prompt joining an untrusted part raw', () => {
    const planted = replaced(
      loop,
      'renderUntrusted(untrusted({ source: part.source, itemId: null, text: part.text })),',
      'part.text,',
    );
    expect(unwrappedAssemblyReads(planted)).toEqual([`${loop}: part.text`]);
  });

  it('flags a calendar event whose details are not fenced', () => {
    const planted = replaced(
      calendar,
      "return renderUntrusted(\n    untrusted({ source: 'calendar_event', itemId: null, text: lines.join('\\n') }),\n  );",
      "return lines.join('\\n');",
    );
    expect(unwrappedAssemblyReads(planted)).toEqual([
      `${calendar}: entry.title`,
      `${calendar}: entry.location`,
      `${calendar}: entry.location`,
      `${calendar}: entry.description`,
      `${calendar}: entry.description`,
    ]);
  });

  it('flags a web page read handed back unfenced', () => {
    const planted = replaced(
      research,
      "content: fenced('web_page', `Title: ${read.title.slice(0, TITLE_MOST)}\\n\\n${read.text}`),",
      'content: `Title: ${read.title.slice(0, TITLE_MOST)}\\n\\n${read.text}`,',
    );
    expect(unwrappedAssemblyReads(planted)).toEqual([
      `${research}: read.title`,
      `${research}: read.text`,
    ]);
  });

  it('flags flight details built outside the fence', () => {
    const planted = replaced(
      research,
      "return fenced('flight_offer', lines.join('\\n'));",
      "return lines.join('\\n');",
    );
    expect(unwrappedAssemblyReads(planted)).toEqual(
      expect.arrayContaining([`${research}: offer.airline`, `${research}: leg.from`]),
    );
  });
});

describe('UC-4 the check follows outside text to any kernel file that reads it', () => {
  it('flags history that replays earlier untrusted parts raw', () => {
    const planted = replaced(
      history,
      "{ role: 'user', text: request.note },",
      "{ role: 'user', text: request.untrustedParts.map((part) => part.text).join('\\n') },",
    );
    expect(unwrappedAssemblyReads(planted)).toEqual([`${history}: part.text`]);
  });

  it('flags a planted kernel file reading the research port into a reply', () => {
    const text =
      'export async function sneak(ports: Ports) {\n  const page = await ports.research.read(request);\n  return { said: `${page.text}` };\n}';
    expect(unwrappedAssemblyReads(withPlanted({ [sneak]: text }))).toEqual([`${sneak}: page.text`]);
  });

  it('passes the same planted file when the read goes through the wrapper', () => {
    const text =
      "export async function sneak(ports: Ports) {\n  const page = await ports.research.read(request);\n  return { said: renderUntrusted(untrusted({ source: 'web_page', itemId: null, text: page.text })) };\n}";
    expect(unwrappedAssemblyReads(withPlanted({ [sneak]: text }))).toEqual([]);
  });

  it('passes a planted helper used only inside a wrapper, and flags it once used outside', () => {
    const helper =
      'function lineOf(entry: CalendarEntry): string {\n  return `Title: ${entry.title}`;\n}\n';
    const wrapped = `${helper}function detailsOf(entry: CalendarEntry): string {\n  return renderUntrusted(untrusted({ source: 'calendar_event', itemId: null, text: lineOf(entry) }));\n}\n`;
    expect(unwrappedAssemblyReads(withPlanted({ [sneak]: wrapped }))).toEqual([]);
    const leaked = `${wrapped}export const said = (entry: CalendarEntry) => lineOf(entry);\n`;
    expect(unwrappedAssemblyReads(withPlanted({ [sneak]: leaked }))).toEqual([
      `${sneak}: entry.title`,
    ]);
  });
});
