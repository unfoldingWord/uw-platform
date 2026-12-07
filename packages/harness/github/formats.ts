import {
  findingWeightSchema,
  planReportSchema,
  premiseReportSchema,
  premiseSchema,
  reviewVerdictSchema,
  riskDomainSchema,
  reviewReportSchema,
  riskTierSchema,
  type FindingWeight,
  type PlanReport,
} from '@uw/contracts';

export const scoutFormat = {
  label: 'harness-scout',
  keys: ['premise', 'reason'],
  premises: premiseSchema.options,
} as const;

export const premiseReport = {
  name: 'report_premise',
  description:
    "Report whether the item's premise holds: holds when it should be worked as written, held when it should not. Call it once, as your last action.",
  input: premiseReportSchema,
} as const;

export const planReport = {
  name: 'report_plan',
  description:
    'Report your plan for the item: what will change, the files you expect to touch, how the change will be proven, and the risk tier and domains you expect. Call it once, as your last action.',
  input: planReportSchema,
} as const;

export const verdictFormat = {
  label: 'harness-verdict',
  keys: ['verdict'],
  verdicts: reviewVerdictSchema.options,
  weights: findingWeightSchema.options,
} as const;

export const reviewReport = {
  name: 'report_review',
  description:
    'Report your review of the change: the verdict, and every finding with its weight. Call it once, as your last action.',
  input: reviewReportSchema,
} as const;

export const declarationFormat = {
  label: 'harness',
  keys: ['closes', 'risks', 'touches', 'risk_tier', 'risk_domains'],
  tiers: riskTierSchema.options,
  domains: riskDomainSchema.options,
} as const;

function weightMeaning(weight: FindingWeight): string {
  switch (weight) {
    case 'real':
      return 'a defect you are sure of';
    case 'plausible':
      return 'a defect that may be real';
    case 'theoretical':
      return 'a defect that only could be real';
  }
}

const fence = '```';

function either(words: readonly string[]): string {
  if (words.length < 2) return words.join('');
  return `${words.slice(0, -1).join(', ')} or ${words.at(-1) ?? ''}`;
}

export function scoutInstructions(): readonly string[] {
  const [holds, held] = scoutFormat.premises;
  const [premise, reason] = scoutFormat.keys;
  return [
    `Report your verdict by calling the \`${premiseReport.name}\` tool once, as your last action, with \`${premise}\` and a one-line \`${reason}\`.`,
    `Use \`${premise}: ${holds}\` when the item should be worked as written, and \`${premise}: ${held}\` when it should not.`,
  ];
}

export function planInstructions(): readonly string[] {
  return [
    `Report your plan by calling the \`${planReport.name}\` tool once, as your last action, with \`changes\`, \`files\`, \`proof\`, \`riskTier\` and \`riskDomains\`.`,
    `\`riskTier\` is one of ${either(riskTierSchema.options)}. \`riskDomains\` lists any of ${riskDomainSchema.options.join(', ')}, or is empty.`,
  ];
}

const planSections = ['What will change', 'Files', 'How it will be proven', 'Risk'] as const;

export function planBodyMd(report: PlanReport): string {
  const [changes, files, proof, risk] = planSections;
  const domains = report.riskDomains.length === 0 ? 'none' : report.riskDomains.join(', ');
  return [
    `## ${changes}`,
    '',
    report.changes.trim(),
    '',
    `## ${files}`,
    '',
    ...report.files.map((file) => `- \`${file}\``),
    '',
    `## ${proof}`,
    '',
    report.proof.trim(),
    '',
    `## ${risk}`,
    '',
    `Tier: ${report.riskTier}. Domains: ${domains}.`,
    '',
  ].join('\n');
}

export type ReportedBy = 'tool' | 'answer';

function reportLead(by: ReportedBy): string {
  const [key] = verdictFormat.keys;
  if (by === 'tool') {
    return `Report your review by calling the \`${reviewReport.name}\` tool once, as your last action, with \`${key}\` and \`findings\`.`;
  }
  return `Report your review as your final message: one JSON object with \`${key}\` and \`findings\`, and nothing else.`;
}

export function reportReminder(by: ReportedBy): string {
  const lead = 'You did not report your verdict.';
  if (by === 'tool') return `${lead} Call the \`${reviewReport.name}\` tool now.`;
  return `${lead} Send it now as your final message: one JSON object with \`${verdictFormat.keys[0]}\` and \`findings\`, and nothing else.`;
}

export function verdictInstructions(by: ReportedBy = 'tool'): readonly string[] {
  const [approve, requestChanges] = verdictFormat.verdicts;
  const [key] = verdictFormat.keys;
  return [
    reportLead(by),
    'Give one finding per defect, each with a `weight` and a one-line `text`. The weights are:',
    ...verdictFormat.weights.map((weight) => `- \`${weight}\`: ${weightMeaning(weight)}`),
    'Send an empty `findings` when you found nothing.',
    `Set \`${key}\` to \`${approve}\` when the change can ship, and to \`${requestChanges}\` when it must not ship as it is.`,
  ];
}

export function declarationInstructions(): readonly string[] {
  const [closes, risks, touches, tier, domains] = declarationFormat.keys;
  return [
    'Open the pull request body with this block, before anything else:',
    `${fence}${declarationFormat.label}`,
    `${closes}: #<issue>`,
    `${risks}: <what could break, in one line>`,
    `${touches}: <the areas you changed, comma-separated>`,
    `${tier}: <${either(declarationFormat.tiers)}>`,
    `${domains}: <any of ${declarationFormat.domains.join(', ')}, comma-separated, or none>`,
    fence,
    `Write \`${closes}: #<issue>\` for the item's own issue, or \`${closes}: none\` when the item wraps no issue. A pull request that closes any other issue, in its body or in a commit message, is refused at Merge.`,
  ];
}

const wordCharacter = /[a-z0-9_-]/u;
const fenceOpeners = ['```', '~~~'];
const labels = [scoutFormat.label, verdictFormat.label, declarationFormat.label];
const toolNames = [premiseReport.name, planReport.name, reviewReport.name];
const lineLead = /^[-*>\s]*`?/u;
const values: ReadonlyMap<string, readonly string[] | 'any'> = new Map<
  string,
  readonly string[] | 'any'
>([
  [scoutFormat.keys[0], scoutFormat.premises],
  [verdictFormat.keys[0], verdictFormat.verdicts],
  [declarationFormat.keys[0], ['#', 'none']],
  [declarationFormat.keys[3], 'any'],
  [declarationFormat.keys[4], 'any'],
]);
const weightLines = verdictFormat.weights.flatMap((weight) =>
  ['-', '*'].map((mark) => `${mark} ${weight}:`),
);

function normalised(text: string): string {
  return text
    .toLowerCase()
    .replace(/[ \t]*:[ \t]*/gu, ': ')
    .replace(/[ \t]+/gu, ' ');
}

function linesOf(text: string): readonly string[] {
  return text.split('\n').map((line) => line.trim());
}

function fenceMarkers(lines: readonly string[]): readonly string[] {
  return labels.filter((label) =>
    lines.some((line) =>
      fenceOpeners.some((opener) => {
        if (!line.startsWith(opener)) return false;
        const info = line
          .slice(opener.length)
          .replace(/^[`~]+/u, '')
          .trim();
        return info === label || info.startsWith(`${label} `);
      }),
    ),
  );
}

const directiveLead =
  /(?:\bwith|\bfenced|\b(?:write|use|add|include|emit|output|put|call|calling)(?: (?:a|an|the|your))?)$/u;
const describedBy = /^ (?:parser|module|file|code|test|tests|function|reader|check)\b/u;
const namedAsFormat = /^ block\b/u;

function directiveAt(text: string, at: number, end: number): boolean {
  const near = text
    .slice(Math.max(0, at - 32), at)
    .replace(/`/gu, '')
    .trimEnd();
  const before = near.replace(/ (?:a|an|the|your)(?: fenced)?$/u, '');
  const after = text.slice(end).replace(/^`/u, '');
  if (describedBy.test(after)) return false;
  return near.endsWith('fenced') || directiveLead.test(before) || namedAsFormat.test(after);
}

function labelUsed(text: string, label: string): boolean {
  let from = 0;
  for (;;) {
    const at = text.indexOf(label, from);
    if (at < 0) return false;
    const end = at + label.length;
    const whole = !wordCharacter.test(text.charAt(at - 1)) && !wordCharacter.test(text.charAt(end));
    if (whole && directiveAt(text, at, end)) return true;
    from = end;
  }
}

function keyValue(fragment: string): string | null {
  const colon = fragment.indexOf(': ');
  if (colon < 1) return null;
  const key = fragment.slice(0, colon);
  const allowed = values.get(key);
  if (allowed === undefined) return null;
  const value = fragment.slice(colon + 2).trim();
  if (value === '') return null;
  if (allowed === 'any' || allowed.some((word) => value.startsWith(word))) return `${key}:`;
  return null;
}

function keyMarkers(text: string, lines: readonly string[]): readonly string[] {
  const fromLines = lines.map((line) => keyValue(line.replace(lineLead, '')));
  const fromInline = text
    .split('`')
    .filter((_part, index) => index % 2 === 1)
    .map((part) => keyValue(part.trim()));
  const fromProse = [...values.keys()].flatMap((key) => {
    const allowed = values.get(key);
    if (allowed === undefined || allowed === 'any') return [];
    return allowed.some((word) => text.includes(` ${key}: ${word}`)) ? [`${key}:`] : [];
  });
  return [...fromLines, ...fromInline, ...fromProse].filter(
    (marker): marker is string => marker !== null,
  );
}

function weightMarkers(text: string, lines: readonly string[]): readonly string[] {
  return weightLines.filter(
    (mark) => lines.some((line) => line.startsWith(mark)) || text.includes(`\`${mark}`),
  );
}

export function restatedFormats(text: string): readonly string[] {
  const read = normalised(text);
  const lines = linesOf(read);
  const found = [
    ...fenceMarkers(lines),
    ...[...labels, ...toolNames].filter((label) => labelUsed(read, label)),
    ...keyMarkers(read, lines),
    ...weightMarkers(read, lines),
  ];
  return [...new Set(found)];
}

export function restatedFormatMessage(found: readonly string[]): string | null {
  if (found.length === 0) return null;
  return `The page says how to format an answer the platform reads (${found.join(', ')}). Remove it: each step tells the agent the format.`;
}
