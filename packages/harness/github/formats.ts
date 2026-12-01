import {
  findingWeightSchema,
  reviewVerdictSchema,
  riskDomainSchema,
  riskTierSchema,
  type FindingWeight,
} from '@uw/contracts';

export const scoutFormat = {
  label: 'harness-scout',
  keys: ['premise', 'reason'],
  premises: ['holds', 'held'],
} as const;

export const verdictFormat = {
  label: 'harness-verdict',
  keys: ['verdict'],
  verdicts: reviewVerdictSchema.options,
  weights: findingWeightSchema.options,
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
    'Open your answer with this block and nothing before it:',
    `${fence}${scoutFormat.label}`,
    `${premise}: ${holds}`,
    `${reason}: <one line>`,
    fence,
    `Write \`${premise}: ${held}\` when the item should not be worked as written.`,
  ];
}

export function verdictInstructions(): readonly string[] {
  const [approve, requestChanges] = verdictFormat.verdicts;
  const [key] = verdictFormat.keys;
  return [
    'Open your answer with this block and nothing before it, then one finding per line, each starting with its weight:',
    `${fence}${verdictFormat.label}`,
    `${key}: ${approve}`,
    fence,
    ...verdictFormat.weights.map((weight) => `- ${weight}: <${weightMeaning(weight)}>`),
    'Write no finding lines when you found nothing.',
    `Write \`${key}: ${requestChanges}\` when the change must not ship as it is.`,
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

function isWordAt(text: string, index: number): boolean {
  return wordCharacter.test(text.charAt(index));
}

function standsAlone(text: string, needle: string, opener = ''): boolean {
  let from = 0;
  for (;;) {
    const at = text.indexOf(`${opener}${needle}`, from);
    if (at < 0) return false;
    const end = at + opener.length + needle.length;
    const before = opener === '' && isWordAt(text, at - 1);
    const after = isWordAt(text, end) || text.charAt(end) === '/';
    if (!before && !after) return true;
    from = at + 1;
  }
}

const openers = ['```', '~~~', '`'];
const labels = [scoutFormat.label, verdictFormat.label];
const snakeWords = [
  ...declarationFormat.keys,
  ...verdictFormat.verdicts,
  ...declarationFormat.tiers,
].filter((word) => word.includes('_'));
const pairs: readonly (readonly [string, readonly string[]])[] = [
  [scoutFormat.keys[0], scoutFormat.premises],
  [verdictFormat.keys[0], verdictFormat.verdicts],
  [declarationFormat.keys[0], ['#', 'none']],
  [declarationFormat.keys[3], declarationFormat.tiers],
];
const weightLines = verdictFormat.weights.flatMap((weight) =>
  ['-', '*'].map((mark) => `${mark} ${weight}:`),
);

function normalised(text: string): string {
  return text
    .toLowerCase()
    .replace(/[ \t]*:[ \t]*/gu, ': ')
    .replace(/[ \t]+/gu, ' ');
}

function pairMarkers(text: string): readonly string[] {
  return pairs.flatMap(([key, words]) =>
    words
      .map((word) => `${key}: ${word}`)
      .filter((pair) => standsAlone(text, pair.replace(/: #$/u, ':')) && text.includes(pair)),
  );
}

function weightMarkers(text: string): readonly string[] {
  const lines = text.split('\n').map((line) => line.trim());
  return weightLines.filter(
    (mark) => lines.some((line) => line.startsWith(mark)) || text.includes(`\`${mark}`),
  );
}

export function restatedFormats(text: string): readonly string[] {
  const read = normalised(text);
  const found = [
    ...[...labels, declarationFormat.label].flatMap((label) =>
      openers.filter((opener) => standsAlone(read, label, opener)).map(() => label),
    ),
    ...labels.filter((label) => standsAlone(read, label)),
    ...snakeWords.filter((word) => standsAlone(read, word)),
    ...pairMarkers(read),
    ...weightMarkers(read),
  ];
  return [...new Set(found)];
}

export function restatedFormatMessage(found: readonly string[]): string | null {
  if (found.length === 0) return null;
  return `The page says how to format an answer the platform reads (${found.join(', ')}). Remove it: each step tells the agent the format.`;
}
