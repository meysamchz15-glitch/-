import { isTransientErrorText } from './errorKnowledge';

export type QueueItemStatus = 'pending' | 'running' | 'done' | 'error' | 'skipped' | 'cancelled';

export interface AutopilotQueueItem {
  id: string;
  label: string;
  stage: string;
  status: QueueItemStatus;
  progressPct?: number;
  detail?: string;
  error?: string;
  durationMs?: number;
  attempts?: number;
  /** True when the item succeeded only after retrying a transient error. */
  recoveredFromRetry?: boolean;
}

export interface QueueExecutionMetrics {
  totalCount: number;
  completedCount: number;
  failedCount: number;
  skippedCount: number;
  cancelledCount: number;
  retriedCount: number;
  recoveredCount: number;
  totalDurationMs: number;
  avgItemDurationMs: number;
  throughputPerMin: number;
}

export interface DownloadProgressSnapshot {
  phase: 'downloading' | 'uploading' | 'processing';
  receivedBytes: number;
  totalBytes: number | null;
  /** 0-100 when totalBytes is known, otherwise null */
  percent: number | null;
  /** Rolling real throughput in bytes/second, 0 when not yet measurable */
  speedBps: number;
  /** Estimated remaining seconds when totalBytes & speedBps > 0, otherwise null */
  etaSec: number | null;
  elapsedSec: number;
  label?: string;
}

export interface SpeedSample {
  timeMs: number;
  bytes: number;
}

/**
 * Pure helper to calculate real download/upload speed and ETA from timestamped
 * byte samples within a rolling window (default 4 seconds).
 * Returns speedBps = 0 and etaSec = null when insufficient real data exists.
 */
export function computeThroughputStats(params: {
  samples: SpeedSample[];
  receivedBytes: number;
  totalBytes: number | null;
  startedAtMs: number;
  nowMs: number;
  windowMs?: number;
}): { speedBps: number; etaSec: number | null; percent: number | null; elapsedSec: number } {
  const { samples, receivedBytes, totalBytes, startedAtMs, nowMs, windowMs = 4000 } = params;
  const elapsedSec = Math.max(0, (nowMs - startedAtMs) / 1000);
  const percent =
    totalBytes && totalBytes > 0
      ? Math.max(0, Math.min(100, Math.round((receivedBytes / totalBytes) * 100)))
      : null;

  let speedBps = 0;
  const cutoff = nowMs - windowMs;
  const windowSamples = samples.filter((s) => s.timeMs >= cutoff);
  if (windowSamples.length >= 2) {
    const first = windowSamples[0];
    const last = windowSamples[windowSamples.length - 1];
    const dtSec = (last.timeMs - first.timeMs) / 1000;
    const dBytes = last.bytes - first.bytes;
    if (dtSec >= 0.15 && dBytes > 0) {
      speedBps = dBytes / dtSec;
    }
  } else if (elapsedSec >= 0.25 && receivedBytes > 0) {
    speedBps = receivedBytes / elapsedSec;
  }

  let etaSec: number | null = null;
  if (totalBytes && totalBytes > 0 && speedBps > 0) {
    const remaining = Math.max(0, totalBytes - receivedBytes);
    etaSec = remaining === 0 ? 0 : remaining / speedBps;
  }

  return {
    speedBps: Math.round(speedBps),
    etaSec,
    percent,
    elapsedSec,
  };
}

export function formatBytesFa(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '۰ B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function formatSpeedFa(speedBps: number): string {
  if (!Number.isFinite(speedBps) || speedBps <= 0) return 'در حال محاسبه...';
  if (speedBps < 1024) return `${Math.round(speedBps)} B/s`;
  const kb = speedBps / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB/s`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 10 ? 1 : 2)} MB/s`;
}

export function formatEtaFa(etaSec: number | null | undefined): string {
  if (etaSec == null || !Number.isFinite(etaSec) || etaSec < 0) {
    return 'در حال محاسبه...';
  }
  const rounded = Math.ceil(etaSec);
  if (rounded <= 0) return 'کمتر از ۱ ثانیه';
  if (rounded < 60) return `حدود ${rounded} ثانیه`;
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  if (secs === 0) return `حدود ${mins} دقیقه`;
  return `حدود ${mins} دقیقه و ${secs} ثانیه`;
}

export function formatDurationCompactFa(ms: number | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(sec < 10 ? 1 : 0)}s`;
  const mins = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${mins}m ${rem}s`;
}

export function computeOverallQueuePercent(items: AutopilotQueueItem[]): number {
  if (items.length === 0) return 0;
  const total = items.reduce((sum, item) => {
    if (item.status === 'done' || item.status === 'skipped') return sum + 100;
    if (item.status === 'running') {
      return sum + Math.max(0, Math.min(99, item.progressPct ?? 10));
    }
    return sum;
  }, 0);
  return Math.max(0, Math.min(100, Math.round(total / items.length)));
}

export interface SequentialQueueOptions<T = unknown, R = unknown> {
  signal?: AbortSignal;
  /** Default timeout per single attempt (ms). 0 or undefined disables per-item timeout. */
  timeoutMs?: number;
  /** Number of retries after first failure (default 1). */
  retries?: number;
  /** Base backoff before retry (ms, default 900). */
  retryDelayMs?: number;
  /** Exponential multiplier for subsequent retries (default 1.8). */
  backoffFactor?: number;
  /** Max delay cap for exponential backoff (ms, default 8000). */
  maxRetryDelayMs?: number;
  /** Random jitter ratio [0..0.5] to prevent thundering herd retries (default 0.2). */
  jitterRatio?: number;
  /** Stop processing remaining items on fatal error (default false unless worker throws with stopQueue=true). */
  stopOnError?: boolean;
  /** Circuit breaker: skip remaining tasks after N consecutive failures (0 or undefined disables). */
  circuitBreakerThreshold?: number;
  /** Only retry errors classified as transient via errorKnowledge (default false to keep custom test mocks retrying unless enabled). */
  smartRetryOnlyTransient?: boolean;
  /** Called on every state transition with a fresh cloned array of queue items. */
  onStateChange?: (items: AutopilotQueueItem[]) => void;
  /** Called right after each task settles (succeeded or failed) so checkpoints persist immediately. */
  onItemSettled?: (outcome: {
    id: string;
    task: T;
    ok: boolean;
    value?: R;
    error?: string;
    attempts: number;
  }) => void;
  /** Optional predicate to decide if an error should be retried. */
  shouldRetry?: (err: unknown, attempt: number) => boolean;
}

export interface ParallelPoolQueueOptions<T = unknown, R = unknown>
  extends SequentialQueueOptions<T, R> {
  /** Max simultaneous workers (clamped 1..4, default 2). */
  concurrency?: number;
  /** Automatically throttle concurrency down to 1 after any transient/429 error (default true). */
  adaptiveThrottle?: boolean;
}

export class QueueAbortError extends Error {
  constructor(message = 'صف دستورات توسط کاربر متوقف شد.') {
    super(message);
    this.name = 'AbortError';
  }
}

export interface QueueWorkerContext {
  signal: AbortSignal;
  attempt: number;
  updateProgress: (pct: number | undefined, detail?: string) => void;
}

export interface SequentialQueueResult<R> {
  items: AutopilotQueueItem[];
  results: Array<{ id: string; ok: boolean; value?: R; error?: string; attempts?: number }>;
  cancelled: boolean;
  completedIds: string[];
  failedIds: string[];
  skippedIds: string[];
  partialSuccess: boolean;
  circuitOpened: boolean;
  metrics: QueueExecutionMetrics;
}

function computeBackoffDelayMs(params: {
  baseDelayMs: number;
  attempt: number;
  backoffFactor: number;
  maxDelayMs: number;
  jitterRatio: number;
}): number {
  const { baseDelayMs, attempt, backoffFactor, maxDelayMs, jitterRatio } = params;
  if (baseDelayMs <= 0) return 0;
  const raw = Math.min(maxDelayMs, baseDelayMs * Math.pow(Math.max(1, backoffFactor), Math.max(0, attempt - 1)));
  if (jitterRatio <= 0) return Math.round(raw);
  const clampedJitter = Math.max(0, Math.min(0.5, jitterRatio));
  const spread = raw * clampedJitter;
  return Math.max(0, Math.round(raw - spread + Math.random() * spread * 2));
}

function buildQueueMetrics(items: AutopilotQueueItem[], totalDurationMs: number): QueueExecutionMetrics {
  let completedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let cancelledCount = 0;
  let retriedCount = 0;
  let recoveredCount = 0;
  let durationSum = 0;
  let durationCount = 0;

  for (const item of items) {
    if (item.status === 'done') completedCount += 1;
    else if (item.status === 'error') failedCount += 1;
    else if (item.status === 'skipped') skippedCount += 1;
    else if (item.status === 'cancelled') cancelledCount += 1;
    if ((item.attempts ?? 1) > 1) retriedCount += 1;
    if (item.recoveredFromRetry) recoveredCount += 1;
    if (typeof item.durationMs === 'number' && Number.isFinite(item.durationMs)) {
      durationSum += item.durationMs;
      durationCount += 1;
    }
  }

  const safeTotalMs = Math.max(1, totalDurationMs);
  return {
    totalCount: items.length,
    completedCount,
    failedCount,
    skippedCount,
    cancelledCount,
    retriedCount,
    recoveredCount,
    totalDurationMs,
    avgItemDurationMs: durationCount > 0 ? Math.round(durationSum / durationCount) : 0,
    throughputPerMin:
      completedCount > 0 ? Math.round((completedCount / (safeTotalMs / 60000)) * 10) / 10 : 0,
  };
}

function isAbortLikeError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof Error && err.name === 'AbortError') return true;
  if (typeof err === 'object' && 'name' in err && (err as { name?: string }).name === 'AbortError') {
    return true;
  }
  return false;
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new QueueAbortError());
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new QueueAbortError());
    };
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Executes tasks STRICTLY sequentially (concurrency = 1, FIFO order).
 * Includes exponential backoff with jitter, optional smart transient retry,
 * circuit breaker for hard disconnects, and partial-failure recovery metadata.
 */
export async function runSequentialQueue<T extends { id: string; label: string; stage: string }, R>(
  tasks: T[],
  worker: (task: T, ctx: QueueWorkerContext) => Promise<R>,
  options: SequentialQueueOptions<T, R> = {}
): Promise<SequentialQueueResult<R>> {
  const {
    signal,
    timeoutMs = 0,
    retries = 1,
    retryDelayMs = 900,
    backoffFactor = 1.8,
    maxRetryDelayMs = 8000,
    jitterRatio = 0.2,
    stopOnError = false,
    circuitBreakerThreshold = 0,
    smartRetryOnlyTransient = false,
    onStateChange,
    onItemSettled,
    shouldRetry,
  } = options;

  const items: AutopilotQueueItem[] = tasks.map((t) => ({
    id: t.id,
    label: t.label,
    stage: t.stage,
    status: 'pending',
    progressPct: 0,
  }));

  const emit = () => {
    onStateChange?.(items.map((item) => ({ ...item })));
  };

  const results: Array<{ id: string; ok: boolean; value?: R; error?: string; attempts?: number }> = [];
  const startedAt = Date.now();
  let cancelled = false;
  let halted = false;
  let circuitOpened = false;
  let consecutiveFailures = 0;

  emit();

  for (let i = 0; i < tasks.length; i += 1) {
    if (signal?.aborted) {
      cancelled = true;
      for (let j = i; j < items.length; j += 1) {
        items[j].status = 'cancelled';
        items[j].detail = 'لغو شده';
      }
      emit();
      break;
    }

    if (halted || circuitOpened) {
      items[i].status = 'skipped';
      items[i].detail = circuitOpened
        ? 'به‌دلیل چند خطای متوالی متوقف شد (قابل ادامه پس از رفع اتصال)'
        : 'به‌دلیل خطای مرحله قبل رد شد';
      emit();
      continue;
    }

    const task = tasks[i];
    const item = items[i];
    const itemStart = Date.now();
    item.status = 'running';
    item.progressPct = 0;
    item.error = undefined;
    item.detail = undefined;
    emit();

    let succeeded = false;
    let lastError: unknown = null;
    let usedAttempts = 1;
    const maxAttempts = Math.max(1, 1 + Math.max(0, retries));

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (signal?.aborted) {
        cancelled = true;
        break;
      }

      usedAttempts = attempt;
      item.attempts = attempt;
      if (attempt > 1) {
        item.detail = `تلاش مجدد (${attempt} از ${maxAttempts})...`;
        emit();
      }

      const attemptController = new AbortController();
      let timedOut = false;
      const onParentAbort = () => attemptController.abort(new QueueAbortError());
      signal?.addEventListener('abort', onParentAbort, { once: true });

      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              timedOut = true;
              attemptController.abort(
                new Error(`زمان انتظار (${Math.round(timeoutMs / 1000)} ثانیه) تمام شد.`)
              );
            }, timeoutMs)
          : null;

      try {
        const value = await worker(task, {
          signal: attemptController.signal,
          attempt,
          updateProgress: (pct, detail) => {
            if (typeof pct === 'number' && Number.isFinite(pct)) {
              item.progressPct = Math.max(0, Math.min(99, Math.round(pct)));
            }
            if (detail !== undefined) {
              item.detail = detail;
            }
            emit();
          },
        });
        if (timer) clearTimeout(timer);
        signal?.removeEventListener('abort', onParentAbort);

        item.status = 'done';
        item.progressPct = 100;
        item.durationMs = Date.now() - itemStart;
        item.error = undefined;
        item.recoveredFromRetry = attempt > 1;
        consecutiveFailures = 0;
        emit();

        results.push({ id: task.id, ok: true, value, attempts: attempt });
        onItemSettled?.({ id: task.id, task, ok: true, value, attempts: attempt });
        succeeded = true;
        break;
      } catch (err) {
        if (timer) clearTimeout(timer);
        signal?.removeEventListener('abort', onParentAbort);

        if (signal?.aborted) {
          cancelled = true;
          break;
        }

        lastError = timedOut
          ? new Error(`زمان انتظار مرحله (${Math.round(timeoutMs / 1000)} ثانیه) تمام شد.`)
          : err;

        const passesTransientCheck = !smartRetryOnlyTransient || isTransientErrorText(lastError);
        const canRetry =
          attempt < maxAttempts &&
          !isAbortLikeError(err) &&
          (shouldRetry ? shouldRetry(lastError, attempt) : passesTransientCheck);

        if (canRetry) {
          const waitMs = computeBackoffDelayMs({
            baseDelayMs: retryDelayMs,
            attempt,
            backoffFactor,
            maxDelayMs: maxRetryDelayMs,
            jitterRatio,
          });
          item.detail = `خطای موقت — تلاش مجدد تا ${Math.max(1, Math.round(waitMs / 1000))} ثانیه دیگر...`;
          emit();
          try {
            await sleepWithSignal(waitMs, signal);
          } catch {
            cancelled = true;
            break;
          }
          continue;
        }
        break;
      }
    }

    if (cancelled) {
      item.status = 'cancelled';
      item.durationMs = Date.now() - itemStart;
      item.detail = 'توقف توسط کاربر';
      for (let j = i + 1; j < items.length; j += 1) {
        items[j].status = 'cancelled';
        items[j].detail = 'لغو شده';
      }
      emit();
      break;
    }

    if (!succeeded) {
      const msg =
        lastError instanceof Error
          ? lastError.message
          : typeof lastError === 'string'
            ? lastError
            : 'اجرای این مرحله ناموفق بود.';
      item.status = 'error';
      item.durationMs = Date.now() - itemStart;
      item.error = msg;
      item.detail = msg;
      consecutiveFailures += 1;
      emit();
      results.push({ id: task.id, ok: false, error: msg, attempts: usedAttempts });
      onItemSettled?.({ id: task.id, task, ok: false, error: msg, attempts: usedAttempts });

      if (stopOnError) {
        halted = true;
      } else if (circuitBreakerThreshold > 0 && consecutiveFailures >= circuitBreakerThreshold) {
        circuitOpened = true;
      }
    }
  }

  const completedIds = items.filter((i) => i.status === 'done').map((i) => i.id);
  const failedIds = items.filter((i) => i.status === 'error').map((i) => i.id);
  const skippedIds = items.filter((i) => i.status === 'skipped').map((i) => i.id);
  const metrics = buildQueueMetrics(items, Date.now() - startedAt);

  return {
    items,
    results,
    cancelled,
    completedIds,
    failedIds,
    skippedIds,
    partialSuccess: completedIds.length > 0 && (failedIds.length > 0 || skippedIds.length > 0),
    circuitOpened,
    metrics,
  };
}

/**
 * High-throughput bounded parallel pool runner (concurrency 1..4) with:
 * - Adaptive throttling down to concurrency=1 when a transient/429 error hits
 * - Circuit breaker to stop hammering a dead endpoint
 * - Immediate per-item settlement callback for partial-failure checkpointing
 * - Deterministic FIFO-ordered results array
 */
export async function runParallelPoolQueue<T extends { id: string; label: string; stage: string }, R>(
  tasks: T[],
  worker: (task: T, ctx: QueueWorkerContext) => Promise<R>,
  options: ParallelPoolQueueOptions<T, R> = {}
): Promise<SequentialQueueResult<R>> {
  const {
    signal,
    concurrency = 2,
    adaptiveThrottle = true,
    timeoutMs = 0,
    retries = 1,
    retryDelayMs = 800,
    backoffFactor = 1.8,
    maxRetryDelayMs = 8000,
    jitterRatio = 0.2,
    stopOnError = false,
    circuitBreakerThreshold = 0,
    smartRetryOnlyTransient = true,
    onStateChange,
    onItemSettled,
    shouldRetry,
  } = options;

  const initialLimit = Math.max(1, Math.min(4, Math.floor(concurrency)));
  let dynamicLimit = initialLimit;
  let activeCount = 0;
  let nextIndex = 0;
  let cancelled = false;
  let halted = false;
  let circuitOpened = false;
  let consecutiveFailures = 0;
  const startedAt = Date.now();

  const items: AutopilotQueueItem[] = tasks.map((t) => ({
    id: t.id,
    label: t.label,
    stage: t.stage,
    status: 'pending',
    progressPct: 0,
  }));

  const orderedResults: Array<{ id: string; ok: boolean; value?: R; error?: string; attempts?: number } | undefined> =
    new Array(tasks.length);

  const emit = () => {
    onStateChange?.(items.map((item) => ({ ...item })));
  };

  emit();

  if (tasks.length === 0) {
    return {
      items,
      results: [],
      cancelled: false,
      completedIds: [],
      failedIds: [],
      skippedIds: [],
      partialSuccess: false,
      circuitOpened: false,
      metrics: buildQueueMetrics(items, 0),
    };
  }

  const runSingleIndex = async (idx: number): Promise<void> => {
    const task = tasks[idx];
    const item = items[idx];

    if (signal?.aborted) {
      cancelled = true;
      item.status = 'cancelled';
      item.detail = 'لغو شده';
      emit();
      return;
    }

    if (halted || circuitOpened) {
      item.status = 'skipped';
      item.detail = circuitOpened
        ? 'به‌دلیل چند خطای متوالی متوقف شد'
        : 'به‌دلیل خطای مرحله قبل رد شد';
      emit();
      return;
    }

    const itemStart = Date.now();
    item.status = 'running';
    item.progressPct = 0;
    item.error = undefined;
    item.detail = undefined;
    emit();

    let succeeded = false;
    let lastError: unknown = null;
    let usedAttempts = 1;
    const maxAttempts = Math.max(1, 1 + Math.max(0, retries));

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (signal?.aborted) {
        cancelled = true;
        break;
      }
      usedAttempts = attempt;
      item.attempts = attempt;
      if (attempt > 1) {
        item.detail = `تلاش مجدد (${attempt} از ${maxAttempts})...`;
        emit();
      }

      const attemptController = new AbortController();
      let timedOut = false;
      const onParentAbort = () => attemptController.abort(new QueueAbortError());
      signal?.addEventListener('abort', onParentAbort, { once: true });

      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              timedOut = true;
              attemptController.abort(
                new Error(`زمان انتظار (${Math.round(timeoutMs / 1000)} ثانیه) تمام شد.`)
              );
            }, timeoutMs)
          : null;

      try {
        const value = await worker(task, {
          signal: attemptController.signal,
          attempt,
          updateProgress: (pct, detail) => {
            if (typeof pct === 'number' && Number.isFinite(pct)) {
              item.progressPct = Math.max(0, Math.min(99, Math.round(pct)));
            }
            if (detail !== undefined) item.detail = detail;
            emit();
          },
        });
        if (timer) clearTimeout(timer);
        signal?.removeEventListener('abort', onParentAbort);

        item.status = 'done';
        item.progressPct = 100;
        item.durationMs = Date.now() - itemStart;
        item.error = undefined;
        item.recoveredFromRetry = attempt > 1;
        consecutiveFailures = 0;
        orderedResults[idx] = { id: task.id, ok: true, value, attempts: attempt };
        emit();
        onItemSettled?.({ id: task.id, task, ok: true, value, attempts: attempt });
        succeeded = true;
        break;
      } catch (err) {
        if (timer) clearTimeout(timer);
        signal?.removeEventListener('abort', onParentAbort);

        if (signal?.aborted) {
          cancelled = true;
          break;
        }

        lastError = timedOut
          ? new Error(`زمان انتظار مرحله (${Math.round(timeoutMs / 1000)} ثانیه) تمام شد.`)
          : err;

        if (adaptiveThrottle && dynamicLimit > 1 && isTransientErrorText(lastError)) {
          dynamicLimit = 1;
        }

        const passesTransientCheck = !smartRetryOnlyTransient || isTransientErrorText(lastError);
        const canRetry =
          attempt < maxAttempts &&
          !isAbortLikeError(err) &&
          (shouldRetry ? shouldRetry(lastError, attempt) : passesTransientCheck);

        if (canRetry) {
          const waitMs = computeBackoffDelayMs({
            baseDelayMs: retryDelayMs,
            attempt,
            backoffFactor,
            maxDelayMs: maxRetryDelayMs,
            jitterRatio,
          });
          item.detail = `خطای موقت — تلاش مجدد تا ${Math.max(1, Math.round(waitMs / 1000))} ثانیه دیگر...`;
          emit();
          try {
            await sleepWithSignal(waitMs, signal);
          } catch {
            cancelled = true;
            break;
          }
          continue;
        }
        break;
      }
    }

    if (cancelled) {
      item.status = 'cancelled';
      item.durationMs = Date.now() - itemStart;
      item.detail = 'توقف توسط کاربر';
      emit();
      return;
    }

    if (!succeeded) {
      const msg =
        lastError instanceof Error
          ? lastError.message
          : typeof lastError === 'string'
            ? lastError
            : 'اجرای این مرحله ناموفق بود.';
      item.status = 'error';
      item.durationMs = Date.now() - itemStart;
      item.error = msg;
      item.detail = msg;
      consecutiveFailures += 1;
      orderedResults[idx] = { id: task.id, ok: false, error: msg, attempts: usedAttempts };
      emit();
      onItemSettled?.({ id: task.id, task, ok: false, error: msg, attempts: usedAttempts });

      if (stopOnError) {
        halted = true;
      } else if (circuitBreakerThreshold > 0 && consecutiveFailures >= circuitBreakerThreshold) {
        circuitOpened = true;
      }
    }
  };

  await new Promise<void>((resolve) => {
    const launchNext = () => {
      while (activeCount < dynamicLimit && nextIndex < tasks.length) {
        const currentIdx = nextIndex;
        nextIndex += 1;
        if (signal?.aborted) {
          cancelled = true;
          for (let j = currentIdx; j < items.length; j += 1) {
            if (items[j].status === 'pending') {
              items[j].status = 'cancelled';
              items[j].detail = 'لغو شده';
            }
          }
          nextIndex = tasks.length;
          emit();
          break;
        }
        if (halted || circuitOpened) {
          for (let j = currentIdx; j < items.length; j += 1) {
            if (items[j].status === 'pending') {
              items[j].status = 'skipped';
              items[j].detail = circuitOpened
                ? 'به‌دلیل چند خطای متوالی متوقف شد'
                : 'به‌دلیل خطای مرحله قبل رد شد';
            }
          }
          nextIndex = tasks.length;
          emit();
          break;
        }

        activeCount += 1;
        void runSingleIndex(currentIdx).finally(() => {
          activeCount -= 1;
          if (nextIndex >= tasks.length && activeCount === 0) {
            resolve();
          } else {
            launchNext();
          }
        });
      }

      if (nextIndex >= tasks.length && activeCount === 0) {
        resolve();
      }
    };

    launchNext();
  });

  const results = orderedResults.filter(
    (r): r is { id: string; ok: boolean; value?: R; error?: string; attempts?: number } => Boolean(r)
  );
  const completedIds = items.filter((i) => i.status === 'done').map((i) => i.id);
  const failedIds = items.filter((i) => i.status === 'error').map((i) => i.id);
  const skippedIds = items.filter((i) => i.status === 'skipped').map((i) => i.id);
  const metrics = buildQueueMetrics(items, Date.now() - startedAt);

  return {
    items,
    results,
    cancelled,
    completedIds,
    failedIds,
    skippedIds,
    partialSuccess: completedIds.length > 0 && (failedIds.length > 0 || skippedIds.length > 0),
    circuitOpened,
    metrics,
  };
}

export const AUTOPILOT_CHECKPOINT_STORAGE_KEY = 'soheil_autopilot_checkpoint_v1';

export interface AutopilotCheckpointClipSnapshot {
  id: string;
  episodeId: string;
  episodeTitle: string;
  hookHeadline: string;
  category: string;
  startSec: number;
  endSec: number;
  flashForwardStartSec: number;
  flashForwardEndSec: number;
  flashForwardQuote: string;
  transcriptPreview: string;
  reasonSummary: string;
  status: 'candidate' | 'clipped' | 'published';
  scores: Record<string, unknown>;
  callouts: unknown[];
  visualCues?: unknown[];
  ctaOverlays?: unknown[];
  sfxCues?: unknown[];
  youtubeSeo?: unknown;
  instagramPack?: unknown;
  recommendedFocusX?: number;
}

export interface AutopilotCheckpointTermuxFile {
  name: string;
  path: string;
  sizeBytes: number;
  sizeMb: number;
  mtime: number;
  folderLabel?: string;
  isEpisode?: boolean;
}

export interface AutopilotCheckpoint<TMedia = unknown> {
  episodeId: string;
  episodeTitle: string;
  youtubeUrl: string;
  mode: 'termux' | 'ytdlnis';
  termuxFile?: AutopilotCheckpointTermuxFile;
  rankedClips: AutopilotCheckpointClipSnapshot[];
  downloadedSourcesByClipId: Record<string, TMedia>;
  failedClipIds?: string[];
  lastErrorByClipId?: Record<string, string>;
  updatedAt: string;
}

export function computeRemainingAutopilotClips<T extends { id: string }>(
  rankedClips: T[],
  downloadedSourcesByClipId: Record<string, unknown> | undefined
): {
  remainingClips: T[];
  completedClips: T[];
  resumeFromIndex: number;
  totalClips: number;
} {
  const map = downloadedSourcesByClipId || {};
  const completedClips: T[] = [];
  const remainingClips: T[] = [];
  for (const clip of rankedClips) {
    if (map[clip.id]) {
      completedClips.push(clip);
    } else {
      remainingClips.push(clip);
    }
  }
  const resumeFromIndex =
    remainingClips.length > 0
      ? Math.max(0, rankedClips.findIndex((c) => c.id === remainingClips[0].id))
      : rankedClips.length;

  return {
    remainingClips,
    completedClips,
    resumeFromIndex,
    totalClips: rankedClips.length,
  };
}

/**
 * Returns a structured partial-recovery plan prioritizing previously failed/missing clips
 * without ever re-downloading or overwriting already completed clips.
 */
export function buildPartialRecoveryPlan<T extends { id: string }>(params: {
  rankedClips: T[];
  downloadedSourcesByClipId: Record<string, unknown> | undefined;
  failedClipIds?: string[];
  lastErrorByClipId?: Record<string, string>;
}): {
  canRecover: boolean;
  completedClips: T[];
  failedClips: T[];
  pendingClips: T[];
  recoveryQueue: T[];
  summaryFa: string;
} {
  const map = params.downloadedSourcesByClipId || {};
  const failedSet = new Set(params.failedClipIds || []);
  const completedClips: T[] = [];
  const failedClips: T[] = [];
  const pendingClips: T[] = [];

  for (const clip of params.rankedClips) {
    if (map[clip.id]) {
      completedClips.push(clip);
    } else if (failedSet.has(clip.id)) {
      failedClips.push(clip);
    } else {
      pendingClips.push(clip);
    }
  }

  // Retry previously pending clips first, then failed ones (or failed first if only failures exist)
  const recoveryQueue = [...pendingClips, ...failedClips];
  const canRecover = recoveryQueue.length > 0;
  const summaryFa = !canRecover
    ? `هر ${completedClips.length} کلیپ با موفقیت آماده شده‌اند.`
    : `${completedClips.length} کلیپ سالم ذخیره شده و ${recoveryQueue.length} کلیپ باقی‌مانده (${failedClips.length} خطادار) قابل ادامه است.`;

  return {
    canRecover,
    completedClips,
    failedClips,
    pendingClips,
    recoveryQueue,
    summaryFa,
  };
}

export function saveAutopilotCheckpoint<TMedia = unknown>(
  checkpoint: AutopilotCheckpoint<TMedia>
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(AUTOPILOT_CHECKPOINT_STORAGE_KEY, JSON.stringify(checkpoint));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadAutopilotCheckpoint<TMedia = unknown>(): AutopilotCheckpoint<TMedia> | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(AUTOPILOT_CHECKPOINT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AutopilotCheckpoint<TMedia>;
    if (
      !parsed ||
      typeof parsed.episodeId !== 'string' ||
      !Array.isArray(parsed.rankedClips) ||
      parsed.rankedClips.length === 0
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearAutopilotCheckpoint(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(AUTOPILOT_CHECKPOINT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

