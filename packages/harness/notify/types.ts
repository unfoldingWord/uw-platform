import type { ChannelSentenceKey, Grant, JdArea } from '@uw/contracts';

export type PushDecision =
  'sent' | 'coalesced' | 'suppressed' | 'no_device' | 'dropped' | 'not_configured';
export type ZulipDecision = 'posted' | 'not_posted' | 'dropped' | 'not_configured';
export type WakeDelivery = {
  readonly push: readonly { readonly personId: string; readonly decision: PushDecision }[];
  readonly zulip: ZulipDecision;
};
export type GrantHolder = {
  readonly personId: string;
  readonly email: string;
  readonly grants: readonly Grant[];
};
export type ChannelNotice = {
  readonly jdArea: JdArea;
  readonly topic: string;
  readonly sentence: ChannelSentenceKey;
  readonly path: string;
  readonly traceId: string;
};
