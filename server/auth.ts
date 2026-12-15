import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { asyncDb } from './db.ts';
import type { DbExecutor } from './db-adapter.ts';
import { findAuthUserById, getUserAuthStatus } from './repositories/userRepository.ts';

export type RoleName = 'Admin' | 'Property Owner' | 'Property Manager' | 'Tenant' | 'Contractor';

export interface AuthUser {
  id: number;
  role_id: number;
  role_name: RoleName;
  email: string;
  full_name: string;
  phone: string;
  status: string;
  company_name: string;
  specialty: string;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUser;
    }
  }
}

export const SESSION_COOKIE_NAME = 'proprent_session';
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const TOKEN_TTL_SECONDS = Math.floor(TOKEN_TTL_MS / 1000);
const MIN_SESSION_SECRET_LENGTH = 32;
const PLACEHOLDER_SESSION_SECRETS = new Set([
  'MY_SESSION_SECRET',
  'REPLACE_ME',
  'CHANGE_ME',
  'SECRET',
  'DEV_SECRET',
]);

let ephemeralFallbackSecret: string | null = null;
let warnedEphemeralSecret = false;

export function isPersistentSessionSecretValid(rawSecret: string | undefined): boolean {
  const trimmed = (rawSecret || '').trim();
  if (trimmed.length < MIN_SESSION_SECRET_LENGTH) {
    return false;
  }
  if (PLACEHOLDER_SESSION_SECRETS.has(trimmed.toUpperCase())) {
    return false;
  }
  return true;
}

export function resolveSessionSecret(env: NodeJS.ProcessEnv = process.env): string {
  const configured = (env.SESSION_SECRET || '').trim();
  if (isPersistentSessionSecretValid(configured)) {
    return configured;
  }

  if (!warnedEphemeralSecret) {
    warnedEphemeralSecret = true;
    console.warn(
      `[PropRent Auth WARNING] SESSION_SECRET is not configured (or under 32 chars) in ${env.NODE_ENV || 'development'}. Using an in-memory ephemeral secret for this process; active sessions will reset on server restart.`
    );
  }
  if (!ephemeralFallbackSecret) {
    ephemeralFallbackSecret = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralFallbackSecret;
}

export function validateSessionSecretConfig(env: NodeJS.ProcessEnv = process.env): {
  persistent: boolean;
} {
  resolveSessionSecret(env);
  return { persistent: isPersistentSessionSecretValid(env.SESSION_SECRET) };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (typeof password !== 'string' || typeof storedHash !== 'string' || !password || !storedHash) {
    return false;
  }
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex || keyHex.length % 2 !== 0 || !/^[a-f0-9]+$/i.test(keyHex)) {
    return false;
  }
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (keyBuf.length === 0) return false;
    const derived = crypto.scryptSync(password, salt, keyBuf.length);
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
  } catch {
    return false;
  }
}

export function hashResetToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export type TokenPurpose = 'invite' | 'reset';

export function hashScopedToken(purpose: TokenPurpose, rawToken: string): string {
  return `${purpose}:${hashResetToken(rawToken)}`;
}

export function verifyScopedToken(
  storedHash: string | null | undefined,
  purpose: TokenPurpose,
  rawToken: string,
  options?: { allowLegacyUnprefixedReset?: boolean }
): boolean {
  if (!storedHash || !rawToken) return false;
  const trimmedToken = rawToken.trim();
  if (!trimmedToken) return false;

  const expectedScoped = hashScopedToken(purpose, trimmedToken);
  const storedBuf = Buffer.from(storedHash, 'utf8');
  const expectedBuf = Buffer.from(expectedScoped, 'utf8');
  if (storedBuf.length === expectedBuf.length && crypto.timingSafeEqual(storedBuf, expectedBuf)) {
    return true;
  }

  if (
    purpose === 'reset' &&
    options?.allowLegacyUnprefixedReset &&
    /^[a-f0-9]{64}$/i.test(storedHash)
  ) {
    const legacyHash = hashResetToken(trimmedToken);
    const legacyBuf = Buffer.from(legacyHash, 'utf8');
    return storedBuf.length === legacyBuf.length && crypto.timingSafeEqual(storedBuf, legacyBuf);
  }

  return false;
}

export function signSessionToken(
  userId: number,
  email: string,
  secret: string = resolveSessionSecret()
): string {
  const payload = Buffer.from(
    JSON.stringify({
      uid: userId,
      email,
      exp: Date.now() + TOKEN_TTL_MS,
      nonce: crypto.randomBytes(8).toString('hex'),
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(
  token: string,
  secret: string = resolveSessionSecret()
): { uid: number; email: string; exp: number } | null {
  if (typeof token !== 'string' || !token) return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const payload = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid: number;
      email: string;
      exp: number;
    };
    if (!parsed.uid || !parsed.exp || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!name) continue;
    try {
      cookies[name] = decodeURIComponent(rawVal);
    } catch {
      cookies[name] = rawVal;
    }
  }
  return cookies;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const xfProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return xfProto === 'https';
}

function serializeSessionCookie(req: Request, value: string, maxAgeSeconds: number): string {
  const https = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (https) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  res.append('Set-Cookie', serializeSessionCookie(req, token, TOKEN_TTL_SECONDS));
}

export function clearSessionCookie(req: Request, res: Response): void {
  res.append('Set-Cookie', serializeSessionCookie(req, '', 0));
}

export function extractRequestSessionToken(req: Request): {
  token: string | null;
  source: 'bearer' | 'cookie' | null;
} {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return { token, source: 'bearer' };
  }
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME]?.trim();
  if (cookieToken) {
    return { token: cookieToken, source: 'cookie' };
  }
  return { token: null, source: null };
}

function isCookieCsrfSafe(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }

  const xRequestedWith = String(req.headers['x-requested-with'] || '').trim();
  if (xRequestedWith === 'XMLHttpRequest') {
    return true;
  }

  const rawOrigin = String(req.headers.origin || '').trim();
  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  if (rawOrigin && hostHeader) {
    try {
      const originHost = new URL(rawOrigin).host.toLowerCase();
      if (originHost === hostHeader) {
        return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}

export async function getOptionalAuthUser(req: Request): Promise<AuthUser | null> {
  const { token } = extractRequestSessionToken(req);
  if (!token) return null;
  const claims = verifySessionToken(token);
  if (!claims) return null;
  const statusRow = await getUserAuthStatus(claims.uid);
  const user = await loadAuthUserById(claims.uid);
  if (!user || !statusRow || statusRow.status !== 'Active' || !statusRow.is_activated) {
    return null;
  }
  return user;
}

export async function loadAuthUserById(
  userId: number,
  executor: DbExecutor = asyncDb
): Promise<AuthUser | null> {
  return findAuthUserById(userId, executor);
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { token, source } = extractRequestSessionToken(req);
    if (!token || !source) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (source === 'cookie' && !isCookieCsrfSafe(req)) {
      res.status(403).json({ error: 'Cross-site request validation failed.' });
      return;
    }
    const claims = verifySessionToken(token);
    if (!claims) {
      res.status(401).json({ error: 'Session is invalid or expired. Please sign in again.' });
      return;
    }
    const statusRow = await getUserAuthStatus(claims.uid);
    const user = await loadAuthUserById(claims.uid);
    if (!user || !statusRow || statusRow.status !== 'Active' || !statusRow.is_activated) {
      res.status(401).json({ error: 'Account is inactive, unactivated, or unavailable.' });
      return;
    }
    req.authUser = user;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...roles: RoleName[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!roles.includes(req.authUser.role_name)) {
      res.status(403).json({ error: 'You do not have permission to perform this action.' });
      return;
    }
    next();
  };
}
