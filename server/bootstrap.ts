import crypto from 'crypto';
import { hashScopedToken } from './auth.ts';
import { asyncDb } from './db.ts';
import { acquirePgAdvisoryXactLock, type AsyncDatabase } from './db-adapter.ts';
import { logAudit } from './repositories/coreRepository.ts';
import {
  countActivatedAdmins,
  findFirstUnactivatedAdmin,
  setAdminBootstrapToken,
} from './repositories/userRepository.ts';
import { nowUtcSql, parseUtcTimestampMs } from './time.ts';

const BOOTSTRAP_TTL_MS = 24 * 60 * 60 * 1000;
const PLACEHOLDER_ORIGINS = new Set(['MY_APP_URL', 'REPLACE_ME', 'CHANGE_ME']);

export type OriginResolution =
  | { ok: true; origin: string; source: 'env' | 'local_opt_in' }
  | { ok: false; reason: string; errorMessage: string };

export function resolvePublicOrigin(options?: {
  env?: NodeJS.ProcessEnv;
  port?: number;
}): OriginResolution {
  const env = options?.env ?? process.env;
  const port = Number(options?.port || env.PORT || 3000);
  const configuredCandidate = (env.APP_URL || env.PUBLIC_APP_URL || '').trim();

const rawCandidate =
  configuredCandidate && !PLACEHOLDER_ORIGINS.has(configuredCandidate.toUpperCase())
    ? configuredCandidate
    : 'https://proprent-amber.vercel.app';
  const isProduction = env.NODE_ENV === 'production';
  const isHostedContainer = Boolean(
    env.K_SERVICE || env.CLOUD_RUN_JOB || env.CLOUD_RUN_EXECUTION
  );

  if (rawCandidate && !PLACEHOLDER_ORIGINS.has(rawCandidate.toUpperCase())) {
    let parsed: URL;
    try {
      parsed = new URL(rawCandidate);
    } catch {
      const msg = `[PropRent Bootstrap ERROR] Cannot print admin activation link: APP_URL ("${rawCandidate}") is not a valid URL. Set APP_URL to your externally reachable https:// origin and run: npx tsx server/bootstrap-admin.ts --reissue`;
      return { ok: false, reason: 'invalid_url', errorMessage: msg };
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      const msg = `[PropRent Bootstrap ERROR] Cannot print admin activation link: APP_URL must use http: or https: (got ${parsed.protocol}). Set APP_URL and run: npx tsx server/bootstrap-admin.ts --reissue`;
      return { ok: false, reason: 'invalid_protocol', errorMessage: msg };
    }

    if (isProduction) {
      const host = parsed.hostname.toLowerCase();
      if (parsed.protocol !== 'https:') {
        const msg = `[PropRent Bootstrap ERROR] Cannot print admin activation link in production: APP_URL must use https:// (got ${parsed.origin}). Configure APP_URL="https://your-domain" and run: npx tsx server/bootstrap-admin.ts --reissue`;
        return { ok: false, reason: 'insecure_production_protocol', errorMessage: msg };
      }
      if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0') {
        const msg = `[PropRent Bootstrap ERROR] Cannot print admin activation link in production: APP_URL must not point to loopback host (${host}). Configure APP_URL to your public https:// origin and run: npx tsx server/bootstrap-admin.ts --reissue`;
        return { ok: false, reason: 'loopback_in_production', errorMessage: msg };
      }
    }

    return { ok: true, origin: parsed.origin, source: 'env' };
  }

  if (
    !isProduction &&
    !isHostedContainer &&
    env.BOOTSTRAP_ALLOW_LOCALHOST === 'true'
  ) {
    return {
      ok: true,
      origin: `http://localhost:${Number.isFinite(port) && port > 0 ? Math.trunc(port) : 3000}`,
      source: 'local_opt_in',
    };
  }

  const reason = rawCandidate ? 'placeholder_app_url' : 'missing_app_url';
  const msg = `[PropRent Bootstrap ERROR] Cannot print admin activation link: APP_URL is missing or placeholder (${isProduction ? 'production' : 'hosted/unconfigured development'}). Configure APP_URL to the externally reachable application URL and run: npx tsx server/bootstrap-admin.ts --reissue`;
  return { ok: false, reason, errorMessage: msg };
}

export type BootstrapResult =
  | { status: 'already_activated' }
  | { status: 'no_admin_account'; error: string }
  | { status: 'pending_existing'; email: string; expiresAt: string }
  | { status: 'origin_error'; error: string }
  | { status: 'issued' | 'reissued'; email: string; expiresAt: string; url: string };

interface BootstrapOptions {
  database?: AsyncDatabase;
  env?: NodeJS.ProcessEnv;
  port?: number;
  now?: Date;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
}

export async function ensureFirstAdminBootstrap(
  options?: BootstrapOptions
): Promise<BootstrapResult> {
  const database = options?.database ?? asyncDb;
  const env = options?.env ?? process.env;
  const port = options?.port ?? Number(env.PORT || 3000);
  const now = options?.now ?? new Date();
  const stdout = options?.stdout ?? ((line: string) => console.log(line));
  const stderr = options?.stderr ?? ((line: string) => console.error(line));

  const outcome = await database.transaction(
    async (tx): Promise<BootstrapResult> => {
      await acquirePgAdvisoryXactLock(tx, 'proprent:admin_bootstrap');
      const activatedCount = await countActivatedAdmins(tx);

      if (activatedCount > 0) {
        return { status: 'already_activated' };
      }

      const admin = await findFirstUnactivatedAdmin(tx, { forUpdate: true });

      if (!admin) {
        const error =
          '[PropRent Bootstrap ERROR] No unactivated Admin account exists to bootstrap. Seed the database or create an Admin record.';
        return { status: 'no_admin_account', error };
      }

      const existingExpMs = admin.reset_token_expires_at
        ? parseUtcTimestampMs(admin.reset_token_expires_at)
        : null;

      if (
        admin.reset_token_hash &&
        admin.reset_token_hash.startsWith('invite:') &&
        existingExpMs !== null &&
        existingExpMs > now.getTime()
      ) {
        return {
          status: 'pending_existing',
          email: admin.email,
          expiresAt: admin.reset_token_expires_at!,
        };
      }

      const originRes = resolvePublicOrigin({ env, port });
      if (!originRes.ok) {
        return { status: 'origin_error', error: originRes.errorMessage };
      }

      const rawToken = crypto.randomBytes(24).toString('base64url');
      const tokenHash = hashScopedToken('invite', rawToken);
      const expiresAt = nowUtcSql(new Date(now.getTime() + BOOTSTRAP_TTL_MS));
      const reason = admin.reset_token_hash ? 'expired_reissue' : 'initial';

      await setAdminBootstrapToken(admin.id, tokenHash, expiresAt, tx);

      await logAudit(
        {
          actorId: null,
          action: 'ADMIN_BOOTSTRAP_TOKEN_ISSUED',
          entityType: 'User',
          entityId: admin.id,
          summary: `Issued single-use 24-hour bootstrap invitation token for initial Admin (${admin.email}).`,
          metadata: { reason, target_email: admin.email, expires_at: expiresAt },
        },
        tx
      );

      const url = `${originRes.origin}/#invite=${rawToken}&email=${encodeURIComponent(admin.email)}`;
      return {
        status: 'issued',
        email: admin.email,
        expiresAt,
        url,
      };
    },
    { immediate: true }
  );

  if (outcome.status === 'issued') {
    stdout('');
    stdout('========================================================================');
    stdout('[PropRent Initial Admin Bootstrap]');
    stdout(`Admin account (${outcome.email}) requires first-time activation.`);
    stdout(`Single-use activation URL (expires ${outcome.expiresAt} UTC):`);
    stdout(`  ${outcome.url}`);
    stdout('If this output is lost before activation, run: npx tsx server/bootstrap-admin.ts --reissue');
    stdout('========================================================================');
    stdout('');
  } else if (outcome.status === 'pending_existing') {
    stdout(
      `[PropRent Bootstrap] First Admin activation is still pending for ${outcome.email} (valid token expires ${outcome.expiresAt} UTC). If lost, run: npx tsx server/bootstrap-admin.ts --reissue`
    );
  } else if (outcome.status === 'origin_error' || outcome.status === 'no_admin_account') {
    stderr(outcome.error);
  }

  return outcome;
}

export async function reissueFirstAdminBootstrap(
  options?: BootstrapOptions
): Promise<BootstrapResult> {
  const database = options?.database ?? asyncDb;
  const env = options?.env ?? process.env;
  const port = options?.port ?? Number(env.PORT || 3000);
  const now = options?.now ?? new Date();
  const stdout = options?.stdout ?? ((line: string) => console.log(line));
  const stderr = options?.stderr ?? ((line: string) => console.error(line));

  const outcome = await database.transaction(
    async (tx): Promise<BootstrapResult> => {
      await acquirePgAdvisoryXactLock(tx, 'proprent:admin_bootstrap');
      const activatedCount = await countActivatedAdmins(tx);

      if (activatedCount > 0) {
        return {
          status: 'no_admin_account',
          error:
            '[PropRent Bootstrap ERROR] Refusing CLI reissue: an activated Admin account already exists. Manage users from Administration.',
        };
      }

      const admin = await findFirstUnactivatedAdmin(tx, { forUpdate: true });

      if (!admin) {
        return {
          status: 'no_admin_account',
          error: '[PropRent Bootstrap ERROR] No unactivated Admin account found in database.',
        };
      }

      const originRes = resolvePublicOrigin({ env, port });
      if (!originRes.ok) {
        return { status: 'origin_error', error: originRes.errorMessage };
      }

      const rawToken = crypto.randomBytes(24).toString('base64url');
      const tokenHash = hashScopedToken('invite', rawToken);
      const expiresAt = nowUtcSql(new Date(now.getTime() + BOOTSTRAP_TTL_MS));

      await setAdminBootstrapToken(admin.id, tokenHash, expiresAt, tx);

      await logAudit(
        {
          actorId: null,
          action: 'ADMIN_BOOTSTRAP_TOKEN_REISSUED_CLI',
          entityType: 'User',
          entityId: admin.id,
          summary: `Re-issued single-use 24-hour bootstrap invitation token via operator CLI for ${admin.email}.`,
          metadata: { target_email: admin.email, expires_at: expiresAt },
        },
        tx
      );

      const url = `${originRes.origin}/#invite=${rawToken}&email=${encodeURIComponent(admin.email)}`;
      return {
        status: 'reissued',
        email: admin.email,
        expiresAt,
        url,
      };
    },
    { immediate: true }
  );

  if (outcome.status === 'reissued') {
    stdout('');
    stdout('========================================================================');
    stdout('[PropRent Initial Admin Bootstrap — CLI Reissue]');
    stdout(`Previous pending token for ${outcome.email} has been invalidated.`);
    stdout(`New single-use activation URL (expires ${outcome.expiresAt} UTC):`);
    stdout(`  ${outcome.url}`);
    stdout('========================================================================');
    stdout('');
  } else if (outcome.status === 'origin_error' || outcome.status === 'no_admin_account') {
    stderr(outcome.error);
  }

  return outcome;
}
