import { describe, expect, it } from 'vitest';
import { encodeSyncCursor } from './sync-cursor.ts';
import {
  grantReplicaHoldCommandSchema,
  holdAreaSchema,
  requestReplicaHoldCommandSchema,
} from './sync-holds.ts';
import {
  SYNC_PROTOCOL,
  registerReplicaRequestSchema,
  replicaPlatformSchema,
  syncPullReplySchema,
} from './sync.ts';

const requestId = '00000000-0000-4000-8000-0000000000a1';
const replicaId = '00000000-0000-4000-8000-0000000000b1';
const holdId = '00000000-0000-4000-8000-0000000000c1';

const okReply = {
  status: 'ok',
  protocol: SYNC_PROTOCOL,
  cursor: encodeSyncCursor({ tx: '1', seq: '0', boot: null }),
  areas: ['60-69'],
  purge: [],
  upserts: {},
  deletes: [],
  more: false,
  syncedAt: '2026-12-08T09:00:00Z',
  maxOfflineDays: 30,
  cacheDays: 7,
  holds: [{ area: '60-69', until: '2026-12-20T23:59:59Z' }],
};

describe('a desktop replica speaks a numbered sync protocol', () => {
  it('knows a browser and a desktop replica, and nothing else', () => {
    expect(replicaPlatformSchema.options).toEqual(['browser', 'desktop']);
  });

  it('declares the protocol in a register request', () => {
    const bare = { platform: 'desktop', label: 'Desktop on ana-mac' };
    const request = { ...bare, protocol: SYNC_PROTOCOL };
    expect(registerReplicaRequestSchema.safeParse(request).success).toBe(true);
    expect(registerReplicaRequestSchema.safeParse(bare).success).toBe(false);
  });

  it('carries the protocol on every pull reply', () => {
    expect(syncPullReplySchema.safeParse(okReply).success).toBe(true);
    expect(syncPullReplySchema.safeParse({ status: 'sealed', protocol: 1 }).success).toBe(true);
    expect(syncPullReplySchema.safeParse({ status: 'sealed' }).success).toBe(false);
  });
});

describe('a sensitive hold names only a sensitive area', () => {
  it('lists the two sensitive areas', () => {
    expect(holdAreaSchema.options).toEqual(['60-69', '70-79']);
  });

  it('refuses a pull reply that holds an area that is not sensitive', () => {
    const holds = [{ area: '10-19', until: '2026-12-20T23:59:59Z' }];
    expect(syncPullReplySchema.safeParse({ ...okReply, holds }).success).toBe(false);
  });

  it('asks for a hold with a reason of one line', () => {
    const asked = {
      command: 'request_replica_hold',
      requestId,
      replicaId,
      area: '70-79',
      reason: 'Field visit next month',
    };
    expect(requestReplicaHoldCommandSchema.safeParse(asked).success).toBe(true);
    expect(requestReplicaHoldCommandSchema.safeParse({ ...asked, reason: ' ' }).success).toBe(
      false,
    );
    expect(requestReplicaHoldCommandSchema.safeParse({ ...asked, area: '80-89' }).success).toBe(
      false,
    );
  });

  it('grants a hold only with an end date', () => {
    const granted = {
      command: 'grant_replica_hold',
      requestId,
      holdId,
      expiresAt: '2026-12-20T23:59:59.000Z',
    };
    expect(grantReplicaHoldCommandSchema.safeParse(granted).success).toBe(true);
    expect(grantReplicaHoldCommandSchema.safeParse({ ...granted, expiresAt: null }).success).toBe(
      false,
    );
  });
});
