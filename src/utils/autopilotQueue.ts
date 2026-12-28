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

export interface SequentialQueueOptions {
  signal?: AbortSignal;
  /** Default timeout per single attempt (ms). 0 or undefined disables per-item timeout. */
  timeoutMs?: number;
  /** Number of retries after first failure (default 1). */
  retries?: number;
  /** Backoff before retry (ms, default 900). */
  retryDelayMs?: number;
  /** Stop processing remaining items on fatal error (default false unless worker throws with stopQueue=true). */
  stopOnError?: boolean;
  /** Called on every state transition with a fresh cloned array of queue items. */
  onStateChange?: (items: AutopilotQueueItem[]) => void;
  /** Optional predicate to decide if an error should be retried. */
  shouldRetry?: (err: unknown, attempt: number) => boolean;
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
  results: Array<{ id: string; ok: boolean; value?: R; error?: string }>;
  cancelled: boolean;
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
 * The next task NEVER begins until the current task finishes (or exhausts retries / times out).
 */
export async function runSequentialQueue<T extends { id: string; label: string; stage: string }, R>(
  tasks: T[],
  worker: (task: T, ctx: QueueWorkerContext) => Promise<R>,
  options: SequentialQueueOptions = {}
): Promise<SequentialQueueResult<R>> {
  const {
    signal,
    timeoutMs = 0,
    retries = 1,
    retryDelayMs = 900,
    stopOnError = false,
    onStateChange,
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

  const results: Array<{ id: string; ok: boolean; value?: R; error?: string }> = [];
  let cancelled = false;
  let halted = false;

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

    if (halted) {
      items[i].status = 'skipped';
      items[i].detail = 'به‌دلیل خطای مرحله قبل رد شد';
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
    const maxAttempts = Math.max(1, 1 + Math.max(0, retries));

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (signal?.aborted) {
        cancelled = true;
        break;
      }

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
        emit();

        results.push({ id: task.id, ok: true, value });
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

        const canRetry =
          attempt < maxAttempts &&
          !isAbortLikeError(err) &&
          (shouldRetry ? shouldRetry(lastError, attempt) : true);

        if (canRetry) {
          item.detail = `خطای موقت — تلاش مجدد تا ${Math.max(1, Math.round(retryDelayMs / 1000))} ثانیه دیگر...`;
          emit();
          try {
            await sleepWithSignal(retryDelayMs * attempt, signal);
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
      emit();
      results.push({ id: task.id, ok: false, error: msg });
      if (stopOnError) {
        halted = true;
      }
    }
  }

  return { items, results, cancelled };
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

