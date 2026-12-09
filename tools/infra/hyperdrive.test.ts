import { readFileSync } from 'node:fs';
import { parse } from 'smol-toml';
import { describe, expect, it } from 'vitest';

type Binding = { binding?: string; id?: string };
type Env = { hyperdrive?: Binding[] };
type Config = { env?: Record<string, Env> };
type Declared = { name?: string; id?: string };
type Declaration = {
  environments: Record<string, Declared>;
  caching?: { disabled?: boolean };
  origin_tls?: { sslmode?: string; ca_certificate?: string };
};

const files = [
  'infra/uw-platform/wrangler.toml',
  'infra/uw-platform/wrangler.go-live.toml',
  'infra/uw-ingest/wrangler.toml',
  'infra/uw-ingest/wrangler.go-live.toml',
];
const deployed = ['staging', 'production'] as const;
const sites = files.flatMap((file) => deployed.map((env) => [file, env] as const));
const idShape = /^[0-9a-f]{32}$/;

function declaration(): Declaration {
  return JSON.parse(readFileSync('infra/hyperdrive/uw-platform.json', 'utf8')) as Declaration;
}

function environmentOf(file: string, env: string): Env | undefined {
  return (parse(readFileSync(file, 'utf8')) as unknown as Config).env?.[env];
}

function boundIds(file: string, env: string): (string | undefined)[] {
  return (environmentOf(file, env)?.hyperdrive ?? [])
    .filter((entry) => entry.binding === 'HYPERDRIVE')
    .map((entry) => entry.id);
}

describe('the Hyperdrive configs and how each reaches its database are declared', () => {
  it('declares staging and production, each by name and id, and no other environment', () => {
    const declared = declaration().environments;
    expect(Object.keys(declared)).toEqual([...deployed]);
    expect(declared['staging']?.name).toBe('uw-platform-staging');
    expect(declared['production']?.name).toBe('uw-platform-production');
    expect(deployed.every((env) => idShape.test(declared[env]?.id ?? ''))).toBe(true);
    expect(declared['staging']?.id).not.toBe(declared['production']?.id);
  });

  it.each(sites)('%s %s binds HYPERDRIVE to the declared id', (file, env) => {
    expect(boundIds(file, env)).toEqual([declaration().environments[env]?.id]);
  });

  it('verifies the database certificate and host name against a named authority', () => {
    expect(declaration().origin_tls).toEqual({
      sslmode: 'verify-full',
      ca_certificate: 'aws-rds-us-west-2',
    });
  });

  it('keeps the query cache off', () => {
    expect(declaration().caching).toEqual({ disabled: true });
  });

  it.each(deployed)('%s carries no TLS or caching setting of its own', (env) => {
    expect(Object.keys(declaration().environments[env] ?? {}).sort()).toEqual(['id', 'name']);
  });

  it.each(files)('%s gives a preview Worker none of the declared ids', (file) => {
    const preview = JSON.stringify(environmentOf(file, 'preview') ?? {});
    const ids = Object.values(declaration().environments).map((entry) => entry.id ?? '');
    expect(ids).toHaveLength(deployed.length);
    expect(ids.filter((id) => id === '' || preview.includes(id))).toEqual([]);
  });
});
