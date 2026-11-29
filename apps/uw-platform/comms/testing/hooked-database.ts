import type { Database } from '@uw/db/client';

type Hook = () => Promise<void>;

export type DatabaseHooks = {
  readonly beforeTransaction?: Hook;
  readonly beforeEachTransaction?: (index: number) => Promise<void>;
  readonly beforeInsert?: { readonly table: object; readonly run: Hook };
};

function once(hook: Hook): Hook {
  let ran: Promise<void> | null = null;
  return () => {
    ran ??= hook();
    return ran;
  };
}

function isThenable(value: unknown): value is object {
  return typeof value === 'object' && value !== null && 'then' in value;
}

function deferred<T extends object>(builder: T, hook: Hook): T {
  return new Proxy(builder, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property);
      if (typeof value !== 'function') return value;
      if (property === 'then') {
        return (onDone?: (result: unknown) => unknown, onFail?: (error: unknown) => unknown) =>
          hook()
            .then(() => Reflect.apply(value, target, []) as unknown)
            .then(onDone, onFail);
      }
      return (...args: unknown[]) => {
        const out: unknown = Reflect.apply(value, target, args);
        return isThenable(out) ? deferred(out, hook) : out;
      };
    },
  });
}

function transactionHooked(db: Database, hook: Hook | null): Database['transaction'] {
  return async (work, config) => {
    if (hook !== null) await hook();
    return db.transaction(work, config);
  };
}

function insertHooked(db: Database, hook: DatabaseHooks['beforeInsert']): Database['insert'] {
  if (hook === undefined) return (table) => db.insert(table);
  let pending = true;
  const run = once(hook.run);
  return (table) => {
    const builder = db.insert(table);
    if (!pending || table !== hook.table) return builder;
    pending = false;
    return deferred(builder, run);
  };
}

function everyTransaction(hooks: DatabaseHooks): Hook | null {
  const each = hooks.beforeEachTransaction;
  if (each === undefined) return null;
  let index = 0;
  return () => {
    index += 1;
    return each(index - 1);
  };
}

export function hookedDatabase(db: Database, hooks: DatabaseHooks): Database {
  let beforeTransaction: Hook | null =
    hooks.beforeTransaction === undefined ? null : hooks.beforeTransaction;
  const each = everyTransaction(hooks);
  const transaction: Database['transaction'] = async (work, config) => {
    const hook = beforeTransaction;
    beforeTransaction = null;
    if (each !== null) await each();
    return transactionHooked(db, hook)(work, config);
  };
  const insert = insertHooked(db, hooks.beforeInsert);
  return new Proxy(db, {
    get(target, property) {
      if (property === 'transaction') return transaction;
      if (property === 'insert') return insert;
      const value: unknown = Reflect.get(target, property);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
