import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

type Rule = Record<string, unknown>;
type Policy = { name: string; decision: string; include: Rule[] };
type Application = {
  name: string;
  domain: string;
  destinations?: { uri: string }[];
  allowed_idps: string[];
  same_site_cookie_attribute?: string;
};
type Surface = { application: Application; policies: Policy[] };
type Environment = Surface & { mcp: Surface };
type Declaration = Environment & {
  staging: Environment;
  preview: Environment;
  health_bypass: Surface;
  migrations: Surface;
};

const production = 'uw-platform.unfoldingword.workers.dev';
const staging = 'uw-platform-staging.unfoldingword.workers.dev';
const perPr = 'uw-platform-pr-*.unfoldingword.workers.dev';
const everyHost = (suffix: string): string[] =>
  [production, staging, perPr].map((host) => `${host}${suffix}`);
const anyoneWithGoogle = {
  name: 'Anyone with a Google account',
  decision: 'allow',
  include: [{ everyone: {} }],
};

const declaration: Declaration = JSON.parse(readFileSync('infra/access/uw-platform.json', 'utf8'));

const environments: [string, string, Environment | undefined][] = [
  ['production', production, declaration],
  ['staging', staging, declaration.staging],
  ['preview', perPr, declaration.preview],
];

function urisOf(surface: Surface | undefined): string[] {
  return surface?.application.destinations?.map((destination) => destination.uri) ?? [];
}

function audienceBearing(): Surface[] {
  return environments.flatMap(([, , environment]) =>
    environment ? [environment, environment.mcp] : [],
  );
}

describe('FD-7 Cloudflare Access in front of uw-platform, declared in infra', () => {
  it.each(environments)(
    '%s has an app application that covers its own host and no other',
    (_name, host, environment) => {
      expect(environment?.application.domain).toBe(host);
      expect(urisOf(environment)).toEqual([host]);
    },
  );

  it.each(environments)(
    '#154 %s signs people in with Google only and admits no service token on the app',
    (_name, _host, environment) => {
      expect(environment?.application.allowed_idps).toEqual(['<google-idp-id>']);
      expect(environment?.policies).toEqual([anyoneWithGoogle]);
    },
  );

  it.each(environments)(
    '%s sends the app session cookie same-site lax, so a cross-site form post carries none',
    (_name, _host, environment) => {
      expect(environment?.application.same_site_cookie_attribute).toBe('lax');
    },
  );

  it('offers no one-time PIN anywhere', () => {
    expect(JSON.stringify(declaration)).not.toMatch(/one-time|pin/i);
  });

  it('declares six audience-bearing applications, no two under one name or on one host', () => {
    const surfaces = audienceBearing();
    const uris = surfaces.flatMap(urisOf);
    expect(surfaces).toHaveLength(6);
    expect(new Set(surfaces.map((surface) => surface.application.name)).size).toBe(6);
    expect(uris).toHaveLength(6);
    expect(new Set(uris).size).toBe(6);
  });

  it('bypasses Access for the deploy probe at /health/probe only, on every host', () => {
    expect(declaration.health_bypass.application.domain).toBe(`${production}/health/probe`);
    expect(urisOf(declaration.health_bypass)).toEqual(everyHost('/health/probe'));
    expect(declaration.health_bypass.policies).toEqual([
      { name: 'Deploy health probe', decision: 'bypass', include: [{ everyone: {} }] },
    ]);
  });

  it('holds no secret', () => {
    expect(JSON.stringify(declaration)).not.toMatch(/secret|token_value|client_secret/i);
  });
});

describe('FD-7 AB-1 the MCP surface is its own Access application in each environment', () => {
  it.each(environments)(
    '%s puts /mcp behind its own application, on its own host and no other',
    (_name, host, environment) => {
      expect(environment?.mcp.application.domain).toBe(`${host}/mcp`);
      expect(urisOf(environment?.mcp)).toEqual([`${host}/mcp`]);
      expect(environment?.mcp.application.allowed_idps).toEqual(['<google-idp-id>']);
    },
  );

  it.each(environments)(
    '%s signs agents on /mcp in with Google or any valid service token as non-identity',
    (_name, _host, environment) => {
      const policies = environment?.mcp.policies ?? [];
      expect(policies).toHaveLength(2);
      expect(policies[0]).toEqual(anyoneWithGoogle);
      expect(policies[1]).toMatchObject({
        decision: 'non_identity',
        include: [{ any_valid_service_token: {} }],
      });
    },
  );
});

describe('FD-12 the migrations reach the database through one service token', () => {
  it('admits only the GitHub migrations service token to the database hostname', () => {
    expect(declaration.migrations.application.domain).toBe('uw-db-production.unfoldingword.us');
    expect(declaration.migrations.policies).toEqual([
      {
        name: 'GitHub migrations service token',
        decision: 'non_identity',
        include: [{ service_token: { token_id: '<github-migrations-service-token-id>' } }],
      },
    ]);
  });
});
