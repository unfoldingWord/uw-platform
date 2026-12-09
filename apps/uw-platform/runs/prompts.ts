import {
  promptText,
  renderUntrusted,
  stepInstructions,
  type PromptText,
  type StageWork,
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

function stepPrompt(source: PromptSource, step: StageWork): string {
  return [...framed(source), '', ...stepInstructions(step)].join('\n');
}

export function scoutPrompt(source: PromptSource): string {
  return stepPrompt(source, 'scout');
}

export function planPrompt(source: PromptSource): string {
  return stepPrompt(source, 'plan');
}

export function workPrompt(source: PromptSource): string {
  return stepPrompt(source, 'work');
}

export function taskPrompt(source: PromptSource): string {
  return stepPrompt(source, 'task');
}

export function fixPrompt(source: PromptSource): string {
  return stepPrompt(source, 'fix');
}

export function reviewPrompt(source: ReviewSource, by: ReportedBy = 'tool'): string {
  return [
    ...framed(source),
    '',
    'The change to review, as a diff of the head against its base:',
    renderUntrusted(source.diff),
    '',
    ...stepInstructions('review', by),
  ].join('\n');
}
