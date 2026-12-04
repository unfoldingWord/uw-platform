import {
  declarationInstructions,
  planInstructions,
  promptText,
  renderUntrusted,
  scoutInstructions,
  verdictInstructions,
  type PromptText,
  type ReportedBy,
  type UntrustedContent,
} from '@uw/harness';

export type PromptSource = {
  readonly title: PromptText;
  readonly context: UntrustedContent;
  readonly plan: UntrustedContent | null;
  readonly premise: UntrustedContent | null;
  readonly prompts: readonly string[];
  readonly related: readonly UntrustedContent[];
};

export type ReviewSource = PromptSource & { readonly diff: UntrustedContent };

const CONTEXT_LIMIT = 60_000;
const CONTEXT_ORDER =
  'Read the decisions in the context first: they bind this work. Then the policies, the learnings, the instructions and the package.';

function promptLines(prompts: readonly string[]): readonly string[] {
  if (prompts.length === 0) return [];
  return ['', 'Messages from the people who own this run:', ...prompts.map((text) => `- ${text}`)];
}

function relatedLines(related: readonly UntrustedContent[]): readonly string[] {
  if (related.length === 0) return [];
  return [
    '',
    'Text from outside the platform that this item refers to:',
    ...related.map((content) => renderUntrusted(content)),
  ];
}

function itemLines(heading: string, content: UntrustedContent | null): readonly string[] {
  return content === null ? [] : ['', heading, renderUntrusted(content)];
}

function framed(source: PromptSource): readonly string[] {
  return [
    `Item: ${promptText(source.title)}`,
    '',
    'Context:',
    CONTEXT_ORDER,
    renderUntrusted(source.context),
    ...itemLines("The scout's reason for going ahead with this item:", source.premise),
    ...itemLines("The item's plan, written at Plan approved:", source.plan),
    ...relatedLines(source.related),
    ...promptLines(source.prompts),
  ];
}

export function contextText(reply: string): string {
  return reply.slice(0, CONTEXT_LIMIT);
}

export function scoutPrompt(source: PromptSource): string {
  return [
    ...framed(source),
    '',
    'Decide whether the premise of this item still holds. This run only judges the premise: change nothing.',
    ...scoutInstructions(),
  ].join('\n');
}

export function planPrompt(source: PromptSource): string {
  return [
    ...framed(source),
    '',
    'Plan the work this item asks for. This run only writes the plan: change nothing.',
    ...planInstructions(),
  ].join('\n');
}

export function workPrompt(source: PromptSource): string {
  return [
    ...framed(source),
    '',
    "Do the work this item asks for with the tools you hold, following the item's plan when there is one.",
    '',
    'When you open the pull request:',
    ...declarationInstructions(),
  ].join('\n');
}

export function fixPrompt(source: PromptSource): string {
  return [
    ...framed(source),
    '',
    'A review of this item found the defects quoted above. Fix them on the branch you are given and change nothing else.',
    "Keep the change within a quarter of the pull request's changed lines, in the files it already touches. Beside them you may add or change only test files (named .test. or .spec., or under a test, tests or __tests__ directory at the repository root or a package root under packages/ or apps/) and markdown under docs/ or a README or CHANGELOG.",
    'Never touch AGENTS.md, CLAUDE.md, SKILL.md, or anything under .claude/, .github/, skills/ or a persona directory unless the pull request already does.',
    'Do not change what the pull request declares. Commit your fix and do not push: the platform runs the repository declared checks and pushes when they pass.',
  ].join('\n');
}

export function reviewPrompt(source: ReviewSource, by: ReportedBy = 'tool'): string {
  return [
    ...framed(source),
    '',
    'The change to review, as a diff of the head against its base:',
    renderUntrusted(source.diff),
    '',
    ...verdictInstructions(by),
  ].join('\n');
}
