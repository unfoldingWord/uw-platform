import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import type { Bindings } from '../env.ts';

export const ACCESS_JWT_HEADER = 'cf-access-jwt-assertion';

export type AccessConfig = { readonly teamDomain: string; readonly audience: string };
export type AccessIdentity =
  | { readonly kind: 'person'; readonly email: string; readonly issuedAt: Date | null }
  | { readonly kind: 'service'; readonly clientId: string };

const teamDomainPattern = /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/;

const nameableClientId = /^[^A-Za-z0-9_]*[A-Za-z0-9]/;

const claimsSchema = z.object({
  email: z.preprocess((value) => (value === '' ? undefined : value), z.email().optional()),
  common_name: z.string().min(1).max(200).regex(nameableClientId).optional(),
  iat: z.number().int().nonnegative().optional(),
});

const badTokenErrors = [
  errors.JWTExpired,
  errors.JWTClaimValidationFailed,
  errors.JWSSignatureVerificationFailed,
  errors.JWSInvalid,
  errors.JWTInvalid,
  errors.JWKSNoMatchingKey,
  errors.JWKSMultipleMatchingKeys,
  errors.JOSENotSupported,
  errors.JOSEAlgNotAllowed,
];

function isBadToken(error: unknown): boolean {
  return badTokenErrors.some((kind) => error instanceof kind);
}

const keySets = new Map<string, JWTVerifyGetKey>();

export type AccessSurface = 'app' | 'mcp';

const MCP_PATH = '/mcp';

export function surfaceOf(path: string): AccessSurface {
  return path === MCP_PATH || path.startsWith(`${MCP_PATH}/`) ? 'mcp' : 'app';
}

function audienceOf(env: Bindings, surface: AccessSurface): string | undefined {
  return surface === 'mcp' ? env.ACCESS_MCP_AUD : env.ACCESS_AUD;
}

export function accessConfigFrom(
  env: Bindings,
  surface: AccessSurface = 'app',
): AccessConfig | null {
  const teamDomain = env.ACCESS_TEAM_DOMAIN;
  const audience = audienceOf(env, surface);
  if (!teamDomain || !audience || !teamDomainPattern.test(teamDomain)) return null;
  if (env.ACCESS_MCP_AUD === env.ACCESS_AUD) return null;
  return { teamDomain, audience };
}

export function remoteAccessKeys(config: AccessConfig): JWTVerifyGetKey {
  const cached = keySets.get(config.teamDomain);
  if (cached) return cached;
  const created = createRemoteJWKSet(new URL(`${config.teamDomain}/cdn-cgi/access/certs`));
  keySets.set(config.teamDomain, created);
  return created;
}

export async function verifyAccessJwt(
  token: string,
  config: AccessConfig,
  keys: JWTVerifyGetKey,
): Promise<AccessIdentity | null> {
  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer: config.teamDomain,
      audience: config.audience,
      algorithms: ['RS256'],
      requiredClaims: ['exp'],
    });
    const claims = claimsSchema.safeParse(payload);
    if (!claims.success) return null;
    const { email, iat } = claims.data;
    if (email) {
      const issuedAt = iat === undefined ? null : new Date(iat * 1000);
      return { kind: 'person', email: email.toLowerCase(), issuedAt };
    }
    if (claims.data.common_name) return { kind: 'service', clientId: claims.data.common_name };
    return null;
  } catch (error) {
    if (isBadToken(error)) return null;
    throw error;
  }
}
