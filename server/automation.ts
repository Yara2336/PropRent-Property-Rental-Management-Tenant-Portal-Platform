import { asyncDb } from './db.ts';
import { acquirePgAdvisoryXactLock, type AsyncDatabase, type DbExecutor } from './db-adapter.ts';
import { createNotification } from './repositories/coreRepository.ts';
import { resolvePropertyManagerOrAdminRecipients } from './repositories/userRepository.ts';
import { isReservationLinkedEnquiry, processReservationLifecycle } from './reservations.ts';
import { getAppTimeZone, hoursElapsedSinceUtc, nowUtcIso, parseUtcTimestampMs } from './time.ts';

export const DEFAULT_AUTOMATION_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_STARTUP_DELAY_MS = 5 * 1000; // 5 seconds
export const DEFAULT_MAX_RETRIES = 3;
export const DEFAULT_BACKOFF_MS = [
  15 * 60 * 1000, // Retry 1 after 15 minutes
  60 * 60 * 1000, // Retry 2 after 1 hour
  240 * 60 * 1000, // Retry 3 after 4 hours
] as const;

export function isInProcessSchedulerDisabled(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const raw = (env.DISABLE_IN_PROCESS_SCHEDULER || '').trim().toLowerCase();
  return raw === 'true' || raw === '1';
}

export type AutomationTrigger = 'startup' | 'interval' | 'manual' | 'test';

export interface AutomationJobContext {
  now: Date;
  timeZone: string;
  trigger: AutomationTrigger;
}

export interface AutomationJobStats {
  processed: number;
  succeeded: number;
  skipped: number;
  failed: number;
}

export interface AutomationJobDefinition {
  name: string;
  description: string;
  run: (ctx: AutomationJobContext) => AutomationJobStats | Promise<AutomationJobStats>;
  retryItem?: (
    failure: AutomationFailureRecord,
    ctx: AutomationJobContext
  ) => AutomationItemOutcome | Promise<AutomationItemOutcome>;
}

export interface AutomationItemParams<T = unknown> {
  job: string;
  action: string;
  entityType: string;
  entityId: number | null;
  idempotencyKey: string;
  summary: string;
  metadata?: Record<string, unknown>;
  maxRetries?: number;
  now?: Date;
  backoffMsList?: readonly number[];
  shouldSkip?: (tx: DbExecutor) => boolean | Promise<boolean>;
  run: (tx: DbExecutor) => T | Promise<T>;
}

export interface AutomationItemOutcome<T = unknown> {
  status: 'executed' | 'skipped' | 'failed';
  result?: T;
  error?: string;
  retryCount?: number;
  failureStatus?: 'pending_retry' | 'exhausted';
}

export interface AutomationFailureRecord {
  auditEventId: number;
  job: string;
  targetAction: string;
  entityType: string;
  entityId: number | null;
  idempotencyKey: string;
  retryCount: number;
  maxRetries: number;
  status: 'pending_retry' | 'exhausted';
  lastError: string;
  nextRetryAt: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface AutomationCycleSummary {
  trigger: AutomationTrigger;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  skipped: boolean;
  reason?: string;
  timeZone: string;
  jobsRun: Array<{
    name: string;
    stats: AutomationJobStats;
  }>;
  retriesAttempted: number;
  retriesSucceeded: number;
  retriesFailed: number;
}

export interface AutomationSchedulerOptions {
  intervalMs?: number;
  startupDelayMs?: number;
  runCatchUpOnStart?: boolean;
}

export interface AutomationEngineStatus {
  schedulerStarted: boolean;
  isCycleRunning: boolean;
  timeZone: string;
  registeredJobs: string[];
  lastCycleSummary: AutomationCycleSummary | null;
  pendingRetriesCount: number;
  exhaustedFailuresCount: number;
}

function safeParseJson(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function getBackoffDelayMs(
  retryCount: number,
  backoffList: readonly number[] = DEFAULT_BACKOFF_MS
): number {
  const index = Math.min(Math.max(0, retryCount - 1), backoffList.length - 1);
  return backoffList[index] ?? DEFAULT_BACKOFF_MS[DEFAULT_BACKOFF_MS.length - 1];
}

export function createAutomationEngine(database: AsyncDatabase = asyncDb) {
  let schedulerStarted = false;
  let startupTimer: NodeJS.Timeout | null = null;
  let intervalTimer: NodeJS.Timeout | null = null;
  let isCycleRunning = false;
  let inFlightCyclePromise: Promise<AutomationCycleSummary> | null = null;
  let lastCycleSummary: AutomationCycleSummary | null = null;
  const jobs = new Map<string, AutomationJobDefinition>();

  async function hasIdempotencyKey(
    action: string,
    entityType: string,
    entityId: number | null,
    idempotencyKey: string,
    executor: DbExecutor = database
  ): Promise<boolean> {
    const rows =
      entityId === null
        ? await executor.all<{ metadata_json: string | null }>(
            `SELECT metadata_json FROM "AuditEvent"
             WHERE action = ? AND entity_type = ? AND entity_id IS NULL`,
            action,
            entityType
          )
        : await executor.all<{ metadata_json: string | null }>(
            `SELECT metadata_json FROM "AuditEvent"
             WHERE action = ? AND entity_type = ? AND entity_id = ?`,
            action,
            entityType,
            entityId
          );

    for (const row of rows) {
      const meta = safeParseJson(row.metadata_json);
      if (meta.idempotency_key === idempotencyKey) {
        return true;
      }
    }
    return false;
  }

  async function insertAuditRow(
    params: {
      action: string;
      entityType: string;
      entityId: number | null;
      summary: string;
      metadata: Record<string, unknown>;
    },
    executor: DbExecutor = database
  ): Promise<number> {
    const res = await executor.insert(
      `INSERT INTO "AuditEvent" (actor_id, action, entity_type, entity_id, summary, metadata_json, ip_address)
       VALUES (NULL, ?, ?, ?, ?, ?, 'automation')`,
      params.action,
      params.entityType,
      params.entityId,
      params.summary,
      JSON.stringify(params.metadata)
    );
    return res.lastInsertRowid;
  }

  async function getLatestFailureAttemptCount(
    job: string,
    idempotencyKey: string,
    entityType: string,
    entityId: number | null,
    executor: DbExecutor = database
  ): Promise<number> {
    const rows =
      entityId === null
        ? await executor.all<{ action: string; metadata_json: string | null }>(
            `SELECT action, metadata_json FROM "AuditEvent"
             WHERE action IN ('AUTO_JOB_FAILED', 'AUTO_JOB_RECOVERED')
               AND entity_type = ?
               AND entity_id IS NULL
             ORDER BY id DESC`,
            entityType
          )
        : await executor.all<{ action: string; metadata_json: string | null }>(
            `SELECT action, metadata_json FROM "AuditEvent"
             WHERE action IN ('AUTO_JOB_FAILED', 'AUTO_JOB_RECOVERED')
               AND entity_type = ?
               AND entity_id = ?
             ORDER BY id DESC`,
            entityType,
            entityId
          );

    for (const row of rows) {
      const meta = safeParseJson(row.metadata_json);
      if (meta.job === job && meta.idempotency_key === idempotencyKey) {
        if (row.action === 'AUTO_JOB_RECOVERED') {
          return 0;
        }
        return Number(meta.retry_count ?? 0);
      }
    }
    return 0;
  }

  async function hasUnresolvedFailure(
    job: string,
    idempotencyKey: string,
    entityType: string,
    entityId: number | null,
    executor: DbExecutor = database
  ): Promise<boolean> {
    return (await getLatestFailureAttemptCount(job, idempotencyKey, entityType, entityId, executor)) > 0;
  }

  async function recordAutomationFailure(params: {
    job: string;
    targetAction: string;
    entityType: string;
    entityId: number | null;
    idempotencyKey: string;
    errorMessage: string;
    maxRetries: number;
    backoffMsList: readonly number[];
    payload?: Record<string, unknown>;
    now: Date;
  }): Promise<{
    retryCount: number;
    failureStatus: 'pending_retry' | 'exhausted';
    nextRetryAt: string | null;
  }> {
    const previousRetries = await getLatestFailureAttemptCount(
      params.job,
      params.idempotencyKey,
      params.entityType,
      params.entityId
    );
    const retryCount = previousRetries + 1;
    const isExhausted = retryCount >= params.maxRetries;
    const failureStatus: 'pending_retry' | 'exhausted' = isExhausted
      ? 'exhausted'
      : 'pending_retry';
    const nextRetryAt = isExhausted
      ? null
      : nowUtcIso(
          new Date(
            params.now.getTime() + getBackoffDelayMs(retryCount, params.backoffMsList)
          )
        );

    await insertAuditRow({
      action: 'AUTO_JOB_FAILED',
      entityType: params.entityType,
      entityId: params.entityId,
      summary: `Automation "${params.job}" failed (${retryCount}/${params.maxRetries}): ${params.errorMessage}`,
      metadata: {
        job: params.job,
        target_action: params.targetAction,
        idempotency_key: params.idempotencyKey,
        retry_count: retryCount,
        max_retries: params.maxRetries,
        status: failureStatus,
        last_error: params.errorMessage,
        next_retry_at: nextRetryAt,
        payload: params.payload ?? {},
      },
    });

    return { retryCount, failureStatus, nextRetryAt };
  }

  /**
   * Executes one atomic automation unit inside an immediate transaction.
   * - Acquires serialized write lock before reading AuditEvent idempotency keys.
   * - If business work throws, transaction rolls back cleanly.
   * - Failure logging occurs strictly OUTSIDE the rolled-back transaction so errors persist.
   */
  async function executeAutomationItem<T = unknown>(
    params: AutomationItemParams<T>
  ): Promise<AutomationItemOutcome<T>> {
    const now = params.now ?? new Date();
    const maxRetries = params.maxRetries ?? DEFAULT_MAX_RETRIES;
    const backoffMsList = params.backoffMsList ?? DEFAULT_BACKOFF_MS;

    try {
      const outcome = await database.transaction(
        async (tx): Promise<{ skipped: boolean; result?: T }> => {
          await acquirePgAdvisoryXactLock(
            tx,
            `proprent:auto:${params.job}:${params.idempotencyKey}`
          );
          if (
            await hasIdempotencyKey(
              params.action,
              params.entityType,
              params.entityId,
              params.idempotencyKey,
              tx
            )
          ) {
            if (
              await hasUnresolvedFailure(
                params.job,
                params.idempotencyKey,
                params.entityType,
                params.entityId,
                tx
              )
            ) {
              await insertAuditRow(
                {
                  action: 'AUTO_JOB_RECOVERED',
                  entityType: params.entityType,
                  entityId: params.entityId,
                  summary: `Automation "${params.job}" marked resolved (already completed).`,
                  metadata: {
                    job: params.job,
                    target_action: params.action,
                    idempotency_key: params.idempotencyKey,
                  },
                },
                tx
              );
            }
            return { skipped: true };
          }

          if (params.shouldSkip && (await params.shouldSkip(tx))) {
            return { skipped: true };
          }

          const result = await params.run(tx);

          await insertAuditRow(
            {
              action: params.action,
              entityType: params.entityType,
              entityId: params.entityId,
              summary: params.summary,
              metadata: {
                ...(params.metadata ?? {}),
                job: params.job,
                idempotency_key: params.idempotencyKey,
              },
            },
            tx
          );

          if (
            await hasUnresolvedFailure(
              params.job,
              params.idempotencyKey,
              params.entityType,
              params.entityId,
              tx
            )
          ) {
            await insertAuditRow(
              {
                action: 'AUTO_JOB_RECOVERED',
                entityType: params.entityType,
                entityId: params.entityId,
                summary: `Automation "${params.job}" recovered on retry.`,
                metadata: {
                  job: params.job,
                  target_action: params.action,
                  idempotency_key: params.idempotencyKey,
                },
              },
              tx
            );
          }

          return { skipped: false, result };
        },
        { immediate: true }
      );

      if (outcome.skipped) {
        return { status: 'skipped' };
      }
      return { status: 'executed', result: outcome.result };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      const failure = await recordAutomationFailure({
        job: params.job,
        targetAction: params.action,
        entityType: params.entityType,
        entityId: params.entityId,
        idempotencyKey: params.idempotencyKey,
        errorMessage: message,
        maxRetries,
        backoffMsList,
        payload: params.metadata,
        now,
      });
      return {
        status: 'failed',
        error: message,
        retryCount: failure.retryCount,
        failureStatus: failure.failureStatus,
      };
    }
  }

  async function listLatestFailures(): Promise<AutomationFailureRecord[]> {
    const rows = await database.all<{
      id: number;
      action: string;
      entity_type: string;
      entity_id: number | null;
      metadata_json: string | null;
      created_at: string;
    }>(
      `SELECT id, action, entity_type, entity_id, metadata_json, created_at
       FROM "AuditEvent"
       WHERE action IN ('AUTO_JOB_FAILED', 'AUTO_JOB_RECOVERED')
       ORDER BY id DESC`
    );

    const latestByKey = new Map<string, AutomationFailureRecord | 'resolved'>();
    for (const row of rows) {
      const meta = safeParseJson(row.metadata_json);
      const job = typeof meta.job === 'string' ? meta.job : '';
      const key = typeof meta.idempotency_key === 'string' ? meta.idempotency_key : '';
      if (!job || !key) continue;
      const mapKey = `${job}::${key}`;
      if (latestByKey.has(mapKey)) continue;

      if (row.action === 'AUTO_JOB_RECOVERED') {
        latestByKey.set(mapKey, 'resolved');
        continue;
      }

      const targetAction =
        typeof meta.target_action === 'string' ? meta.target_action : '';
      if (
        targetAction &&
        (await hasIdempotencyKey(targetAction, row.entity_type, row.entity_id, key))
      ) {
        latestByKey.set(mapKey, 'resolved');
        continue;
      }

      const status =
        meta.status === 'exhausted' ? 'exhausted' : 'pending_retry';

      latestByKey.set(mapKey, {
        auditEventId: row.id,
        job,
        targetAction,
        entityType: row.entity_type,
        entityId: row.entity_id,
        idempotencyKey: key,
        retryCount: Number(meta.retry_count ?? 1),
        maxRetries: Number(meta.max_retries ?? DEFAULT_MAX_RETRIES),
        status,
        lastError: typeof meta.last_error === 'string' ? meta.last_error : 'Unknown error',
        nextRetryAt: typeof meta.next_retry_at === 'string' ? meta.next_retry_at : null,
        payload:
          meta.payload && typeof meta.payload === 'object'
            ? (meta.payload as Record<string, unknown>)
            : {},
        createdAt: row.created_at,
      });
    }

    const active: AutomationFailureRecord[] = [];
    for (const val of latestByKey.values()) {
      if (val !== 'resolved') active.push(val);
    }
    return active;
  }

  async function getPendingRetries(now: Date = new Date()): Promise<AutomationFailureRecord[]> {
    const nowMs = now.getTime();
    const failures = await listLatestFailures();
    return failures.filter((f) => {
      if (f.status !== 'pending_retry') return false;
      if (!f.nextRetryAt) return false;
      const nextMs = parseUtcTimestampMs(f.nextRetryAt);
      return nextMs !== null && nextMs <= nowMs;
    });
  }

  async function runPendingRetries(now: Date = new Date()): Promise<{
    attempted: number;
    succeeded: number;
    failed: number;
  }> {
    const due = await getPendingRetries(now);
    const ctx: AutomationJobContext = {
      now,
      timeZone: getAppTimeZone(),
      trigger: 'interval',
    };
    let attempted = 0;
    let succeeded = 0;
    let failed = 0;

    for (const item of due) {
      const jobDef = jobs.get(item.job);
      if (!jobDef?.retryItem) continue;
      attempted += 1;
      try {
        const outcome = await jobDef.retryItem(item, ctx);
        if (outcome.status === 'executed' || outcome.status === 'skipped') {
          succeeded += 1;
        } else {
          failed += 1;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await recordAutomationFailure({
          job: item.job,
          targetAction: item.targetAction || 'AUTO_RETRY',
          entityType: item.entityType,
          entityId: item.entityId,
          idempotencyKey: item.idempotencyKey,
          errorMessage: msg,
          maxRetries: item.maxRetries,
          backoffMsList: DEFAULT_BACKOFF_MS,
          payload: item.payload,
          now,
        });
        failed += 1;
      }
    }

    return { attempted, succeeded, failed };
  }

  function registerJob(job: AutomationJobDefinition): void {
    jobs.set(job.name, job);
  }

  function clearJobs(): void {
    jobs.clear();
  }

  async function runAutomationCycle(
    trigger: AutomationTrigger = 'manual',
    options?: { now?: Date }
  ): Promise<AutomationCycleSummary> {
    const startMs = Date.now();
    const now = options?.now ?? new Date();
    const timeZone = getAppTimeZone();

    if (isCycleRunning) {
      return {
        trigger,
        startedAt: nowUtcIso(now),
        finishedAt: nowUtcIso(now),
        durationMs: 0,
        skipped: true,
        reason: 'cycle_already_running',
        timeZone,
        jobsRun: [],
        retriesAttempted: 0,
        retriesSucceeded: 0,
        retriesFailed: 0,
      };
    }

    isCycleRunning = true;
    const cyclePromise = (async (): Promise<AutomationCycleSummary> => {
      const jobsRun: AutomationCycleSummary['jobsRun'] = [];
      const ctx: AutomationJobContext = { now, timeZone, trigger };

      for (const job of jobs.values()) {
        try {
          const stats = await job.run(ctx);
          jobsRun.push({ name: job.name, stats });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.error(`[PropRent Automation] Job "${job.name}" crashed:`, msg);
          await insertAuditRow({
            action: 'AUTO_JOB_FAILED',
            entityType: 'System',
            entityId: null,
            summary: `Automation job "${job.name}" cycle error: ${msg}`,
            metadata: {
              job: job.name,
              target_action: `${job.name}_CYCLE`,
              idempotency_key: `cycle:${job.name}:${nowUtcIso(now)}`,
              retry_count: 1,
              max_retries: DEFAULT_MAX_RETRIES,
              status: 'exhausted',
              last_error: msg,
              next_retry_at: null,
            },
          });
          jobsRun.push({
            name: job.name,
            stats: { processed: 0, succeeded: 0, skipped: 0, failed: 1 },
          });
        }
      }

      const retryStats = await runPendingRetries(now);
      const finished = new Date();
      const summary: AutomationCycleSummary = {
        trigger,
        startedAt: nowUtcIso(now),
        finishedAt: nowUtcIso(finished),
        durationMs: Date.now() - startMs,
        skipped: false,
        timeZone,
        jobsRun,
        retriesAttempted: retryStats.attempted,
        retriesSucceeded: retryStats.succeeded,
        retriesFailed: retryStats.failed,
      };
      lastCycleSummary = summary;
      return summary;
    })();

    inFlightCyclePromise = cyclePromise;
    try {
      return await cyclePromise;
    } finally {
      isCycleRunning = false;
      inFlightCyclePromise = null;
    }
  }

  function startScheduler(options: AutomationSchedulerOptions = {}): {
    started: boolean;
    alreadyRunning: boolean;
    intervalMs: number;
    startupDelayMs: number;
  } {
    const intervalMs = options.intervalMs ?? DEFAULT_AUTOMATION_INTERVAL_MS;
    const startupDelayMs = options.startupDelayMs ?? DEFAULT_STARTUP_DELAY_MS;
    const runCatchUpOnStart = options.runCatchUpOnStart ?? true;

    if (schedulerStarted) {
      return {
        started: false,
        alreadyRunning: true,
        intervalMs,
        startupDelayMs,
      };
    }

    schedulerStarted = true;

    if (runCatchUpOnStart) {
      startupTimer = setTimeout(() => {
        startupTimer = null;
        if (!schedulerStarted) return;
        runAutomationCycle('startup').catch((err) => {
          console.error('[PropRent Automation] Startup catch-up failed:', err);
        });
      }, startupDelayMs);
      startupTimer.unref();
    }

    intervalTimer = setInterval(() => {
      if (!schedulerStarted) return;
      runAutomationCycle('interval').catch((err) => {
        console.error('[PropRent Automation] Interval cycle failed:', err);
      });
    }, intervalMs);
    intervalTimer.unref();

    return {
      started: true,
      alreadyRunning: false,
      intervalMs,
      startupDelayMs,
    };
  }

  async function stopScheduler(): Promise<{ stopped: boolean }> {
    const wasStarted = schedulerStarted;
    schedulerStarted = false;

    if (startupTimer) {
      clearTimeout(startupTimer);
      startupTimer = null;
    }
    if (intervalTimer) {
      clearInterval(intervalTimer);
      intervalTimer = null;
    }

    if (inFlightCyclePromise) {
      await inFlightCyclePromise.catch(() => {
        // Ignore error during shutdown wait
      });
    }

    return { stopped: wasStarted };
  }

  async function getStatus(): Promise<AutomationEngineStatus> {
    const failures = await listLatestFailures();
    return {
      schedulerStarted,
      isCycleRunning,
      timeZone: getAppTimeZone(),
      registeredJobs: Array.from(jobs.keys()),
      lastCycleSummary,
      pendingRetriesCount: failures.filter((f) => f.status === 'pending_retry').length,
      exhaustedFailuresCount: failures.filter((f) => f.status === 'exhausted').length,
    };
  }

  async function resolveEnquiryRecipients(
    propertyId: number,
    executor: DbExecutor = database
  ): Promise<{
    recipientIds: number[];
    usedAdminFallback: boolean;
  }> {
    return resolvePropertyManagerOrAdminRecipients(propertyId, executor);
  }

  async function loadEnquiryContext(
    enquiryId: number,
    executor: DbExecutor = database
  ): Promise<
    | {
        id: number;
        unit_id: number;
        property_id: number;
        applicant_name: string;
        status: string;
        reviewed_by: number | null;
        created_at: string;
        unit_number: string;
        property_name: string;
      }
    | undefined
  > {
    return executor.get(
      `SELECT ae.id, ae.unit_id, ae.property_id, ae.applicant_name, ae.status,
              ae.reviewed_by, ae.created_at, u.unit_number, p.name AS property_name
       FROM "ApplicantEnquiry" ae
       JOIN "Unit" u ON ae.unit_id = u.id
       JOIN "Property" p ON ae.property_id = p.id
       WHERE ae.id = ?`,
      enquiryId
    );
  }

  async function notifyNewEnquiry(params: {
    enquiryId: number;
    isPublic: boolean;
    now?: Date;
  }): Promise<AutomationItemOutcome<{ recipientIds: number[]; usedAdminFallback: boolean }>> {
    const info = await loadEnquiryContext(params.enquiryId);
    if (!info || (await isReservationLinkedEnquiry(database, info.id))) {
      return { status: 'skipped' };
    }

    return executeAutomationItem({
      job: 'enquiry_followup',
      action: 'AUTO_ENQUIRY_NEW_NOTIFIED',
      entityType: 'ApplicantEnquiry',
      entityId: info.id,
      idempotencyKey: `enq_new:${info.id}`,
      summary: `Dispatched new-enquiry notification for enquiry #${info.id} (${info.applicant_name}, ${info.property_name} Unit ${info.unit_number}).`,
      metadata: {
        is_public: params.isPublic,
        property_id: info.property_id,
        unit_id: info.unit_id,
      },
      now: params.now ?? new Date(),
      shouldSkip: async (tx) => isReservationLinkedEnquiry(tx, info.id),
      run: async (tx) => {
        const resolved = await resolveEnquiryRecipients(info.property_id, tx);
        if (resolved.recipientIds.length === 0) {
          throw new Error(
            `No active Property Manager or Admin recipient found for property #${info.property_id}.`
          );
        }

        const title = params.isPublic
          ? `New Public Rental Enquiry (${info.property_name})`
          : `New Rental Enquiry (${info.property_name})`;
        const body = `${info.applicant_name} enquired about ${info.property_name} Unit ${info.unit_number}.`;

        for (const recipientId of resolved.recipientIds) {
          await createNotification(
            {
              recipientId,
              title,
              body,
              category: 'System',
              relatedEntityType: 'ApplicantEnquiry',
              relatedEntityId: info.id,
            },
            tx
          );
        }
        return resolved;
      },
    });
  }

  async function runEnquiryFollowUpForRow(
    enquiryId: number,
    now: Date
  ): Promise<AutomationItemOutcome<{ recipientIds: number[]; usedAdminFallback: boolean }>> {
    const info = await loadEnquiryContext(enquiryId);
    if (!info || (await isReservationLinkedEnquiry(database, info.id))) {
      return { status: 'skipped' };
    }

    return executeAutomationItem({
      job: 'enquiry_followup',
      action: 'AUTO_ENQUIRY_FOLLOWUP_24H',
      entityType: 'ApplicantEnquiry',
      entityId: info.id,
      idempotencyKey: `enq_24h:${info.id}`,
      summary: `Created 24-hour follow-up reminder for enquiry #${info.id} (${info.applicant_name}, ${info.property_name} Unit ${info.unit_number}).`,
      metadata: {
        property_id: info.property_id,
        unit_id: info.unit_id,
      },
      now,
      shouldSkip: async (tx) => {
        if (await isReservationLinkedEnquiry(tx, info.id)) {
          return true;
        }
        const latest = await tx.get<{ status: string; reviewed_by: number | null }>(
          'SELECT status, reviewed_by FROM "ApplicantEnquiry" WHERE id = ?',
          info.id
        );
        return !latest || latest.status !== 'New' || latest.reviewed_by !== null;
      },
      run: async (tx) => {
        const resolved = await resolveEnquiryRecipients(info.property_id, tx);
        if (resolved.recipientIds.length === 0) {
          throw new Error(
            `No active Property Manager or Admin recipient found for enquiry #${info.id} follow-up.`
          );
        }

        const title = `24-Hour Enquiry Follow-Up Required (${info.property_name})`;
        const body = `Applicant ${info.applicant_name} has been waiting over 24 hours for a review on ${info.property_name} Unit ${info.unit_number}.`;

        for (const recipientId of resolved.recipientIds) {
          await createNotification(
            {
              recipientId,
              title,
              body,
              category: 'System',
              relatedEntityType: 'ApplicantEnquiry',
              relatedEntityId: info.id,
            },
            tx
          );
        }
        return resolved;
      },
    });
  }

  async function runEnquiryFollowUpAutomation(
    ctx: AutomationJobContext
  ): Promise<AutomationJobStats> {
    const candidates = await database.all<{ id: number; created_at: string }>(
      `SELECT ae.id, ae.created_at
       FROM "ApplicantEnquiry" ae
       WHERE ae.status = 'New'
         AND ae.reviewed_by IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM "AuditEvent" rev
           WHERE rev.action = 'PROVISIONAL_RESERVATION_CREATED'
             AND rev.entity_type = 'ApplicantEnquiry'
             AND rev.entity_id = ae.id
         )
       ORDER BY ae.created_at ASC, ae.id ASC`
    );

    const stats: AutomationJobStats = {
      processed: 0,
      succeeded: 0,
      skipped: 0,
      failed: 0,
    };

    for (const row of candidates) {
      const elapsedHours = hoursElapsedSinceUtc(row.created_at, ctx.now);
      if (elapsedHours === null || elapsedHours < 24) {
        continue;
      }

      stats.processed += 1;
      const outcome = await runEnquiryFollowUpForRow(row.id, ctx.now);
      if (outcome.status === 'executed') {
        stats.succeeded += 1;
      } else if (outcome.status === 'skipped') {
        stats.skipped += 1;
      } else {
        stats.failed += 1;
      }
    }

    return stats;
  }

  async function runReservationLifecycleAutomation(
    _ctx: AutomationJobContext
  ): Promise<AutomationJobStats> {
    const result = await processReservationLifecycle(database, _ctx.now);
    return {
      processed: result.processed,
      succeeded: result.warned + result.expiredReleased + result.expiredBlocked,
      skipped: result.skipped,
      failed: result.failed,
    };
  }

  function registerEnquiryAutomation(): void {
    registerJob({
      name: 'enquiry_followup',
      description: 'New enquiry notifications and 24-hour unreviewed enquiry follow-up reminders.',
      run: (ctx) => runEnquiryFollowUpAutomation(ctx),
      retryItem: async (failure, ctx) => {
        if (!failure.entityId) {
          return { status: 'skipped' };
        }
        if (failure.targetAction === 'AUTO_ENQUIRY_NEW_NOTIFIED') {
          const isPublic = Boolean(failure.payload?.is_public);
          return notifyNewEnquiry({
            enquiryId: failure.entityId,
            isPublic,
            now: ctx.now,
          });
        }
        return runEnquiryFollowUpForRow(failure.entityId, ctx.now);
      },
    });
  }

  function registerReservationAutomation(): void {
    registerJob({
      name: 'reservation_lifecycle',
      description: '24-hour unreviewed reservation warnings and safe 48-hour hold expiry.',
      run: (ctx) => runReservationLifecycleAutomation(ctx),
    });
  }

  return {
    registerJob,
    clearJobs,
    hasIdempotencyKey,
    executeAutomationItem,
    listLatestFailures,
    getPendingRetries,
    runPendingRetries,
    runAutomationCycle,
    startScheduler,
    stopScheduler,
    getStatus,
    resolveEnquiryRecipients,
    notifyNewEnquiry,
    runEnquiryFollowUpAutomation,
    runReservationLifecycleAutomation,
    registerEnquiryAutomation,
    registerReservationAutomation,
  };
}

const GLOBAL_ENGINE_KEY = Symbol.for('proprent.automation.engine');
const globalScope = globalThis as typeof globalThis & {
  [GLOBAL_ENGINE_KEY]?: ReturnType<typeof createAutomationEngine>;
};

export const automationEngine =
  globalScope[GLOBAL_ENGINE_KEY] ??
  (globalScope[GLOBAL_ENGINE_KEY] = createAutomationEngine(asyncDb));

automationEngine.registerEnquiryAutomation();
automationEngine.registerReservationAutomation();

export function startAutomationScheduler(options?: AutomationSchedulerOptions) {
  automationEngine.registerEnquiryAutomation();
  automationEngine.registerReservationAutomation();
  return automationEngine.startScheduler(options);
}

export function stopAutomationScheduler() {
  return automationEngine.stopScheduler();
}

export function runAutomationCycle(trigger: AutomationTrigger = 'manual') {
  return automationEngine.runAutomationCycle(trigger);
}

export function getAutomationStatus() {
  return automationEngine.getStatus();
}
