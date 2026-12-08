import type { AclAction } from '@uw/core/acl';

const ADMIN_WRITTEN: ReadonlySet<string> = new Set(['platform']);

export function writeActionFor(type: string): AclAction {
  return ADMIN_WRITTEN.has(type) ? 'admin' : 'write';
}
