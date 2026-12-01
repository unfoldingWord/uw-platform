import { describe, expect, it } from 'vitest';
import type { Bindings } from '../../env.ts';
import { calendarConfigOf } from './config.ts';

const key = JSON.stringify({
  type: 'service_account',
  project_id: 'uw-platform-test',
  client_email: 'uw-calendar@uw-platform-test.iam.gserviceaccount.com',
  private_key: '-----BEGIN PRIVATE KEY-----\nMIIfixture\n-----END PRIVATE KEY-----\n',
  private_key_id: 'abc',
});

function envWith(values: Record<string, string>): Bindings {
  return values as Bindings;
}

describe('the Google Calendar configuration', () => {
  it('reads the service account email and key, and the channel token', () => {
    expect(
      calendarConfigOf(
        envWith({ GOOGLE_SERVICE_ACCOUNT_KEY: key, GOOGLE_CALENDAR_WATCH_TOKEN: 'tok-1' }),
      ),
    ).toEqual({
      serviceAccount: {
        clientEmail: 'uw-calendar@uw-platform-test.iam.gserviceaccount.com',
        privateKey: '-----BEGIN PRIVATE KEY-----\nMIIfixture\n-----END PRIVATE KEY-----\n',
      },
      watchToken: 'tok-1',
    });
  });

  it('syncs without a channel token, and cannot watch', () => {
    expect(calendarConfigOf(envWith({ GOOGLE_SERVICE_ACCOUNT_KEY: key }))?.watchToken).toBeNull();
  });

  it.each([
    ['missing', undefined],
    ['not JSON', '{nope'],
    ['missing the email', JSON.stringify({ private_key: '-----BEGIN PRIVATE KEY-----x' })],
    ['not PKCS8', JSON.stringify({ client_email: 'a@b.org', private_key: 'ssh-rsa AAAA' })],
  ])('is not wired when the key is %s', (_name, value) => {
    const values: Record<string, string> =
      value === undefined ? {} : { GOOGLE_SERVICE_ACCOUNT_KEY: value };
    expect(calendarConfigOf(envWith(values))).toBeNull();
  });

  it('ignores a channel token that is blank or over 256 characters', () => {
    for (const token of ['', 'x'.repeat(257)]) {
      const env = envWith({ GOOGLE_SERVICE_ACCOUNT_KEY: key, GOOGLE_CALENDAR_WATCH_TOKEN: token });
      expect(calendarConfigOf(env)?.watchToken).toBeNull();
    }
  });
});
