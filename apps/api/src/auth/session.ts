import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { SonoraConfig } from '@sonora/shared';
import type { SecurityRepository } from '../db/repositories.js';

export const SESSION_COOKIE_NAME = 'sonora_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export interface AuthenticatedActor {
  userId: string;
  role: 'owner' | 'approved' | 'dj';
  expiresAt: string;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function signToken(rawToken: string, secret: string): string {
  const sig = crypto.createHmac('sha256', secret).update(rawToken).digest('base64url');
  return `${rawToken}.${sig}`;
}

function verifySignedToken(signedValue: string, secret: string): string | null {
  const dotIndex = signedValue.lastIndexOf('.');
  if (dotIndex <= 0) return null;

  const rawToken = signedValue.slice(0, dotIndex);
  const providedSig = signedValue.slice(dotIndex + 1);
  const expectedSig = crypto.createHmac('sha256', secret).update(rawToken).digest('base64url');

  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  return rawToken;
}

/**
 * Compares a supplied dashboard passcode against the configured secret in constant time.
 */
export function verifyPasscodeConstantTime(supplied: string, configured: string): boolean {
  if (!configured) return false;
  const suppliedHash = crypto.createHash('sha256').update(supplied).digest();
  const configuredHash = crypto.createHash('sha256').update(configured).digest();
  return crypto.timingSafeEqual(suppliedHash, configuredHash);
}

export function createSessionCookie(
  reply: FastifyReply,
  config: SonoraConfig,
  securityRepo: SecurityRepository,
  userId = 'local-owner',
  role: AuthenticatedActor['role'] = 'owner'
): { expiresAt: string } {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

  securityRepo.createSession(tokenHash, userId, role, expiresAt);

  const signed = signToken(rawToken, config.dashboard.sessionSecret);
  reply.setCookie(SESSION_COOKIE_NAME, signed, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: config.dashboard.origin.startsWith('https://'),
    maxAge: Math.floor(SESSION_TTL_MS / 1000)
  });

  return { expiresAt };
}

export function clearSessionCookie(
  request: FastifyRequest,
  reply: FastifyReply,
  config: SonoraConfig,
  securityRepo: SecurityRepository
): void {
  const signed = request.cookies?.[SESSION_COOKIE_NAME];
  if (signed) {
    const rawToken = verifySignedToken(signed, config.dashboard.sessionSecret);
    if (rawToken) {
      securityRepo.deleteSession(sha256Hex(rawToken));
    }
  }
  reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
}

export function computeBridgeAuthToken(secret: string): string {
  return crypto.createHmac('sha256', secret).update('sonora-bot-bridge-v1').digest('hex');
}

export function computeBotBridgeHmac(secret: string): string {
  return crypto.createHmac('sha256', secret).update('sonora-community-hmac-v1').digest('hex');
}

export function verifyBridgeAuthToken(token: string | undefined | null, secret: string): boolean {
  if (typeof token !== 'string' || !token.trim()) return false;
  const t1 = computeBridgeAuthToken(secret);
  const t2 = computeBotBridgeHmac(secret);
  return token.trim() === t1 || token.trim() === t2;
}

export function resolveSessionFromRequest(
  request: FastifyRequest,
  config: SonoraConfig,
  securityRepo: SecurityRepository,
  secondaryOwnerChecker?: (userId: string) => boolean
): AuthenticatedActor | null {
  const bridgeAuthHeader = request.headers['x-sonora-bridge-auth'];
  if (typeof bridgeAuthHeader === 'string' && verifyBridgeAuthToken(bridgeAuthHeader, config.dashboard.sessionSecret)) {
    const actorIdHeader = (request.headers['x-sonora-actor-id'] as string) || config.discord.ownerIds[0] || 'owner';
    const isOwnerHeader =
      config.discord.ownerIds.includes(actorIdHeader) ||
      actorIdHeader === 'local-owner' ||
      Boolean(secondaryOwnerChecker?.(actorIdHeader));
    return {
      userId: actorIdHeader,
      role: isOwnerHeader ? 'owner' : 'approved',
      expiresAt: new Date(Date.now() + 86400000).toISOString()
    };
  }

  const signed = request.cookies?.[SESSION_COOKIE_NAME];
  if (!signed) return null;

  const rawToken = verifySignedToken(signed, config.dashboard.sessionSecret);
  if (!rawToken) return null;

  const record = securityRepo.getSession(sha256Hex(rawToken));
  if (!record) return null;

  const isOwner =
    config.discord.ownerIds.includes(record.userId) ||
    record.userId === 'local-owner' ||
    Boolean(secondaryOwnerChecker?.(record.userId));
  const role: AuthenticatedActor['role'] = isOwner ? 'owner' : 'approved';

  return {
    userId: record.userId,
    role,
    expiresAt: record.expiresAt
  };
}

export function isAllowedCsrfOrigin(request: FastifyRequest, config: SonoraConfig): boolean {
  const origin = request.headers.origin;
  const secFetchSite = request.headers['sec-fetch-site'];

  if (typeof secFetchSite === 'string' && secFetchSite === 'cross-site') {
    return false;
  }

  if (!origin) {
    return true;
  }

  const allowedOrigins = new Set<string>([
    config.dashboard.origin,
    `http://localhost:${config.appPort}`,
    `http://127.0.0.1:${config.appPort}`,
    `http://localhost:${config.apiPort}`,
    `http://127.0.0.1:${config.apiPort}`
  ]);

  return allowedOrigins.has(origin);
}
