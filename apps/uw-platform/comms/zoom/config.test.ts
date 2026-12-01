import { describe, expect, it } from 'vitest';
import type { Bindings } from '../../env.ts';
import { zoomConfigOf } from './config.ts';

const complete = {
  ZOOM_ACCOUNT_ID: 'acct-1',
  ZOOM_CLIENT_ID: 'client-1',
  ZOOM_CLIENT_SECRET: 'secret-1',
} as const;

function envWith(values: Partial<Record<keyof typeof complete, string>>): Bindings {
  return values as Bindings;
}

describe('the Zoom configuration', () => {
  it('reads the account id, client id and client secret', () => {
    expect(zoomConfigOf(envWith(complete))).toEqual({
      accountId: 'acct-1',
      clientId: 'client-1',
      clientSecret: 'secret-1',
    });
  });

  it.each(Object.keys(complete))('is not wired when %s is missing', (name) => {
    const values: Record<string, string> = { ...complete };
    delete values[name];
    expect(zoomConfigOf(envWith(values))).toBeNull();
  });

  it('is not wired when a value is blank, padded or too long', () => {
    expect(zoomConfigOf(envWith({ ...complete, ZOOM_CLIENT_ID: '' }))).toBeNull();
    expect(zoomConfigOf(envWith({ ...complete, ZOOM_ACCOUNT_ID: ' acct-1' }))).toBeNull();
    expect(zoomConfigOf(envWith({ ...complete, ZOOM_CLIENT_SECRET: 'x'.repeat(501) }))).toBeNull();
  });
});
