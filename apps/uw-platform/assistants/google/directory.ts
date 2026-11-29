import type { WorkspaceAccount } from '@uw/harness';
import { z } from 'zod';
import { googleCall, type GoogleAnswer } from './rest.ts';
import { GOOGLE_SCOPES, type TokenDeps } from './token.ts';

const USERS = 'https://admin.googleapis.com/admin/directory/v1/users';
const GROUPS = 'https://admin.googleapis.com/admin/directory/v1/groups';
const HARNESS_TYPE = 'uw-assistant-harness';
const PASSWORD_BYTES = 30;
const directoryScope = [GOOGLE_SCOPES.directoryUser];
const groupScope = [GOOGLE_SCOPES.directoryGroupRead];

const groupSchema = z.object({ email: z.string().min(3).max(254) });

const PAGE_SIZE = 500;
const MOST_PAGES = 40;
const LISTED_FIELDS = 'users(primaryEmail,suspended,orgUnitPath),nextPageToken';

const listedSchema = z.object({
  primaryEmail: z.string().min(3).max(254),
  suspended: z.boolean(),
  orgUnitPath: z.string().min(1).max(1000),
});
const pageSchema = z.object({
  users: z.array(listedSchema).max(PAGE_SIZE).default([]),
  nextPageToken: z.string().min(1).max(2000).optional(),
});

const userSchema = z.object({
  id: z.string().min(1).max(100),
  primaryEmail: z.string().min(3).max(254),
  suspended: z.boolean().default(false),
  externalIds: z
    .array(z.object({ customType: z.string().optional(), value: z.string().optional() }))
    .max(50)
    .default([]),
});

type DirectoryGroup = { readonly address: string };

export type DirectoryUser = {
  readonly id: string;
  readonly address: string;
  readonly suspended: boolean;
  readonly harnessId: string | null;
};
type DirectoryFailure = 'refused' | 'unavailable' | 'not_wired';
export type DirectoryAnswer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: DirectoryFailure | 'conflict' };

export type NewAssistantUser = {
  readonly address: string;
  readonly givenName: string;
  readonly familyName: string;
  readonly orgUnitPath: string;
  readonly harnessId: string;
};

export type Directory = {
  user(key: string): Promise<DirectoryAnswer<DirectoryUser | null>>;
  group(key: string): Promise<DirectoryAnswer<DirectoryGroup | null>>;
  insert(user: NewAssistantUser): Promise<DirectoryAnswer<DirectoryUser>>;
  setSuspended(key: string, suspended: boolean): Promise<DirectoryAnswer<null>>;
  remove(key: string): Promise<DirectoryAnswer<null>>;
  suspendedUsers(domain: string): Promise<DirectoryAnswer<readonly WorkspaceAccount[]>>;
};

export type DirectoryDeps = { readonly tokens: TokenDeps; readonly adminSubject: string };

function userOf(body: unknown): DirectoryUser | null {
  const parsed = userSchema.safeParse(body);
  if (!parsed.success) return null;
  const marked = parsed.data.externalIds.find((entry) => entry.customType === HARNESS_TYPE);
  return {
    id: parsed.data.id,
    address: parsed.data.primaryEmail.toLowerCase(),
    suspended: parsed.data.suspended,
    harnessId: marked?.value ?? null,
  };
}

function failureOf(answer: Extract<GoogleAnswer, { ok: false }>) {
  if (answer.failure === 'conflict') return { ok: false, failure: 'conflict' } as const;
  const refused = answer.failure === 'refused' || answer.failure === 'gone';
  return { ok: false, failure: refused ? 'refused' : 'unavailable' } as const;
}

export function randomPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(PASSWORD_BYTES));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_');
}

export function newUserBody(user: NewAssistantUser, password: string) {
  return {
    primaryEmail: user.address,
    name: { givenName: user.givenName, familyName: user.familyName },
    password,
    changePasswordAtNextLogin: false,
    orgUnitPath: user.orgUnitPath,
    externalIds: [{ type: 'custom', customType: HARNESS_TYPE, value: user.harnessId }],
  };
}

function groupOf(body: unknown): DirectoryAnswer<DirectoryGroup> {
  const parsed = groupSchema.safeParse(body);
  if (!parsed.success) return { ok: false, failure: 'unavailable' };
  return { ok: true, value: { address: parsed.data.email.toLowerCase() } };
}

async function groupLookup(
  deps: DirectoryDeps,
  key: string,
): Promise<DirectoryAnswer<DirectoryGroup | null>> {
  const answer = await googleCall(deps.tokens, {
    subject: deps.adminSubject,
    scopes: groupScope,
    method: 'GET',
    url: `${GROUPS}/${encodeURIComponent(key)}`,
  });
  if (answer.ok) return groupOf(answer.body);
  return answer.failure === 'not_found' ? { ok: true, value: null } : failureOf(answer);
}

function pageUrl(domain: string, pageToken: string | undefined): string {
  const query = new URLSearchParams({
    domain,
    query: 'isSuspended=true',
    maxResults: String(PAGE_SIZE),
    fields: LISTED_FIELDS,
  });
  if (pageToken !== undefined) query.set('pageToken', pageToken);
  return `${USERS}?${query.toString()}`;
}

async function suspendedListing(
  deps: DirectoryDeps,
  domain: string,
): Promise<DirectoryAnswer<readonly WorkspaceAccount[]>> {
  const listed: WorkspaceAccount[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < MOST_PAGES; page += 1) {
    const answer = await googleCall(deps.tokens, {
      subject: deps.adminSubject,
      scopes: directoryScope,
      method: 'GET',
      url: pageUrl(domain, pageToken),
    });
    if (!answer.ok) return failureOf(answer);
    const parsed = pageSchema.safeParse(answer.body);
    if (!parsed.success) return { ok: false, failure: 'unavailable' };
    for (const user of parsed.data.users) {
      const { suspended, orgUnitPath } = user;
      listed.push({ address: user.primaryEmail.toLowerCase(), suspended, orgUnitPath });
    }
    pageToken = parsed.data.nextPageToken;
    if (pageToken === undefined) return { ok: true, value: listed };
  }
  return { ok: false, failure: 'unavailable' };
}

export function googleDirectory(deps: DirectoryDeps): Directory {
  const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown) =>
    googleCall(deps.tokens, {
      subject: deps.adminSubject,
      scopes: directoryScope,
      method,
      url,
      body,
    });
  const one = (key: string) => `${USERS}/${encodeURIComponent(key)}`;
  return {
    user: async (key) => {
      const answer = await call('GET', one(key));
      if (!answer.ok)
        return answer.failure === 'not_found' ? { ok: true, value: null } : failureOf(answer);
      const user = userOf(answer.body);
      return user === null ? { ok: false, failure: 'unavailable' } : { ok: true, value: user };
    },
    group: (key) => groupLookup(deps, key),
    insert: async (user) => {
      const answer = await call('POST', USERS, newUserBody(user, randomPassword()));
      if (!answer.ok) return failureOf(answer);
      const made = userOf(answer.body);
      return made === null ? { ok: false, failure: 'unavailable' } : { ok: true, value: made };
    },
    setSuspended: async (key, suspended) => {
      const answer = await call('PUT', one(key), { suspended });
      return answer.ok ? { ok: true, value: null } : failureOf(answer);
    },
    remove: async (key) => {
      const answer = await call('DELETE', one(key));
      if (answer.ok || answer.failure === 'not_found') return { ok: true, value: null };
      return failureOf(answer);
    },
    suspendedUsers: (domain) => suspendedListing(deps, domain),
  };
}
