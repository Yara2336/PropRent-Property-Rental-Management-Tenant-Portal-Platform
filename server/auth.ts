import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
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

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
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
let warnedGeneratedSecret = false;
let resolvedSecretCache: string | null = null;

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

const DEFAULT_SESSION_SECRET_FILE = 'proprent-session-secret';

function readSessionSecretFile(filePath: string): string | null {
  try {
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    return isPersistentSessionSecretValid(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeSessionSecretFile(filePath: string, secret: string): boolean {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, `${secret}\n`, { encoding: 'utf8', mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Generates a strong secret once and persists it (mode 0600) so sessions keep
 * working across restarts when SESSION_SECRET is not configured. Used where
 * writing is allowed (the OS temp directory is always writable on Prisma
 * Compute, whose own Service folder is read-only).
 */
function getOrCreateFilePersistedSessionSecret(): {
  secret: string;
  filePath: string;
  created: boolean;
} | null {
  const filePath = path.resolve(
    process.env.SESSION_SECRET_FILE || path.join(os.tmpdir(), DEFAULT_SESSION_SECRET_FILE)
  );
  const existing = readSessionSecretFile(filePath);
  if (existing) {
    return { secret: existing, filePath, created: false };
  }
  const generated = crypto.randomBytes(32).toString('hex');
  if (!writeSessionSecretFile(filePath, generated)) {
    return null;
  }
  return { secret: generated, filePath, created: true };
}

export function resolveSessionSecret(env: NodeJS.ProcessEnv = process.env): string {
  // The resolved secret is stable for the process's environment; cache it so
  // token signing/verification does not touch the secret file per request.
  const cacheable = env === process.env;
  if (cacheable && resolvedSecretCache) {
    return resolvedSecretCache;
  }

  const configured = (env.SESSION_SECRET || '').trim();
  if (isPersistentSessionSecretValid(configured)) {
    if (cacheable) {
      resolvedSecretCache = configured;
    }
    return configured;
  }

  if (env.NODE_ENV === 'production') {
    // A secret that was explicitly configured but is invalid stays a hard
    // error: it almost certainly means a deployment misconfiguration.
    if (configured) {
      throw new Error(
        '[PropRent Auth ERROR] Persistent SESSION_SECRET (at least 32 characters, non-placeholder) must be configured in production.'
      );
    }
    // Unconfigured: generate a strong secret once and persist it so sessions
    // survive restarts instead of refusing to boot.
    const persisted = getOrCreateFilePersistedSessionSecret();
    if (persisted) {
      if (!warnedGeneratedSecret) {
        warnedGeneratedSecret = true;
        console.warn(
          persisted.created
            ? `[PropRent Auth WARNING] SESSION_SECRET is not configured. Generated a persistent secret at ${persisted.filePath}; set SESSION_SECRET in the environment to control it explicitly.`
            : `[PropRent Auth WARNING] SESSION_SECRET is not configured. Using the persistent secret file at ${persisted.filePath}; set SESSION_SECRET in the environment to control it explicitly.`
        );
      }
      if (cacheable) {
        resolvedSecretCache = persisted.secret;
      }
      return persisted.secret;
    }
    console.error(
      '[PropRent Auth ERROR] SESSION_SECRET is not configured and no writable location was found to persist a generated one; falling back to an ephemeral in-memory secret. Active sessions will reset on server restart.'
    );
  }

  if (!warnedEphemeralSecret) {
    warnedEphemeralSecret = true;
    console.warn(
      '[PropRent Auth WARNING] SESSION_SECRET is not configured (or under 32 chars). Falling back to an ephemeral in-memory secret; active sessions will reset on server restart.'
    );
  }
  if (!ephemeralFallbackSecret) {
    ephemeralFallbackSecret = crypto.randomBytes(32).toString('hex');
  }
  if (cacheable) {
    resolvedSecretCache = ephemeralFallbackSecret;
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
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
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

export async function loadAuthUserById(
  userId: number,
  executor: DbExecutor = asyncDb
): Promise<AuthUser | null> {
  return findAuthUserById(userId, executor);
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const token = authHeader.slice(7).trim();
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
