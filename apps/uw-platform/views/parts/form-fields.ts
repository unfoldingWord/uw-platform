export type Posted = Readonly<Record<string, unknown>>;

export type Fields<Name extends string> =
  | { readonly ok: true; readonly values: Readonly<Record<Name, string>> }
  | { readonly ok: false; readonly field: Name };

function oneField(given: unknown, limit: number, trim: boolean): string | null {
  if (given === undefined) return '';
  if (typeof given !== 'string') return null;
  const value = trim ? given.trim() : given;
  return value.length > limit ? null : value;
}

export function fieldsOf<Name extends string>(
  posted: Posted,
  limits: Readonly<Record<Name, number>>,
  untrimmed: readonly Name[] = [],
): Fields<Name> {
  const sent = new Map(Object.entries(posted));
  const read = new Map<Name, string>();
  for (const [name, limit] of Object.entries(limits) as [Name, number][]) {
    const value = oneField(sent.get(name), limit, !untrimmed.includes(name));
    if (value === null) return { ok: false, field: name };
    read.set(name, value);
  }
  return { ok: true, values: Object.fromEntries(read) as Readonly<Record<Name, string>> };
}

export function shownField(posted: Posted, name: string): string {
  const given = new Map(Object.entries(posted)).get(name);
  return typeof given === 'string' ? given : '';
}
