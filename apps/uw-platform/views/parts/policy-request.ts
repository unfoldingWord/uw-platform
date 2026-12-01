import { isoDateSchema } from '@uw/core/dates';
import type { Page } from '@uw/contracts';
import type { PolicyTarget } from '../../pages/policy-reading.ts';
import type { Supersedable } from '../../pages/policy-supersedes.ts';
import { fieldsOf, shownField, type Posted } from './form-fields.ts';

export const TITLE_LIMIT = 200;
export const BODY_LIMIT = 20000;
const DATE_LENGTH = 10;
const ID_LENGTH = 36;

const enforcementValues: ReadonlySet<string> = new Set(['required', 'default', 'template']);

export type PolicyTyped = {
  readonly title: string;
  readonly jdArea: string;
  readonly appliesTo: string;
  readonly enforcement: string;
  readonly from: string;
  readonly until: string;
  readonly supersedes: string;
  readonly bodyMd: string;
};

export type PolicyOptions = {
  readonly areas: readonly string[];
  readonly targets: readonly PolicyTarget[];
  readonly supersedable: readonly Supersedable[];
};

const limits = {
  requestId: ID_LENGTH,
  title: TITLE_LIMIT,
  jdArea: 5,
  appliesTo: ID_LENGTH,
  enforcement: 8,
  from: DATE_LENGTH,
  until: DATE_LENGTH,
  supersedes: ID_LENGTH,
  bodyMd: BODY_LIMIT,
} as const;

export type PolicyPosted =
  | { readonly ok: true; readonly requestId: string; readonly typed: PolicyTyped }
  | { readonly ok: false; readonly field: string; readonly typed: PolicyTyped };

function shownPolicy(posted: Posted): PolicyTyped {
  return {
    title: shownField(posted, 'title'),
    jdArea: shownField(posted, 'jdArea'),
    appliesTo: shownField(posted, 'appliesTo'),
    enforcement: shownField(posted, 'enforcement'),
    from: shownField(posted, 'from'),
    until: shownField(posted, 'until'),
    supersedes: shownField(posted, 'supersedes'),
    bodyMd: shownField(posted, 'bodyMd'),
  };
}

export function postedPolicy(posted: Posted): PolicyPosted {
  const read = fieldsOf<keyof typeof limits>(posted, limits, ['bodyMd']);
  if (!read.ok) {
    const field = read.field === 'bodyMd' ? 'bodyMd' : 'field';
    return { ok: false, field, typed: shownPolicy(posted) };
  }
  const { requestId, ...typed } = read.values;
  return { ok: true, requestId, typed };
}

function isDate(text: string): boolean {
  return isoDateSchema.safeParse(text).success;
}

function datesAreFine(typed: PolicyTyped): boolean {
  if (!isDate(typed.from)) return false;
  return typed.until === '' || (isDate(typed.until) && typed.until > typed.from);
}

function supersedesProblem(typed: PolicyTyped, options: PolicyOptions): string | null {
  if (typed.supersedes === '') return null;
  if (typed.enforcement === 'template') return 'supersedes';
  const known = options.supersedable.some((policy) => policy.id === typed.supersedes);
  return known ? null : 'supersedes';
}

export function policyProblem(typed: PolicyTyped, options: PolicyOptions): string | null {
  if (typed.title === '') return 'title';
  if (!options.areas.includes(typed.jdArea)) return 'area';
  if (typed.appliesTo !== '' && !options.targets.some((target) => target.id === typed.appliesTo)) {
    return 'target';
  }
  if (!enforcementValues.has(typed.enforcement)) return 'enforcement';
  if (!datesAreFine(typed)) return 'dates';
  return supersedesProblem(typed, options);
}

export function isThisPolicy(page: Page, typed: PolicyTyped): boolean {
  return page.type === 'policy' && page.title === typed.title && page.jdArea === typed.jdArea;
}

const refusalWords: ReadonlyMap<string, string> = new Map(
  Object.entries({
    title: 'A policy needs a title.',
    area: 'Pick an area you can write in.',
    target: 'Pick what the policy applies to from the list.',
    enforcement: 'Pick required, default or template.',
    dates: 'Give the dates year first, as in 2027-01-01, and end after the start.',
    supersedes:
      'A policy can supersede only an active default policy above what it applies to, and a template supersedes nothing.',
    replayed: 'This form was already used to save a different page. Start a new policy.',
    bodyMd: `The policy text is longer than ${String(BODY_LIMIT)} characters.`,
    field: 'A field was sent twice or is too long. Check the form and save again.',
  }),
);

export function policyRefusalWords(reason: string): string | null {
  return refusalWords.get(reason) ?? null;
}
