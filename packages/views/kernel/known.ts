import { z } from 'zod';

export const knownStates = ['known', 'none', 'needs_connection', 'not_on_this_computer'] as const;

export type Known<T> =
  | { readonly state: 'known'; readonly value: T }
  | { readonly state: 'none' }
  | { readonly state: 'needs_connection' }
  | { readonly state: 'not_on_this_computer' };

export type KnownState = Known<unknown>['state'];

export function knownSchema<T extends z.ZodType>(value: T) {
  return z.discriminatedUnion('state', [
    z.strictObject({ state: z.literal('known'), value }),
    z.strictObject({ state: z.literal('none') }),
    z.strictObject({ state: z.literal('needs_connection') }),
    z.strictObject({ state: z.literal('not_on_this_computer') }),
  ]);
}

export function known<T>(value: T): Known<T> {
  return { state: 'known', value };
}

export const noneKnown = { state: 'none' } as const;
export const needsConnection = { state: 'needs_connection' } as const;
export const notOnThisComputer = { state: 'not_on_this_computer' } as const;
