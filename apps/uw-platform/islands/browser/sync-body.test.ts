import { describe, expect, it } from 'vitest';
import { commandBody } from './command-body.ts';

const requestId = 'f0000000-0000-4000-8000-000000000301';
const holdId = 'a0000000-0000-4000-8000-000000000302';

describe('the access screen sends the sensitive hold decisions', () => {
  it('grants a hold to the end of the chosen day', () => {
    expect(
      commandBody('grant_replica_hold', { holdId, expiresOn: '2027-01-31' }, requestId),
    ).toEqual({
      command: 'grant_replica_hold',
      requestId,
      holdId,
      expiresAt: '2027-01-31T23:59:59.000Z',
    });
  });

  it('refuses to send a grant with no end date or a malformed one', () => {
    expect(commandBody('grant_replica_hold', { holdId, expiresOn: '' }, requestId)).toBeNull();
    expect(commandBody('grant_replica_hold', { holdId, expiresOn: '31/01' }, requestId)).toBeNull();
  });

  it('declines and revokes a hold by its id', () => {
    for (const command of ['decline_replica_hold', 'revoke_replica_hold']) {
      expect(commandBody(command, { holdId }, requestId)).toEqual({ command, requestId, holdId });
    }
  });
});
