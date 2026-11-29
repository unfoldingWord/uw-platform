type Reply = { readonly status: number; readonly body: unknown };
type Issued = { readonly subject: string; readonly scopes: readonly string[] };

type FakeDirectoryUser = {
  id: string;
  primaryEmail: string;
  aliases: string[];
  suspended: boolean;
  orgUnitPath: string;
  name: { givenName: string; familyName: string };
  externalIds: { type: string; customType?: string; value: string }[];
  passwordSet: boolean;
};

export type FakeDirectory = {
  route(
    method: string,
    path: string,
    issued: Issued,
    body: unknown,
    query?: URLSearchParams,
  ): Reply | null;
  add(address: string, aliases?: readonly string[], orgUnitPath?: string): void;
  suspend(address: string): void;
  pageSize(size: number): void;
  addGroup(address: string, aliases?: readonly string[]): void;
  user(address: string): FakeDirectoryUser | null;
};

const USERS_PATH = '/admin/directory/v1/users';
const GROUPS_PATH = '/admin/directory/v1/groups';
const DIRECTORY_SCOPE = 'https://www.googleapis.com/auth/admin.directory.user';
const GROUP_SCOPE = 'https://www.googleapis.com/auth/admin.directory.group.readonly';

type FakeGroup = { readonly id: string; readonly email: string; readonly aliases: string[] };

function error(status: number, message: string): Reply {
  return { status, body: { error: { code: status, message } } };
}

function shown(user: FakeDirectoryUser) {
  const { id, primaryEmail, aliases, suspended, orgUnitPath, name, externalIds } = user;
  const fields = { id, primaryEmail, aliases, suspended, orgUnitPath, name, externalIds };
  return { kind: 'admin#directory#user', ...fields };
}

type Store = {
  readonly users: FakeDirectoryUser[];
  readonly groups: FakeGroup[];
  readonly onCreate: (address: string) => void;
  next: number;
  size: number;
};

function find(store: Store, key: string): FakeDirectoryUser | null {
  const matches = (user: FakeDirectoryUser) =>
    user.id === key || user.primaryEmail === key || user.aliases.includes(key);
  return store.users.find(matches) ?? null;
}

function make(
  store: Store,
  address: string,
  aliases: readonly string[],
  body: Partial<FakeDirectoryUser>,
): FakeDirectoryUser {
  store.next += 1;
  const user: FakeDirectoryUser = {
    id: `10${String(store.next).padStart(19, '0')}`,
    primaryEmail: address,
    aliases: [...aliases],
    suspended: false,
    orgUnitPath: body.orgUnitPath ?? '/',
    name: body.name ?? { givenName: 'Seeded', familyName: 'User' },
    externalIds: body.externalIds ?? [],
    passwordSet: body.passwordSet ?? true,
  };
  store.users.push(user);
  store.onCreate(address);
  return user;
}

function insert(store: Store, body: unknown): Reply {
  const asked = body as Partial<FakeDirectoryUser> & { password?: string };
  const address = String(asked.primaryEmail ?? '').toLowerCase();
  if (find(store, address) !== null) return error(409, 'Entity already exists.');
  if ((asked.password ?? '').length < 8) return error(400, 'Invalid Password');
  return { status: 200, body: shown(make(store, address, [], { ...asked, passwordSet: true })) };
}

function one(store: Store, method: string, key: string, body: unknown): Reply {
  const user = find(store, key);
  if (user === null) return error(404, 'Resource Not Found: userKey');
  if (method === 'GET') return { status: 200, body: shown(user) };
  if (method === 'PUT') {
    const change = body as { suspended?: boolean };
    if (typeof change.suspended === 'boolean') user.suspended = change.suspended;
    return { status: 200, body: shown(user) };
  }
  if (method !== 'DELETE') return error(404, 'Not Found');
  store.users.splice(store.users.indexOf(user), 1);
  return { status: 204, body: null };
}

const SUSPENDED_QUERY = 'isSuspended=true';

function list(store: Store, query: URLSearchParams): Reply {
  const domain = query.get('domain') ?? '';
  const wanted = store.users
    .filter((user) => user.primaryEmail.endsWith(`@${domain}`))
    .filter((user) => query.get('query') !== SUSPENDED_QUERY || user.suspended)
    .sort((a, b) => a.primaryEmail.localeCompare(b.primaryEmail));
  const size = Math.min(store.size, Number(query.get('maxResults') ?? store.size));
  const from = Number(query.get('pageToken') ?? '0');
  const page = wanted.slice(from, from + size);
  const more = from + size < wanted.length;
  return {
    status: 200,
    body: {
      kind: 'admin#directory#users',
      users: page.map(shown),
      ...(more ? { nextPageToken: String(from + size) } : {}),
    },
  };
}

function usersRoute(store: Store, method: string, body: unknown, query: URLSearchParams): Reply {
  if (method === 'POST') return insert(store, body);
  return method === 'GET' ? list(store, query) : error(404, 'Not Found');
}

function groupRoute(store: Store, method: string, path: string, issued: Issued): Reply {
  if (!issued.scopes.includes(GROUP_SCOPE)) return error(403, 'Not Authorized');
  if (method !== 'GET') return error(403, 'Insufficient Permission');
  const key = decodeURIComponent(path.slice(GROUPS_PATH.length + 1));
  const group = store.groups.find((one) => one.email === key || one.aliases.includes(key));
  if (group === undefined) return error(404, 'Resource Not Found: groupKey');
  return {
    status: 200,
    body: {
      kind: 'admin#directory#group',
      id: group.id,
      email: group.email,
      aliases: group.aliases,
    },
  };
}

export function createFakeDirectory(onCreate: (address: string) => void): FakeDirectory {
  const store: Store = { users: [], groups: [], onCreate, next: 0, size: 500 };
  return {
    route: (method, path, issued, body, query = new URLSearchParams()) => {
      if (path.startsWith(`${GROUPS_PATH}/`)) return groupRoute(store, method, path, issued);
      if (!path.startsWith(USERS_PATH)) return null;
      if (!issued.scopes.includes(DIRECTORY_SCOPE)) return error(403, 'Not Authorized');
      if (path === USERS_PATH) return usersRoute(store, method, body, query);
      return one(store, method, decodeURIComponent(path.slice(USERS_PATH.length + 1)), body);
    },
    add: (address, aliases = [], orgUnitPath = '/') => {
      make(store, address, aliases, { orgUnitPath });
    },
    suspend: (address) => {
      const user = find(store, address);
      if (user !== null) user.suspended = true;
    },
    pageSize: (size) => {
      store.size = size;
    },
    addGroup: (address, aliases = []) => {
      store.next += 1;
      store.groups.push({ id: `0${String(store.next)}`, email: address, aliases: [...aliases] });
    },
    user: (address) => find(store, address),
  };
}
