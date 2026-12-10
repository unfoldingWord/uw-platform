import { emptyMeta, type ReplicaMeta, type ReplicaStore } from './store.ts';

async function hasOutbox(store: ReplicaStore): Promise<boolean> {
  return (await store.listOutbox()).length > 0;
}

export async function ownerBefore(store: ReplicaStore, meta: ReplicaMeta): Promise<string | null> {
  const kept = await store.getOwner();
  if (kept !== null || meta.person === null) return kept;
  await store.putOwner(meta.person.id);
  return meta.person.id;
}

export async function forgetReplica(store: ReplicaStore, meta: ReplicaMeta): Promise<ReplicaMeta> {
  await store.eraseRowsKeepOutbox();
  const kept = { ...emptyMeta, signedOut: meta.signedOut, checkOwner: await hasOutbox(store) };
  await store.putMeta(kept);
  return kept;
}

export async function adoptOutbox(
  store: ReplicaStore,
  owner: string | null,
  person: string,
): Promise<boolean> {
  const other = owner === null ? await hasOutbox(store) : owner !== person;
  if (other) await store.erase();
  await store.putOwner(person);
  return other;
}
