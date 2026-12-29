import {
  computeThroughputStats,
  type DownloadProgressSnapshot,
  type SpeedSample,
} from './autopilotQueue';
import {
  diagnoseErrorText,
  type ErrorDiagnosis,
} from './errorKnowledge';
import type {
  SmartKeyframeItem,
  TermuxDownloadProgress,
  TermuxSectionSaveResult,
  TermuxSmartPackPayload,
} from '../shared/types';

export type BridgeConnectionMode =
  | 'local_direct'
  | 'browser_tunnel'
  | 'server_tunnel'
  | 'offline';

export interface FetchErrorDetails {
  message: string;
  code?: string;
  causeSummary: string;
  isRetryable: boolean;
}

export interface DirectBridgeProbeResult {
  reachable: boolean;
  baseUrl: string;
  latencyMs: number;
  version?: number;
  cors?: boolean;
  hasCookies?: boolean;
  cookiePath?: string | null;
  localOnlyMode?: boolean;
  storageDisplay?: string;
  error?: string;
}

export interface CombinedBridgeState {
  online: boolean;
  mode: BridgeConnectionMode;
  latencyMs?: number;
  summaryText: string;
  detailText: string;
  tone: 'ok' | 'warn' | 'err';
  technicalCode?: string;
}

export const LOCAL_TERMUX_BRIDGE_URL = 'http://127.0.0.1:8787';

/**
 * Walks nested Error / DOMException / undici `cause` chains so Node's bare
 * `"fetch failed"` message never hides the real root cause (e.g. HTTP 502
 * egress proxy error, ECONNRESET, CERT_*, ENOTFOUND).
 */
export function extractFetchErrorDetails(err: unknown): FetchErrorDetails {
  const messages: string[] = [];
  let code: string | undefined;
  let current: unknown = err;
  const seen = new Set<unknown>();

  for (let depth = 0; depth < 5 && current != null; depth += 1) {
    if (typeof current === 'object' && seen.has(current)) break;
    if (typeof current === 'object') seen.add(current);

    if (current instanceof Error) {
      const msg = current.message?.trim();
      if (msg && !messages.includes(msg)) {
        messages.push(msg);
      }
      const errWithMeta = current as Error & { code?: unknown; cause?: unknown };
      if (!code && typeof errWithMeta.code === 'string' && errWithMeta.code.trim()) {
        code = errWithMeta.code.trim();
      }
      if (!code && current.name && current.name !== 'Error' && current.name !== 'TypeError') {
        code = current.name;
      }
      current = errWithMeta.cause;
    } else if (typeof current === 'string') {
      const msg = current.trim();
      if (msg && !messages.includes(msg)) {
        messages.push(msg);
      }
      break;
    } else {
      break;
    }
  }

  const message = messages[0] || 'Unknown network error';
  const causeParts = messages.filter((m) => m.toLowerCase() !== 'fetch failed');
  const causeSummary = causeParts.join(' → ') || message;
  const combinedLower = `${code || ''} ${causeSummary}`.toLowerCase();

  const isRetryable =
    combinedLower.includes('proxy response (502)') ||
    combinedLower.includes('proxy response (503)') ||
    combinedLower.includes('proxy response (504)') ||
    combinedLower.includes('econnreset') ||
    combinedLower.includes('etimedout') ||
    combinedLower.includes('eai_again') ||
    combinedLower.includes('und_err_socket') ||
    combinedLower.includes('und_err_aborted');

  return {
    message,
    code,
    causeSummary,
    isRetryable,
  };
}

/**
 * Converts low-level fetch/proxy/TLS errors into clear, honest Persian
 * diagnostics with the concise technical reason in parentheses.
 */
export function formatBridgeFetchErrorFa(
  err: unknown,
  context?: { tunnelUrl?: string }
): { text: string; technicalCode?: string } {
  const details = extractFetchErrorDetails(err);
  const hay = `${details.code || ''} ${details.causeSummary}`.toLowerCase();
  const proxyMatch = details.causeSummary.match(/proxy response \((\d{3})\)/i);

  if (proxyMatch) {
    const status = proxyMatch[1];
    return {
      text: `پروکسی خروجی سرور AI Studio نتوانست به تانل وصل شود (Proxy HTTP ${status}). اگر Termux روی همین گوشی باز است، اسکریپت جدید را اجرا کنید تا اپ مستقیم به 127.0.0.1:8787 وصل شود (بدون نیاز به تانل و پروکسی).`,
      technicalCode: `PROXY_${status}`,
    };
  }

  if (hay.includes('timeout') || hay.includes('timed out') || hay.includes('aborterror')) {
    return {
      text: 'زمان پاسخ تانل Termux تمام شد (ممکن است اینترنت موبایل/VPN کند باشد یا Termux بسته شده باشد).',
      technicalCode: details.code || 'TIMEOUT',
    };
  }

  if (hay.includes('enotfound') || hay.includes('eai_again')) {
    const hostHint = context?.tunnelUrl ? ` (${context.tunnelUrl})` : '';
    return {
      text: `دامنه تانل در DNS پیدا نشد${hostHint}. مطمئن شوید لینک کامل و جدید باشد و Termux باز بماند.`,
      technicalCode: details.code || 'ENOTFOUND',
    };
  }

  if (hay.includes('econnreset') || hay.includes('socket') || hay.includes('other side closed')) {
    return {
      text: 'اتصال به تانل وسط کار قطع شد (ECONNRESET). ممکن است Termux در پس‌زمینه متوقف شده یا VPN تغییر کرده باشد.',
      technicalCode: details.code || 'ECONNRESET',
    };
  }

  if (hay.includes('econnrefused')) {
    return {
      text: 'اتصال توسط سرور تانل رد شد (ECONNREFUSED). سرویس bridge روی Termux در حال اجرا نیست.',
      technicalCode: details.code || 'ECONNREFUSED',
    };
  }

  if (
    hay.includes('cert') ||
    hay.includes('ssl') ||
    hay.includes('tls') ||
    hay.includes('self-signed')
  ) {
    return {
      text: `خطای گواهی امنیتی HTTPS/TLS هنگام اتصال به تانل (${details.code || details.causeSummary}).`,
      technicalCode: details.code || 'TLS_ERROR',
    };
  }

  if (details.causeSummary.toLowerCase() === 'fetch failed') {
    return {
      text: 'اتصال سرور به تانل برقرار نشد (خطای شبکه/پروکسی خروجی بدون جزئیات). می‌توانید با اجرای اسکریپت جدید از اتصال مستقیم گوشی (127.0.0.1:8787) استفاده کنید.',
      technicalCode: details.code || 'FETCH_FAILED',
    };
  }

  return {
    text: `اتصال به تانل Termux ناموفق بود: ${details.causeSummary}${details.code ? ` (${details.code})` : ''}`,
    technicalCode: details.code,
  };
}

/**
 * Probes http://127.0.0.1:8787/health directly from the phone's browser.
 * Chrome treats 127.0.0.1 as a trustworthy origin, bypassing HTTPS mixed-content
 * restrictions, Cloudflare Tunnel, VPN drops, and AI Studio's server proxy.
 */
export async function probeTermuxEndpointDirect(
  baseUrl: string,
  timeoutMs = 1500
): Promise<DirectBridgeProbeResult> {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const started = Date.now();
  try {
    const res = await fetch(`${cleanBase}/health`, {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      return {
        reachable: false,
        baseUrl: cleanBase,
        latencyMs,
        error: `HTTP ${res.status}`,
      };
    }
    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) {
      return {
        reachable: false,
        baseUrl: cleanBase,
        latencyMs,
        error: 'پاسخ JSON معتبر نیست',
      };
    }
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      version?: number;
      cors?: boolean;
      hasCookies?: boolean;
      cookiePath?: string | null;
      localOnlyMode?: boolean;
      storageDisplay?: string;
    } | null;
    if (!data?.ok) {
      return {
        reachable: false,
        baseUrl: cleanBase,
        latencyMs,
        error: 'سرویس bridge آماده نیست',
      };
    }
    return {
      reachable: true,
      baseUrl: cleanBase,
      latencyMs,
      version: typeof data.version === 'number' ? data.version : undefined,
      cors: Boolean(data.cors),
      hasCookies: typeof data.hasCookies === 'boolean' ? data.hasCookies : undefined,
      cookiePath: data.cookiePath ?? null,
      localOnlyMode: Boolean(data.localOnlyMode),
      storageDisplay: typeof data.storageDisplay === 'string' ? data.storageDisplay : undefined,
    };
  } catch (err) {
    return {
      reachable: false,
      baseUrl: cleanBase,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : 'unreachable',
    };
  }
}

export function probeLocalTermuxDirect(timeoutMs = 1100): Promise<DirectBridgeProbeResult> {
  return probeTermuxEndpointDirect(LOCAL_TERMUX_BRIDGE_URL, timeoutMs);
}

export interface BridgeLatencyGrade {
  grade: 'fast' | 'ok' | 'slow';
  label: string;
  advice: string;
}

export function getBridgeLatencyGrade(latencyMs?: number): BridgeLatencyGrade | null {
  if (typeof latencyMs !== 'number' || !Number.isFinite(latencyMs) || latencyMs < 0) {
    return null;
  }
  if (latencyMs <= 120) {
    return {
      grade: 'fast',
      label: 'فوق‌سریع',
      advice: 'اتصال مستقیم محلی فعال و ایده‌آل برای دانلود سریع بدون تانل است.',
    };
  }
  if (latencyMs <= 450) {
    return {
      grade: 'ok',
      label: 'مناسب',
      advice: 'سرعت پایدار است؛ صف دانلود تک‌به‌تک با اطمینان اجرا می‌شود.',
    };
  }
  return {
    grade: 'slow',
    label: 'کند',
    advice:
      'پینگ بالاست؛ برای آوردن پینگ زیر ۱۰۰ms از اتصال مستقیم محلی (127.0.0.1:8787) روی همین گوشی استفاده کنید.',
  };
}

/**
 * Local-first auto probe: tries 127.0.0.1:8787 with a short timeout first
 * (avoiding Cloudflare Tunnel DNS / proxy latency whenever Termux is on this phone).
 * Only falls back to browser-direct tunnel probe when local direct is unreachable.
 */
export async function probeTermuxWithAutoFallback(params: {
  tunnelUrl?: string;
  localTimeoutMs?: number;
  tunnelTimeoutMs?: number;
}): Promise<{
  preferredMode: BridgeConnectionMode;
  localDirect: DirectBridgeProbeResult;
  browserTunnel: DirectBridgeProbeResult | null;
}> {
  const localDirect = await probeLocalTermuxDirect(params.localTimeoutMs ?? 1100);
  if (localDirect.reachable) {
    return {
      preferredMode: 'local_direct',
      localDirect,
      browserTunnel: null,
    };
  }
  const cleanTunnel = params.tunnelUrl?.trim();
  if (cleanTunnel && /^https:\/\//i.test(cleanTunnel)) {
    const browserTunnel = await probeTermuxEndpointDirect(cleanTunnel, params.tunnelTimeoutMs ?? 3500);
    return {
      preferredMode: browserTunnel.reachable ? 'browser_tunnel' : 'offline',
      localDirect,
      browserTunnel,
    };
  }
  return {
    preferredMode: 'offline',
    localDirect,
    browserTunnel: null,
  };
}

/**
 * Fetches an MP4 clip blob directly from the Termux bridge running on the same
 * phone (`127.0.0.1:8787`) or direct via the Cloudflare tunnel URL in Chrome,
 * reporting REAL byte progress, rolling speed, and ETA via ReadableStream.
 *
 * Importantly, `stallTimer` only activates AFTER HTTP response headers arrive,
 * because Termux runs `yt-dlp` synchronously before flushing the MP4 bytes.
 */
export async function fetchClipBlobFromTermuxDirect(params: {
  baseUrl: string;
  pairingCode: string;
  youtubeUrl: string;
  startSec: number;
  endSec: number;
  timeoutMs?: number;
  stallTimeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (snap: DownloadProgressSnapshot) => void;
}): Promise<Blob> {
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const endpoint = `${cleanBase}/clip?url=${encodeURIComponent(params.youtubeUrl)}&start=${Math.max(0, Math.floor(params.startSec))}&end=${Math.max(Math.floor(params.startSec) + 5, Math.ceil(params.endSec))}`;

  const controller = new AbortController();
  const timeoutMs = params.timeoutMs ?? 150000;
  const stallTimeoutMs = params.stallTimeoutMs ?? 30000;
  let lastByteAt = Date.now();
  let stallTimer: ReturnType<typeof setInterval> | null = null;
  const timer = setTimeout(
    () => controller.abort(new Error('زمان آماده‌سازی یا دانلود برش از Termux تمام شد.')),
    timeoutMs
  );
  const onParentAbort = () => controller.abort(params.signal?.reason);
  params.signal?.addEventListener('abort', onParentAbort, { once: true });

  const startedAtMs = Date.now();
  const samples: SpeedSample[] = [{ timeMs: startedAtMs, bytes: 0 }];

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: {
        'x-pairing-code': params.pairingCode,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      let errMsg = `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(errText) as { error?: string };
        if (parsed.error) errMsg = parsed.error;
      } catch {
        if (errText.trim()) errMsg = errText.trim().slice(0, 140);
      }
      throw new Error(`دریافت مستقیم از Termux ناموفق بود: ${errMsg}`);
    }

    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('application/json') || ct.includes('text/html')) {
      const errText = await res.text().catch(() => '');
      let errMsg = `نوع پاسخ نامعتبر (${ct})`;
      try {
        const parsed = JSON.parse(errText) as { error?: string };
        if (parsed.error) errMsg = parsed.error;
      } catch {
        // ignore JSON parse failure
      }
      throw new Error(`Termux به‌جای ویدیو پیام خطا برگرداند: ${errMsg}`);
    }

    // Response headers arrived: yt-dlp finished slicing and is now streaming bytes.
    lastByteAt = Date.now();
    stallTimer = setInterval(() => {
      if (Date.now() - lastByteAt > stallTimeoutMs) {
        controller.abort(
          new Error('دریافت دیتا از Termux متوقف شد (Stall). اتصال موبایل یا Termux را بررسی کنید.')
        );
      }
    }, 4000);

    const contentLenHeader = res.headers.get('content-length');
    const parsedLen = contentLenHeader ? Number.parseInt(contentLenHeader, 10) : NaN;
    const totalBytes = Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : null;

    if (!res.body || typeof res.body.getReader !== 'function') {
      const blob = await res.blob();
      if (blob.size < 4096) {
        throw new Error('فایل ویدیویی دریافتی از Termux صفر بایت یا ناقص است.');
      }
      const nowMs = Date.now();
      const stats = computeThroughputStats({
        samples: [
          { timeMs: startedAtMs, bytes: 0 },
          { timeMs: nowMs, bytes: blob.size },
        ],
        receivedBytes: blob.size,
        totalBytes: blob.size,
        startedAtMs,
        nowMs,
      });
      params.onProgress?.({
        phase: 'downloading',
        receivedBytes: blob.size,
        totalBytes: blob.size,
        ...stats,
      });
      return blob;
    }

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let receivedBytes = 0;
    let lastEmitMs = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      chunks.push(value);
      receivedBytes += value.byteLength;
      lastByteAt = Date.now();

      const nowMs = lastByteAt;
      samples.push({ timeMs: nowMs, bytes: receivedBytes });
      while (samples.length > 2 && samples[0].timeMs < nowMs - 5000) {
        samples.shift();
      }

      if (params.onProgress && (nowMs - lastEmitMs >= 180 || (totalBytes && receivedBytes >= totalBytes))) {
        lastEmitMs = nowMs;
        const stats = computeThroughputStats({
          samples,
          receivedBytes,
          totalBytes,
          startedAtMs,
          nowMs,
        });
        params.onProgress({
          phase: 'downloading',
          receivedBytes,
          totalBytes,
          ...stats,
        });
      }
    }

    const finalNow = Date.now();
    const finalStats = computeThroughputStats({
      samples,
      receivedBytes,
      totalBytes: totalBytes ?? receivedBytes,
      startedAtMs,
      nowMs: finalNow,
    });
    params.onProgress?.({
      phase: 'downloading',
      receivedBytes,
      totalBytes: totalBytes ?? receivedBytes,
      ...finalStats,
      percent: 100,
      etaSec: 0,
    });

    const blob = new Blob(chunks as BlobPart[], { type: 'video/mp4' });
    if (blob.size < 4096) {
      throw new Error('فایل ویدیویی دریافتی از Termux صفر بایت یا ناقص است.');
    }
    return blob;
  } finally {
    clearTimeout(timer);
    if (stallTimer) clearInterval(stallTimer);
    params.signal?.removeEventListener('abort', onParentAbort);
  }
}

/**
 * Fetches compressed 32kbps MP3 audio directly from Termux `/audio` when Gemini's
 * direct YouTube URL analyzer or server proxy tunnel is unavailable.
 */
export async function fetchAudioBlobFromTermuxDirect(params: {
  baseUrl: string;
  pairingCode: string;
  youtubeUrl: string;
  timeoutMs?: number;
  stallTimeoutMs?: number;
  signal?: AbortSignal;
}): Promise<Blob> {
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const endpoint = `${cleanBase}/audio?url=${encodeURIComponent(params.youtubeUrl)}`;

  const controller = new AbortController();
  const timeoutMs = params.timeoutMs ?? 150000;
  const stallTimeoutMs = params.stallTimeoutMs ?? 30000;
  let lastByteAt = Date.now();
  let stallTimer: ReturnType<typeof setInterval> | null = null;
  const timer = setTimeout(
    () => controller.abort(new Error('زمان دریافت صوت از Termux تمام شد.')),
    timeoutMs
  );
  const onParentAbort = () => controller.abort(params.signal?.reason);
  params.signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: {
        'x-pairing-code': params.pairingCode,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      let errMsg = `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(errText) as { error?: string };
        if (parsed.error) errMsg = parsed.error;
      } catch {
        if (errText.trim()) errMsg = errText.trim().slice(0, 140);
      }
      throw new Error(`دریافت صوت از Termux ناموفق بود: ${errMsg}`);
    }

    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('application/json') || ct.includes('text/html')) {
      throw new Error(`پاسخ صوتی Termux نامعتبر بود (${ct}).`);
    }

    lastByteAt = Date.now();
    stallTimer = setInterval(() => {
      if (Date.now() - lastByteAt > stallTimeoutMs) {
        controller.abort(new Error('دریافت صوت از Termux متوقف شد (Stall).'));
      }
    }, 4000);

    if (!res.body || typeof res.body.getReader !== 'function') {
      const blob = await res.blob();
      if (blob.size < 2048) {
        throw new Error('فایل صوتی دریافتی از Termux خالی یا ناقص است.');
      }
      return blob;
    }

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      chunks.push(value);
      lastByteAt = Date.now();
    }

    const blob = new Blob(chunks as BlobPart[], { type: 'audio/mpeg' });
    if (blob.size < 2048) {
      throw new Error('فایل صوتی دریافتی از Termux خالی یا ناقص است.');
    }
    return blob;
  } finally {
    clearTimeout(timer);
    if (stallTimer) clearInterval(stallTimer);
    params.signal?.removeEventListener('abort', onParentAbort);
  }
}

/**
 * Uploads FormData via XMLHttpRequest so the browser reports REAL upload bytes,
 * rolling speed, and ETA to the studio server.
 */
export function uploadFormDataWithProgress<T = unknown>(params: {
  url: string;
  formData: FormData;
  signal?: AbortSignal;
  timeoutMs?: number;
  onProgress?: (snap: DownloadProgressSnapshot) => void;
}): Promise<{ ok: boolean; status: number; data: T }> {
  const { url, formData, signal, timeoutMs = 180000, onProgress } = params;
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const startedAtMs = Date.now();
    const samples: SpeedSample[] = [{ timeMs: startedAtMs, bytes: 0 }];
    let lastEmitMs = 0;

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      xhr.abort();
      cleanup();
      reject(Object.assign(new Error('آپلود لغو شد.'), { name: 'AbortError' }));
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });

    xhr.open('POST', url, true);
    xhr.timeout = timeoutMs;

    xhr.upload.onprogress = (evt) => {
      if (!onProgress) return;
      const nowMs = Date.now();
      const loaded = evt.loaded;
      const total = evt.lengthComputable && evt.total > 0 ? evt.total : null;
      samples.push({ timeMs: nowMs, bytes: loaded });
      while (samples.length > 2 && samples[0].timeMs < nowMs - 5000) {
        samples.shift();
      }
      if (nowMs - lastEmitMs >= 160 || (total && loaded >= total)) {
        lastEmitMs = nowMs;
        const stats = computeThroughputStats({
          samples,
          receivedBytes: loaded,
          totalBytes: total,
          startedAtMs,
          nowMs,
        });
        onProgress({
          phase: 'uploading',
          receivedBytes: loaded,
          totalBytes: total,
          ...stats,
        });
      }
    };

    xhr.onload = () => {
      cleanup();
      let parsed: unknown = {};
      try {
        parsed = JSON.parse(xhr.responseText || '{}');
      } catch {
        parsed = { error: xhr.responseText?.slice(0, 180) || `HTTP ${xhr.status}` };
      }
      resolve({
        ok: xhr.status >= 200 && xhr.status < 300,
        status: xhr.status,
        data: parsed as T,
      });
    };

    xhr.onerror = () => {
      cleanup();
      reject(new Error('خطای شبکه هنگام ارسال ویدیو به سرور استودیو.'));
    };

    xhr.ontimeout = () => {
      cleanup();
      reject(new Error('زمان ارسال ویدیو به سرور استودیو تمام شد.'));
    };

    xhr.send(formData);
  });
}

/**
 * Combines local same-device probe, browser-direct tunnel probe, and server-side
 * tunnel probe into a single honest, user-friendly status summary.
 */
export function describeCombinedBridgeState(params: {
  localDirect?: DirectBridgeProbeResult | null;
  browserTunnel?: DirectBridgeProbeResult | null;
  serverOnline: boolean;
  serverError?: string;
  serverLatencyMs?: number;
  serverTechnicalCode?: string;
  hasTunnelUrl: boolean;
  hasDraftInput?: boolean;
}): CombinedBridgeState {
  const {
    localDirect,
    browserTunnel,
    serverOnline,
    serverError,
    serverLatencyMs,
    serverTechnicalCode,
    hasTunnelUrl,
    hasDraftInput,
  } = params;

  if (localDirect?.reachable) {
    const lat = `${localDirect.latencyMs}ms`;
    return {
      online: true,
      mode: 'local_direct',
      latencyMs: localDirect.latencyMs,
      tone: 'ok',
      summaryText: `متصل مستقیم روی گوشی (127.0.0.1:8787 · ${lat})`,
      detailText: serverOnline
        ? `اتصال مستقیم گوشی (${lat}) و تانل Cloudflare هر دو فعال هستند.`
        : `Termux مستقیم از مرورگر گوشی در دسترس است (${lat}) — بدون نیاز به تانل Cloudflare یا پروکسی سرور!`,
    };
  }

  if (serverOnline) {
    const lat = serverLatencyMs ? ` (${serverLatencyMs}ms)` : '';
    return {
      online: true,
      mode: 'server_tunnel',
      latencyMs: serverLatencyMs,
      tone: 'ok',
      summaryText: `تانل Cloudflare متصل و فعال است${lat}`,
      detailText: `پل Termux از طریق تانل Cloudflare با موفقیت پاسخ داد${lat}.`,
    };
  }

  if (browserTunnel?.reachable) {
    const lat = `${browserTunnel.latencyMs}ms`;
    return {
      online: true,
      mode: 'browser_tunnel',
      latencyMs: browserTunnel.latencyMs,
      tone: 'ok',
      summaryText: `تانل روی گوشی زنده است (${lat}) — اتصال مستقیم مرورگر فعال`,
      detailText: `تانل از مرورگر گوشی پاسخ داد (${lat})، حتی اگر پروکسی سرور AI Studio به آن دسترسی نداشته باشد.${serverTechnicalCode ? ` (${serverTechnicalCode})` : ''}`,
      technicalCode: serverTechnicalCode,
    };
  }

  if (!hasTunnelUrl) {
    return {
      online: false,
      mode: 'offline',
      tone: 'warn',
      summaryText: hasDraftInput
        ? 'هنوز لینکی ثبت نشده — ابتدا دکمه «اتصال تانل» را بزنید.'
        : 'Termux هنوز متصل نیست (نه روی 127.0.0.1:8787 و نه با لینک تانل).',
      detailText: hasDraftInput
        ? 'لینک را وارد کرده‌اید اما ثبت نشده است؛ دکمه «اتصال تانل» را بزنید.'
        : 'اسکریپت جدید Termux را یک بار اجرا کنید تا اتصال مستقیم گوشی (127.0.0.1:8787) خودکار فعال شود.',
    };
  }

  return {
    online: false,
    mode: 'offline',
    tone: 'err',
    technicalCode: serverTechnicalCode,
    summaryText:
      serverError || 'تانل Termux پاسخ نداد. مطمئن شوید Termux باز است.',
    detailText:
      serverError ||
      'نه اتصال مستقیم گوشی (127.0.0.1:8787) و نه تانل Cloudflare پاسخ ندادند.',
  };
}

export interface TermuxStorageFile {
  name: string;
  path: string;
  folderLabel?: string;
  sizeBytes: number;
  sizeMb: number;
  mtime: number;
  isEpisode?: boolean;
}

export interface TermuxFileProbeResult {
  ok: boolean;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
}

export async function probeTermuxFileDirect(params: {
  baseUrl: string;
  pairingCode: string;
  filePath: string;
  timeoutMs?: number;
}): Promise<TermuxFileProbeResult | null> {
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  try {
    const res = await fetch(
      `${cleanBase}/termux-probe?path=${encodeURIComponent(params.filePath)}&code=${encodeURIComponent(params.pairingCode)}`,
      {
        headers: { 'x-pairing-code': params.pairingCode },
        signal: AbortSignal.timeout(params.timeoutMs ?? 8000),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<TermuxFileProbeResult>;
    if (!data.ok || !Number.isFinite(data.durationSec)) return null;
    return {
      ok: true,
      durationSec: Number(data.durationSec || 0),
      width: Number(data.width || 1280),
      height: Number(data.height || 720),
      fps: Number(data.fps || 30),
      hasAudio: Boolean(data.hasAudio ?? true),
    };
  } catch {
    return null;
  }
}

export async function fetchTermuxFilesDirect(params: {
  baseUrl: string;
  pairingCode: string;
  timeoutMs?: number;
}): Promise<TermuxStorageFile[]> {
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const res = await fetch(`${cleanBase}/files?code=${encodeURIComponent(params.pairingCode)}`, {
    headers: { 'x-pairing-code': params.pairingCode },
    signal: AbortSignal.timeout(params.timeoutMs ?? 9000),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    let errMsg = `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(txt) as { error?: string };
      if (parsed.error) errMsg = parsed.error;
    } catch {}
    throw new Error(`خطا در خواندن فایل‌های Termux: ${errMsg}`);
  }
  const data = (await res.json()) as { ok?: boolean; files?: TermuxStorageFile[] };
  return Array.isArray(data.files) ? data.files : [];
}

function extractTermuxErrorFromText(txt: string, fallbackStatus: number): string {
  const trimmed = (txt || '').trim();
  if (!trimmed) return `HTTP ${fallbackStatus}`;
  try {
    const parsed = JSON.parse(trimmed) as { error?: string };
    if (parsed?.error) return parsed.error;
  } catch {
    // Plain text fallback
  }
  return trimmed.slice(0, 260);
}

export async function fetchTermuxAudioBlobFromPathDirect(params: {
  baseUrl: string;
  pairingCode: string;
  filePath: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<Blob> {
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const endpoint = `${cleanBase}/termux-audio?path=${encodeURIComponent(params.filePath)}`;
  const controller = new AbortController();
  const timeoutMs = params.timeoutMs ?? 90000;
  const timer = setTimeout(() => {
    controller.abort(new DOMException(`زمان استخراج صوت از Termux به پایان رسید (${Math.round(timeoutMs / 1000)} ثانیه).`, 'TimeoutError'));
  }, timeoutMs);
  const onParentAbort = () => controller.abort(params.signal?.reason);
  if (params.signal) {
    if (params.signal.aborted) {
      clearTimeout(timer);
      controller.abort(params.signal.reason);
    } else {
      params.signal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  try {
    const res = await fetch(endpoint, {
      headers: { 'x-pairing-code': params.pairingCode },
      signal: controller.signal,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`خطا در استخراج صوت فایل از Termux (${extractTermuxErrorFromText(txt, res.status)})`);
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json') || contentType.includes('text/html')) {
      const txt = await res.text().catch(() => '');
      throw new Error(`پاسخ غیرصوتی از Termux (${extractTermuxErrorFromText(txt, res.status)})`);
    }
    const blob = await res.blob();
    if (blob.size < 1024) {
      throw new Error('فایل صوتی دریافت‌شده از Termux خالی یا ناقص بود (کمتر از ۱ کیلوبایت).');
    }
    return blob;
  } finally {
    clearTimeout(timer);
    if (params.signal) params.signal.removeEventListener('abort', onParentAbort);
  }
}

export async function fetchTermuxSliceFromPathDirect(params: {
  baseUrl: string;
  pairingCode: string;
  filePath: string;
  startSec: number;
  endSec: number;
  timeoutMs?: number;
  stallTimeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (snap: DownloadProgressSnapshot) => void;
}): Promise<Blob> {
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const s = Math.max(0, Math.floor(params.startSec));
  const e = Math.max(s + 5, Math.ceil(params.endSec));
  const endpoint = `${cleanBase}/termux-slice?path=${encodeURIComponent(params.filePath)}&start=${s}&end=${e}`;

  const startedAtMs = Date.now();
  const samples: SpeedSample[] = [{ timeMs: startedAtMs, bytes: 0 }];
  const totalTimeoutMs = params.timeoutMs ?? 90000;
  const stallTimeoutMs = params.stallTimeoutMs ?? 30000;
  const controller = new AbortController();
  const overallTimer = setTimeout(() => {
    controller.abort(new DOMException(`زمان برش فایل در Termux به پایان رسید (${Math.round(totalTimeoutMs / 1000)} ثانیه).`, 'TimeoutError'));
  }, totalTimeoutMs);
  let stallTimer: ReturnType<typeof setTimeout> | null = null;
  const resetStallTimer = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      controller.abort(new DOMException('دریافت برش ویدیو از Termux متوقف شد (عدم دریافت داده جدید).', 'TimeoutError'));
    }, stallTimeoutMs);
  };
  const onParentAbort = () => controller.abort(params.signal?.reason);
  if (params.signal) {
    if (params.signal.aborted) {
      clearTimeout(overallTimer);
      controller.abort(params.signal.reason);
    } else {
      params.signal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  try {
    const res = await fetch(endpoint, {
      headers: { 'x-pairing-code': params.pairingCode },
      signal: controller.signal,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`خطا در برش فایل محلی در Termux (${extractTermuxErrorFromText(txt, res.status)})`);
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json') || contentType.includes('text/html')) {
      const txt = await res.text().catch(() => '');
      throw new Error(`پاسخ غیر‌ویدیویی از Termux (${extractTermuxErrorFromText(txt, res.status)})`);
    }

    const contentLenHeader = res.headers.get('content-length');
    const parsedLen = contentLenHeader ? Number.parseInt(contentLenHeader, 10) : NaN;
    const totalBytes = Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : null;

    if (!res.body || typeof res.body.getReader !== 'function') {
      const blob = await res.blob();
      if (blob.size < 4096) {
        throw new Error('برش ویدیوی دریافت‌شده از Termux خالی یا ناقص است (کمتر از ۴ کیلوبایت).');
      }
      return blob;
    }

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let receivedBytes = 0;
    let lastEmitMs = 0;
    resetStallTimer();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      resetStallTimer();
      chunks.push(value);
      receivedBytes += value.byteLength;
      const nowMs = Date.now();
      samples.push({ timeMs: nowMs, bytes: receivedBytes });

      if (params.onProgress && (nowMs - lastEmitMs >= 150 || (totalBytes && receivedBytes >= totalBytes))) {
        lastEmitMs = nowMs;
        const stats = computeThroughputStats({
          samples,
          receivedBytes,
          totalBytes,
          startedAtMs,
          nowMs,
        });
        params.onProgress({
          phase: 'downloading',
          receivedBytes,
          totalBytes,
          ...stats,
        });
      }
    }

    const finalBlob = new Blob(chunks as BlobPart[], { type: 'video/mp4' });
    if (finalBlob.size < 4096) {
      throw new Error('برش ویدیوی دریافت‌شده از Termux خالی یا ناقص است (کمتر از ۴ کیلوبایت).');
    }
    return finalBlob;
  } finally {
    clearTimeout(overallTimer);
    if (stallTimer) clearTimeout(stallTimer);
    if (params.signal) params.signal.removeEventListener('abort', onParentAbort);
  }
}

export interface ParsedYtDlpLine {
  percent?: number;
  totalSizeText?: string;
  speedText?: string;
  etaText?: string;
  stage?: 'downloading' | 'merging';
  destinationPath?: string;
  mergedPath?: string;
  errorLine?: string;
}

export function parseYtDlpProgressLine(rawLine: string): ParsedYtDlpLine | null {
  const line = (rawLine || '').trim();
  if (!line) return null;

  const mergerMatch = line.match(/^\[Merger\]\s+Merging formats into\s+"(.+)"/i);
  if (mergerMatch) {
    return {
      stage: 'merging',
      percent: 99,
      mergedPath: mergerMatch[1].trim(),
    };
  }

  const alreadyMatch = line.match(/^\[download\]\s+(.+?)\s+has already been downloaded/i);
  if (alreadyMatch) {
    return {
      stage: 'downloading',
      percent: 100,
      destinationPath: alreadyMatch[1].trim().replace(/^"|"$/g, ''),
    };
  }

  const destMatch = line.match(/^\[download\]\s+Destination:\s+(.+)$/i);
  if (destMatch) {
    return {
      stage: 'downloading',
      destinationPath: destMatch[1].trim(),
    };
  }

  const progMatch = line.match(
    /\[download\]\s+(\d+(?:\.\d+)?)%\s+of\s+~?\s*([^\s]+)(?:\s+at\s+([^\s]+))?(?:\s+ETA\s+([^\s]+))?/i
  );
  if (progMatch) {
    const pct = Number.parseFloat(progMatch[1]);
    return {
      stage: 'downloading',
      percent: Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : undefined,
      totalSizeText: progMatch[2],
      speedText: progMatch[3] && progMatch[3] !== 'Unknown' ? progMatch[3] : undefined,
      etaText: progMatch[4] && progMatch[4] !== 'Unknown' ? progMatch[4] : undefined,
    };
  }

  const completeSummaryMatch = line.match(
    /\[download\]\s+100%\s+of\s+([^\s]+)\s+in\s+[^\s]+(?:\s+at\s+([^\s]+))?/i
  );
  if (completeSummaryMatch) {
    return {
      stage: 'downloading',
      percent: 100,
      totalSizeText: completeSummaryMatch[1],
      speedText: completeSummaryMatch[2],
      etaText: '00:00',
    };
  }

  if (/^ERROR:/i.test(line)) {
    return {
      errorLine: line.replace(/^ERROR:\s*/i, '').trim(),
    };
  }

  return null;
}

export function findDownloadedTermuxFile(
  files: TermuxStorageFile[],
  hint: { filePath?: string; fileName?: string; videoId?: string | null }
): TermuxStorageFile | null {
  if (!Array.isArray(files) || files.length === 0) return null;
  if (hint.filePath) {
    const byPath = files.find((f) => f.path === hint.filePath);
    if (byPath) return byPath;
  }
  if (hint.fileName) {
    const targetLower = hint.fileName.toLowerCase();
    const byName = files.find((f) => f.name.toLowerCase() === targetLower);
    if (byName) return byName;
  }
  if (hint.videoId) {
    const idLower = hint.videoId.toLowerCase();
    const byId = files.find(
      (f) => f.name.toLowerCase().includes(`[${idLower}]`) || f.name.toLowerCase().includes(idLower)
    );
    if (byId) return byId;
  }
  return null;
}

export async function fetchTermuxAnalysisVideoFromPathDirect(params: {
  baseUrl: string;
  pairingCode: string;
  filePath: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<Blob> {
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const endpoint = `${cleanBase}/termux-analysis-video?path=${encodeURIComponent(params.filePath)}`;
  const controller = new AbortController();
  const timeoutMs = params.timeoutMs ?? 150000;
  const timer = setTimeout(() => {
    controller.abort(
      new DOMException(
        `زمان آماده‌سازی ویدیوی تحلیلی در Termux به پایان رسید (${Math.round(timeoutMs / 1000)} ثانیه).`,
        'TimeoutError'
      )
    );
  }, timeoutMs);
  const onParentAbort = () => controller.abort(params.signal?.reason);
  if (params.signal) {
    if (params.signal.aborted) {
      clearTimeout(timer);
      controller.abort(params.signal.reason);
    } else {
      params.signal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  try {
    const res = await fetch(endpoint, {
      headers: { 'x-pairing-code': params.pairingCode },
      signal: controller.signal,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(
        `خطا در آماده‌سازی ویدیو از Termux (${extractTermuxErrorFromText(txt, res.status)})`
      );
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json') || contentType.includes('text/html')) {
      const txt = await res.text().catch(() => '');
      throw new Error(
        `پاسخ غیر‌ویدیویی از Termux (${extractTermuxErrorFromText(txt, res.status)})`
      );
    }
    const blob = await res.blob();
    if (blob.size < 4096) {
      throw new Error('فایل ویدیویی تحلیلی دریافت‌شده از Termux خالی یا ناقص بود.');
    }
    return blob;
  } finally {
    clearTimeout(timer);
    if (params.signal) params.signal.removeEventListener('abort', onParentAbort);
  }
}

export async function triggerTermuxDownloadDirect(params: {
  baseUrl: string;
  pairingCode: string;
  youtubeUrl: string;
}): Promise<{
  ok: boolean;
  downloadId?: string;
  message: string;
  existingFile?: { path: string; name: string };
}> {
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const res = await fetch(
    `${cleanBase}/download-episode?url=${encodeURIComponent(params.youtubeUrl)}`,
    {
      headers: { 'x-pairing-code': params.pairingCode },
      signal: AbortSignal.timeout(12000),
    }
  );
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(
      `خطا در ارسال دستور دانلود به Termux (${extractTermuxErrorFromText(txt, res.status)})`
    );
  }
  return await res.json();
}

export async function pollTermuxDownloadStatusDirect(params: {
  baseUrl: string;
  pairingCode: string;
  downloadId: string;
}): Promise<TermuxDownloadProgress | null> {
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const res = await fetch(
    `${cleanBase}/download-status?id=${encodeURIComponent(params.downloadId)}&code=${encodeURIComponent(params.pairingCode)}`,
    {
      headers: { 'x-pairing-code': params.pairingCode },
      signal: AbortSignal.timeout(6000),
    }
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(
      `خطا در خواندن وضعیت دانلود Termux (${extractTermuxErrorFromText(txt, res.status)})`
    );
  }
  const data = (await res.json()) as { ok?: boolean; job?: TermuxDownloadProgress };
  return data.job || null;
}

export function computeSmartKeyframeTimestamps(durationSec: number, maxFrames = 8): number[] {
  const safeDur = Number.isFinite(durationSec) && durationSec > 2 ? durationSec : 60;
  const count = Math.max(2, Math.min(12, Math.floor(maxFrames)));
  const startPad = Math.min(2, safeDur * 0.05);
  const endPad = Math.max(startPad + 1, safeDur - Math.min(2, safeDur * 0.05));
  const span = Math.max(1, endPad - startPad);
  const result: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const ratio = count === 1 ? 0.5 : i / (count - 1);
    const t = Math.round((startPad + ratio * span) * 10) / 10;
    if (result.length === 0 || t - result[result.length - 1] >= 0.4) {
      result.push(t);
    }
  }
  return result;
}

export function buildClipFilenameFromCandidate(
  title: string,
  startSec: number,
  endSec: number,
  index = 1
): string {
  const cleanTitle = (title || 'short')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, '_')
    .trim()
    .slice(0, 42);
  const s = Math.max(0, Math.floor(startSec));
  const e = Math.max(s + 1, Math.ceil(endSec));
  const padIdx = String(Math.max(1, Math.floor(index))).padStart(2, '0');
  return `${padIdx}_${cleanTitle || 'short'}_${s}s-${e}s.mp4`;
}

export function decodeBase64ToBlob(base64: string, mimeType = 'audio/mpeg'): Blob {
  const clean = (base64 || '').replace(/^data:[^;]+;base64,/, '').trim();
  const binary = atob(clean);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export async function fetchTermuxSmartPackFromPathDirect(params: {
  baseUrl: string;
  pairingCode: string;
  filePath: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<TermuxSmartPackPayload> {
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const endpoint = `${cleanBase}/termux-smart-pack?path=${encodeURIComponent(params.filePath)}`;
  const timeoutMs = params.timeoutMs ?? 120000;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(
      new DOMException(
        `زمان آماده‌سازی بسته سبک (صوت + فریم) در Termux تمام شد (${Math.round(timeoutMs / 1000)} ثانیه).`,
        'TimeoutError'
      )
    );
  }, timeoutMs);
  const onParentAbort = () => controller.abort(params.signal?.reason);
  if (params.signal) {
    if (params.signal.aborted) {
      clearTimeout(timer);
      controller.abort(params.signal.reason);
    } else {
      params.signal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  try {
    const res = await fetch(endpoint, {
      headers: { 'x-pairing-code': params.pairingCode },
      signal: controller.signal,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(
        `خطا در استخراج بسته سریع Termux (${extractTermuxErrorFromText(txt, res.status)})`
      );
    }
    const data = (await res.json()) as Partial<TermuxSmartPackPayload>;
    if (!data?.ok || !data.audioBase64) {
      throw new Error('بسته صوت و فریم دریافتی از Termux ناقص بود.');
    }
    return {
      ok: true,
      durationSec: Number(data.durationSec || 0),
      width: Number(data.width || 1280),
      height: Number(data.height || 720),
      fps: Number(data.fps || 30),
      audioMimeType: data.audioMimeType || 'audio/mpeg',
      audioBase64: data.audioBase64,
      keyframes: Array.isArray(data.keyframes) ? (data.keyframes as SmartKeyframeItem[]) : [],
    };
  } finally {
    clearTimeout(timer);
    if (params.signal) params.signal.removeEventListener('abort', onParentAbort);
  }
}

export async function fetchTermuxLightAudioFromUrlDirect(params: {
  baseUrl: string;
  pairingCode: string;
  youtubeUrl: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<Blob> {
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const endpoint = `${cleanBase}/light-hunt-audio?url=${encodeURIComponent(params.youtubeUrl)}`;
  const timeoutMs = params.timeoutMs ?? 150000;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(
      new DOMException(
        `زمان دریافت صوت سبک یوتیوب در Termux تمام شد (${Math.round(timeoutMs / 1000)} ثانیه).`,
        'TimeoutError'
      )
    );
  }, timeoutMs);
  const onParentAbort = () => controller.abort(params.signal?.reason);
  if (params.signal) {
    if (params.signal.aborted) {
      clearTimeout(timer);
      controller.abort(params.signal.reason);
    } else {
      params.signal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  try {
    const res = await fetch(endpoint, {
      headers: { 'x-pairing-code': params.pairingCode },
      signal: controller.signal,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(
        `خطا در دریافت صوت سبک از Termux (${extractTermuxErrorFromText(txt, res.status)})`
      );
    }
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('application/json') || ct.includes('text/html')) {
      const txt = await res.text().catch(() => '');
      throw new Error(`پاسخ غیرصوتی از Termux (${extractTermuxErrorFromText(txt, res.status)})`);
    }
    const blob = await res.blob();
    if (blob.size < 2048) {
      throw new Error('صوت سبک دریافت‌شده از Termux خالی یا ناقص است.');
    }
    return blob;
  } finally {
    clearTimeout(timer);
    if (params.signal) params.signal.removeEventListener('abort', onParentAbort);
  }
}

export async function saveClipSectionToPhoneViaTermuxDirect(params: {
  baseUrl: string;
  pairingCode: string;
  youtubeUrl?: string;
  localFilePath?: string;
  startSec: number;
  endSec: number;
  fileName: string;
  timeoutMs?: number;
}): Promise<TermuxSectionSaveResult> {
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const s = Math.max(0, Math.floor(params.startSec));
  const e = Math.max(s + 5, Math.ceil(params.endSec));
  const endpoint = params.localFilePath
    ? `${cleanBase}/termux-slice?path=${encodeURIComponent(params.localFilePath)}&start=${s}&end=${e}&save=1&mode=save_only&filename=${encodeURIComponent(params.fileName)}`
    : `${cleanBase}/clip?url=${encodeURIComponent(params.youtubeUrl || '')}&start=${s}&end=${e}&save=1&mode=save_only&filename=${encodeURIComponent(params.fileName)}`;

  const res = await fetch(endpoint, {
    headers: { 'x-pairing-code': params.pairingCode },
    signal: AbortSignal.timeout(params.timeoutMs ?? 150000),
  });
  const txt = await res.text().catch(() => '');
  let parsed: Partial<TermuxSectionSaveResult> & { error?: string } = {};
  try {
    parsed = JSON.parse(txt);
  } catch {}
  if (!res.ok || !parsed.ok || !parsed.filePath) {
    throw new Error(parsed.error || `ذخیره تیکه شورتس روی گوشی ناموفق بود (HTTP ${res.status})`);
  }
  return {
    ok: true,
    filePath: parsed.filePath,
    fileName: parsed.fileName || params.fileName,
    sizeMb: Number(parsed.sizeMb || 0),
    storageDir: parsed.storageDir || 'Download/SoheilShorts/Clips',
  };
}

export interface TermuxCaptionsResult {
  ok: boolean;
  lang?: string;
  vtt?: string;
  text: string;
  segments: Array<{ startSec: number; endSec: number; text: string }>;
}

export async function fetchTermuxCaptionsFromUrlDirect(params: {
  baseUrl: string;
  pairingCode: string;
  youtubeUrl: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<TermuxCaptionsResult> {
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const endpoint = `${cleanBase}/captions?url=${encodeURIComponent(params.youtubeUrl)}`;
  const timeoutMs = params.timeoutMs ?? 40000;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('زمان دریافت زیرنویس از Termux به پایان رسید.', 'TimeoutError'));
  }, timeoutMs);
  const onParentAbort = () => controller.abort(params.signal?.reason);
  if (params.signal) {
    if (params.signal.aborted) {
      clearTimeout(timer);
      controller.abort(params.signal.reason);
    } else {
      params.signal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  try {
    const res = await fetch(endpoint, {
      headers: { 'x-pairing-code': params.pairingCode },
      signal: controller.signal,
    });
    const txt = await res.text().catch(() => '');
    let parsed: Partial<TermuxCaptionsResult> & { error?: string } = {};
    try {
      parsed = JSON.parse(txt);
    } catch {}
    if (!res.ok || !parsed.ok || (!parsed.text && !parsed.vtt)) {
      throw new Error(parsed.error || `دریافت زیرنویس از Termux ناموفق بود (HTTP ${res.status})`);
    }
    return {
      ok: true,
      lang: parsed.lang,
      vtt: parsed.vtt,
      text: parsed.text || '',
      segments: Array.isArray(parsed.segments) ? parsed.segments : [],
    };
  } finally {
    clearTimeout(timer);
    if (params.signal) params.signal.removeEventListener('abort', onParentAbort);
  }
}

export interface TermuxCookieValidationResult {
  ok: boolean;
  valid: boolean;
  cookiePath?: string;
  title?: string;
  reason?: string;
}

export async function validateTermuxCookiesDirect(params: {
  baseUrl: string;
  pairingCode: string;
  youtubeUrl?: string;
  timeoutMs?: number;
}): Promise<TermuxCookieValidationResult> {
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const query = params.youtubeUrl
    ? `?url=${encodeURIComponent(params.youtubeUrl)}`
    : '';
  const res = await fetch(`${cleanBase}/validate-cookies${query}`, {
    method: 'POST',
    headers: { 'x-pairing-code': params.pairingCode },
    signal: AbortSignal.timeout(params.timeoutMs ?? 35000),
  });
  const txt = await res.text().catch(() => '');
  let parsed: Partial<TermuxCookieValidationResult> & { error?: string } = {};
  try {
    parsed = JSON.parse(txt);
  } catch {}
  if (!res.ok) {
    throw new Error(parsed.reason || parsed.error || `خطای تست کوکی‌ها (HTTP ${res.status})`);
  }
  return {
    ok: true,
    valid: Boolean(parsed.valid),
    cookiePath: parsed.cookiePath,
    title: parsed.title,
    reason: parsed.reason,
  };
}

// ── User-Friendly No-Tunnel & Termux Disconnect Recovery Guides ───────────────

export type TermuxRecoveryScenario =
  | 'healthy_local'
  | 'healthy_tunnel'
  | 'port_busy'
  | 'outdated_bridge'
  | 'cookies_missing'
  | 'storage_permission'
  | 'tunnel_proxy_blocked'
  | 'tunnel_dns_dead'
  | 'timeout_or_stall'
  | 'vpn_or_chrome_block'
  | 'bridge_stopped';

export interface TermuxQuickCommand {
  id: string;
  label: string;
  command: string;
  note: string;
}

export interface TermuxRecoveryGuide {
  scenario: TermuxRecoveryScenario;
  tone: 'ok' | 'warn' | 'err';
  badgeFa: string;
  titleFa: string;
  summaryFa: string;
  noTunnelTipFa: string;
  stepsFa: string[];
  commands: TermuxQuickCommand[];
  diagnosis?: ErrorDiagnosis;
}

export const TERMUX_RECOVERY_COMMANDS = {
  startNoTunnel: 'NO_TUNNEL=1 bash ~/soheil.sh',
  startNoTunnelWakeLock: 'termux-wake-lock; NO_TUNNEL=1 bash ~/soheil.sh',
  freePortAndRestart: 'pkill -f bridge.mjs; NO_TUNNEL=1 bash ~/soheil.sh',
  checkHealthLocal: 'curl -s http://127.0.0.1:8787/health',
  checkCookies: 'ls -lh /sdcard/Download/cookies.txt ~/cookies.txt 2>&1',
  grantStorage: 'termux-setup-storage',
  updateYtDlp: 'pip install -U yt-dlp && yt-dlp --version',
  cleanTempOutputs: 'rm -f ~/outputs/*.part ~/outputs/*.ytdl && ls -lh ~/outputs/',
} as const;

/**
 * Classifies any raw Termux / bridge error using the central error knowledge base.
 */
export function diagnoseTermuxBridgeError(err: unknown): ErrorDiagnosis {
  return diagnoseErrorText(err, { source: 'termux' });
}

/**
 * Returns true when running on the same Android phone where NO_TUNNEL=1 avoids
 * Cloudflare Tunnel disconnects, DNS expiry, and proxy 502 errors completely.
 */
export function shouldRecommendNoTunnel(params: {
  localDirectReachable?: boolean;
  serverTechnicalCode?: string;
  latencyMs?: number;
  hasTunnelUrl?: boolean;
}): boolean {
  if (params.localDirectReachable) return true;
  if (params.serverTechnicalCode?.startsWith('PROXY_')) return true;
  if (params.serverTechnicalCode === 'ENOTFOUND' || params.serverTechnicalCode === 'ECONNRESET') {
    return true;
  }
  if (typeof params.latencyMs === 'number' && params.latencyMs > 450) return true;
  return !params.hasTunnelUrl;
}

/**
 * Builds a calm, step-by-step Persian recovery guide tailored to the exact
 * Termux / No-Tunnel disconnect state so non-technical users can recover in 10 seconds.
 */
export function buildNoTunnelRecoveryGuide(params: {
  localDirect?: DirectBridgeProbeResult | null;
  browserTunnel?: DirectBridgeProbeResult | null;
  serverOnline?: boolean;
  serverTechnicalCode?: string;
  lastErrorText?: string | null;
  hasCookies?: boolean;
  bridgeVersion?: number;
  minRecommendedVersion?: number;
}): TermuxRecoveryGuide {
  const minVer = params.minRecommendedVersion ?? 7;
  const errText = [
    params.lastErrorText || '',
    params.localDirect?.error || '',
    params.serverTechnicalCode || '',
  ]
    .filter(Boolean)
    .join(' | ');
  const diag = errText ? diagnoseTermuxBridgeError(errText) : undefined;
  const effectiveVersion = params.bridgeVersion ?? params.localDirect?.version ?? params.browserTunnel?.version;
  const effectiveCookies = params.hasCookies ?? params.localDirect?.hasCookies ?? params.browserTunnel?.hasCookies;

  const baseNoTunnelCmd: TermuxQuickCommand = {
    id: 'cmd-no-tunnel-wake',
    label: 'اجرای مستقیم بدون تونل (پیشنهادی)',
    command: TERMUX_RECOVERY_COMMANDS.startNoTunnelWakeLock,
    note: 'بدون نیاز به تونل کلادفلر؛ پینگ صفر و جلوگیری از خاموش شدن Termux در پس‌زمینه.',
  };

  const healthCheckCmd: TermuxQuickCommand = {
    id: 'cmd-check-local',
    label: 'بررسی زنده پورت محلی',
    command: TERMUX_RECOVERY_COMMANDS.checkHealthLocal,
    note: 'اگر ok:true برگرداند، یعنی Termux روی گوشی آماده و سالم است.',
  };

  // 1. Healthy local direct connection
  if (params.localDirect?.reachable) {
    if (typeof effectiveVersion === 'number' && effectiveVersion < minVer) {
      return {
        scenario: 'outdated_bridge',
        tone: 'warn',
        badgeFa: `متصل (نسخه قدیمی v${effectiveVersion})`,
        titleFa: 'اتصال مستقیم برقرار است ولی پل نیاز به آپدیت دارد',
        summaryFa: 'برای دریافت زیرنویس فوق‌سریع و بررسی خودکار کوکی، نسخه جدید اسکریپت Termux را یک‌بار اجرا کنید.',
        noTunnelTipFa: 'حالت بدون تونل (NO_TUNNEL=1) فعال و سریع است.',
        stepsFa: [
          'پنجره «اتصال گوشی» را باز کن و دستور نصب نسخه جدید را کپی کن.',
          'یک‌بار در Termux اجرا کن تا bridge به نسخه جدید ارتقا یابد.',
          'دوباره روی «تست مجدد» بزن.',
        ],
        commands: [baseNoTunnelCmd, healthCheckCmd],
        diagnosis: diag,
      };
    }

    if (effectiveCookies === false) {
      return {
        scenario: 'cookies_missing',
        tone: 'warn',
        badgeFa: 'متصل · بدون کوکی',
        titleFa: 'پل Termux وصل است، اما فایل cookies.txt پیدا نشد',
        summaryFa: 'برای جلوگیری از خطای ربات یوتیوب، فایل cookies.txt باید در پوشه Download گوشی باشد.',
        noTunnelTipFa: `اتصال مستقیم روی 127.0.0.1:8787 فعال است (${params.localDirect.latencyMs}ms).`,
        stepsFa: [
          'مطمئن شو فایل دقیقاً با نام cookies.txt در پوشه Download گوشی ذخیره شده است.',
          'اگر Termux اجازه دسترسی به حافظه ندارد، دستور termux-setup-storage را بزن.',
          'با دستور زیر وجود فایل را چک کن و دکمه «تست کوکی‌ها» را بزن.',
        ],
        commands: [
          {
            id: 'cmd-check-cookies',
            label: 'بررسی فایل cookies.txt',
            command: TERMUX_RECOVERY_COMMANDS.checkCookies,
            note: 'نباید پیام No such file یا حجم 0 نمایش دهد.',
          },
          {
            id: 'cmd-storage',
            label: 'اجازه دسترسی به حافظه گوشی',
            command: TERMUX_RECOVERY_COMMANDS.grantStorage,
            note: 'در پنجره اندروید روی Allow بزنید.',
          },
        ],
        diagnosis: diag,
      };
    }

    return {
      scenario: 'healthy_local',
      tone: 'ok',
      badgeFa: `آنلاین مستقیم · ${params.localDirect.latencyMs}ms`,
      titleFa: 'اتصال بدون تونل سالم و آماده است',
      summaryFa: 'استودیو مستقیم به Termux روی همین گوشی وصل است؛ بدون نیاز به تونل کلادفلر یا پروکسی.',
      noTunnelTipFa: 'برای قطع نشدن در طول کار، فقط نوتیفیکیشن Termux را نبندید.',
      stepsFa: [
        'اگر هنگام برش طولانی اتصال کند شد، اینترنت/VPN را ثابت نگه دارید.',
        'برای پیشگیری از خواب رفتن گوشی می‌توانید termux-wake-lock را فعال نگه دارید.',
      ],
      commands: [healthCheckCmd],
    };
  }

  // 2. Tunnel is online while local direct isn't
  if (params.browserTunnel?.reachable || params.serverOnline) {
    return {
      scenario: 'healthy_tunnel',
      tone: 'ok',
      badgeFa: 'متصل از طریق تونل',
      titleFa: 'پل Termux از طریق تونل کلادفلر متصل است',
      summaryFa: 'اگر استودیو را روی همان گوشی باز کرده‌اید، با NO_TUNNEL=1 سرعت خیلی بیشتر و بدون قطعی می‌گیرید.',
      noTunnelTipFa: 'اتصال مستقیم 127.0.0.1:8787 هیچ وابستگی به کلادفلر و DNS ندارد.',
      stepsFa: [
        'برای کار روی کامپیوتر دیگر: همین تونل فعلی را حفظ کنید.',
        'برای کار روی همان گوشی: دستور بدون تونل را اجرا کنید تا پینگ زیر ۱۰۰ms شود.',
      ],
      commands: [baseNoTunnelCmd],
    };
  }

  // 3. Specific offline error classifications
  if (diag?.ruleId === 'termux_port_busy') {
    return {
      scenario: 'port_busy',
      tone: 'err',
      badgeFa: 'پورت 8787 اشغال است',
      titleFa: 'نسخه قبلی پل هنوز روی پورت 8787 گیر کرده است',
      summaryFa: 'کافی است فرآیند قبلی بسته شود و پل No-Tunnel دوباره روشن شود.',
      noTunnelTipFa: 'این خطا معمولاً بعد از ریستارت ناگهانی یا اجرای دوباره اسکریپت رخ می‌دهد.',
      stepsFa: [
        'دستور آزادسازی پورت و اجرای مجدد را در Termux کپی و اجرا کن.',
        'منتظر بمان پیام آماده شدن روی 127.0.0.1:8787 نمایش داده شود.',
        'در استودیو روی «تست مجدد اتصال» بزن.',
      ],
      commands: [
        {
          id: 'cmd-kill-port',
          label: 'بستن نسخه قبلی و اجرای تازه',
          command: TERMUX_RECOVERY_COMMANDS.freePortAndRestart,
          note: 'پورت 8787 را تمیز می‌کند و بلافاصله حالت بدون تونل را بالا می‌آورد.',
        },
        healthCheckCmd,
      ],
      diagnosis: diag,
    };
  }

  if (diag?.ruleId === 'termux_storage_permission') {
    return {
      scenario: 'storage_permission',
      tone: 'err',
      badgeFa: 'عدم دسترسی حافظه',
      titleFa: 'Termux اجازه خواندن پوشه Download را ندارد',
      summaryFa: 'بدون این دسترسی نه کوکی‌ها خوانده می‌شوند و نه ویدیوها ذخیره.',
      noTunnelTipFa: 'این تنظیم فقط یک‌بار روی هر گوشی انجام می‌شود.',
      stepsFa: [
        'دستور دسترسی حافظه را در Termux بزن و گزینه Allow را تایید کن.',
        'سپس پل No-Tunnel را دوباره اجرا کن.',
      ],
      commands: [
        {
          id: 'cmd-grant-storage',
          label: 'فعال‌سازی دسترسی حافظه',
          command: TERMUX_RECOVERY_COMMANDS.grantStorage,
          note: 'پنجره اجازه اندروید را روی Allow قرار دهید.',
        },
        baseNoTunnelCmd,
      ],
      diagnosis: diag,
    };
  }

  if (diag?.ruleId === 'cookies_expired_or_bot') {
    return {
      scenario: 'cookies_missing',
      tone: 'err',
      badgeFa: 'خطای کوکی / ربات یوتیوب',
      titleFa: 'کوکی‌های یوتیوب منقضی شده‌اند یا پیدا نشدند',
      summaryFa: 'یوتیوب درخواست را ربات تشخیص داده است؛ با فایل cookies.txt تازه مشکل برطرف می‌شود.',
      noTunnelTipFa: 'در کنار کوکی سالم، از حالت No-Tunnel روی همین گوشی استفاده کنید.',
      stepsFa: [
        'فایل cookies.txt تازه را در /sdcard/Download/cookies.txt ذخیره کن.',
        'در Termux وجود فایل را با دستور زیر بررسی کن.',
        'برگرد و دکمه «تست کوکی‌ها» را بزن.',
      ],
      commands: [
        {
          id: 'cmd-check-cookies',
          label: 'بررسی فایل کوکی در Termux',
          command: TERMUX_RECOVERY_COMMANDS.checkCookies,
          note: 'مطمئن شو حجم فایل بیشتر از صفر است.',
        },
        {
          id: 'cmd-update-ytdlp',
          label: 'آپدیت yt-dlp برای سازگاری با یوتیوب',
          command: TERMUX_RECOVERY_COMMANDS.updateYtDlp,
          note: 'خطاهای جدید یوتیوب را برطرف می‌کند.',
        },
      ],
      diagnosis: diag,
    };
  }

  if (diag?.ruleId === 'tunnel_proxy_blocked' || params.serverTechnicalCode?.startsWith('PROXY_')) {
    return {
      scenario: 'tunnel_proxy_blocked',
      tone: 'warn',
      badgeFa: 'خطای پروکسی تونل (502/503)',
      titleFa: 'تونل کلادفلر قطع شده — روی همین گوشی اصلاً لازم نیست!',
      summaryFa: 'سرور ابری نتوانست از پروکسی به تونل وصل شود. حالت مستقیم NO_TUNNEL=1 بدون تونل و بدون قطعی کار می‌کند.',
      noTunnelTipFa: 'با NO_TUNNEL=1 مرورگر کروم مستقیم با 127.0.0.1:8787 حرف می‌زند.',
      stepsFa: [
        'در Termux دستور اجرای مستقیم بدون تونل را بزن.',
        'برگرد به همین تب کروم و روی «تست مجدد اتصال» بزن.',
        'اگر از کامپیوتر دیگر کار می‌کنی، تونل جدید را از پنجره اتصال ثبت کن.',
      ],
      commands: [baseNoTunnelCmd, healthCheckCmd],
      diagnosis: diag,
    };
  }

  if (diag?.ruleId === 'tunnel_dns_dead' || params.serverTechnicalCode === 'ENOTFOUND') {
    return {
      scenario: 'tunnel_dns_dead',
      tone: 'err',
      badgeFa: 'لینک تونل منقضی شده',
      titleFa: 'آدرس قبلی trycloudflare دیگر فعال نیست',
      summaryFa: 'هر بار کلادفلر ریستارت می‌شود لینک قبلی می‌میرد. روی همان گوشی از حالت No-Tunnel استفاده کن.',
      noTunnelTipFa: 'در حالت No-Tunnel دیگر نیازی به کپی کردن لینک تونل نداری!',
      stepsFa: [
        'روی همین گوشی فقط دستور NO_TUNNEL=1 را بزن.',
        'کروم به‌صورت خودکار به آدرس ثابت 127.0.0.1:8787 وصل می‌شود.',
      ],
      commands: [baseNoTunnelCmd, healthCheckCmd],
      diagnosis: diag,
    };
  }

  if (diag?.ruleId === 'termux_timeout_or_stall') {
    return {
      scenario: 'timeout_or_stall',
      tone: 'warn',
      badgeFa: 'کندی / توقف موقت',
      titleFa: 'دریافت دیتا از Termux متوقف یا کند شد',
      summaryFa: 'معمولاً به خاطر خواب رفتن اندروید روی Termux، تغییر VPN یا سنگین بودن فایل کامل است.',
      noTunnelTipFa: 'حالت بدون تونل و قفل بیداری (termux-wake-lock) بهترین پایداری را می‌دهد.',
      stepsFa: [
        'Termux را یک‌بار باز کن و مطمئن شو کرش نکرده و قفل بیداری فعال است.',
        'VPN را موقتاً ثابت نگه دار و روی «تست مجدد اتصال» بزن.',
        'فایل‌های نیمه‌تمام (.part) را اگر هست پاک کن و فقط کلیپ‌های باقی‌مانده را ادامه بده.',
      ],
      commands: [
        baseNoTunnelCmd,
        {
          id: 'cmd-clean-tmp',
          label: 'پاکسازی دانلودهای ناقص',
          command: TERMUX_RECOVERY_COMMANDS.cleanTempOutputs,
          note: 'فایل‌های خراب .part و .ytdl را حذف می‌کند.',
        },
      ],
      diagnosis: diag,
    };
  }

  if (diag?.ruleId === 'network_reset_or_vpn' || diag?.ruleId === 'tls_cert_error') {
    return {
      scenario: 'vpn_or_chrome_block',
      tone: 'warn',
      badgeFa: 'قطع اتصال شبکه / VPN',
      titleFa: 'اتصال با تغییر VPN یا مسدودیت مرورگر قطع شد',
      summaryFa: 'در کروم اندروید اگر VPN روی حالت خاصی باشد ممکن است به 127.0.0.1 یا تونل اجازه ندهد.',
      noTunnelTipFa: 'حالت No-Tunnel روی همین گوشی از دسترس‌پذیرترین مسیر مرورگر استفاده می‌کند.',
      stepsFa: [
        'در کروم، مطمئن شو صفحه استودیو را در همان گوشی باز کرده‌ای که Termux اجراست.',
        'اگر VPN قابلیت Bypass LAN / Local Network دارد، آن را روشن کن.',
        'دستور زیر را در Termux بزن تا ببینی روی خود گوشی پاسخ می‌دهد یا نه.',
      ],
      commands: [healthCheckCmd, baseNoTunnelCmd],
      diagnosis: diag,
    };
  }

  // Default: bridge is simply not running or stopped in background
  return {
    scenario: 'bridge_stopped',
    tone: 'warn',
    badgeFa: 'پل No-Tunnel آفلاین است',
    titleFa: 'Termux روی این گوشی پاسخ نمی‌دهد (127.0.0.1:8787)',
    summaryFa: 'برنامه Termux بسته شده، در پس‌زمینه توسط اندروید متوقف شده یا هنوز اجرا نشده است.',
    noTunnelTipFa: 'وقتی روی همین گوشی کار می‌کنی اصلاً به تونل کلادفلر نیاز نداری؛ همین یک دستور کافی است.',
    stepsFa: [
      'اپلیکیشن Termux را باز کن و دستور زیر را اجرا کن.',
      'اجازه نده گوشی تنظیمات Battery Optimization را روی Termux سختگیرانه ببندد (حالت Unrestricted).',
      'پس از نمایش پیام Ready، برگرد به استودیو و «تست مجدد اتصال» را بزن.',
    ],
    commands: [
      baseNoTunnelCmd,
      {
        id: 'cmd-free-port-fallback',
        label: 'اگر خطای پورت مشغول (EADDRINUSE) دیدی',
        command: TERMUX_RECOVERY_COMMANDS.freePortAndRestart,
        note: 'نسخه قبلی را می‌بندد و پل تازه را بالا می‌آورد.',
      },
      healthCheckCmd,
    ],
    diagnosis: diag,
  };
}

export interface TermuxPreflightResult {
  ok: boolean;
  bridgeBase: string | null;
  mode: BridgeConnectionMode;
  pairingValid: boolean;
  hasCookies: boolean | null;
  version: number | null;
  warnings: string[];
  errorFa?: string;
  recoveryGuide: TermuxRecoveryGuide;
}

/**
 * Fast pre-flight check (typically <1.5s) executed BEFORE autopilot starts.
 * Catches offline Termux, mismatched pairingCode (stale ~/soheil.sh),
 * outdated bridge version (<v7), and missing cookies.txt upfront instead of
 * failing after a 150s timeout.
 */
export async function runTermuxPreflightCheck(params: {
  pairingCode: string;
  tunnelUrl?: string;
  requireCookies?: boolean;
  localTimeoutMs?: number;
  tunnelTimeoutMs?: number;
}): Promise<TermuxPreflightResult> {
  const warnings: string[] = [];
  const probe = await probeTermuxWithAutoFallback({
    tunnelUrl: params.tunnelUrl,
    localTimeoutMs: params.localTimeoutMs ?? 1100,
    tunnelTimeoutMs: params.tunnelTimeoutMs ?? 2500,
  });

  const hit =
    probe.preferredMode === 'local_direct'
      ? probe.localDirect
      : probe.preferredMode === 'browser_tunnel'
        ? probe.browserTunnel
        : null;

  if (!hit?.reachable) {
    const guide = buildNoTunnelRecoveryGuide({
      localDirect: probe.localDirect,
      browserTunnel: probe.browserTunnel,
      serverOnline: false,
    });
    return {
      ok: false,
      bridgeBase: null,
      mode: 'offline',
      pairingValid: false,
      hasCookies: null,
      version: null,
      warnings,
      errorFa:
        'پل Termux روی گوشی پاسخ نمی‌دهد. ابتدا در Termux دستور NO_TUNNEL=1 bash ~/soheil.sh را اجرا کنید و دوباره بزنید.',
      recoveryGuide: guide,
    };
  }

  const version = typeof hit.version === 'number' ? hit.version : null;
  const hasCookies = typeof hit.hasCookies === 'boolean' ? hit.hasCookies : null;

  // Verify pairingCode immediately via lightweight /files endpoint (zero yt-dlp delay)
  let pairingValid = true;
  if (!params.pairingCode || !params.pairingCode.trim()) {
    pairingValid = false;
  } else {
    try {
      const authRes = await fetch(
        `${hit.baseUrl.replace(/\/+$/, '')}/files?code=${encodeURIComponent(params.pairingCode)}`,
        {
          headers: { 'x-pairing-code': params.pairingCode },
          signal: AbortSignal.timeout(3500),
        }
      );
      if (authRes.status === 401 || authRes.status === 403) {
        pairingValid = false;
      }
    } catch {
      // Transient fetch hiccup right after health ok — don't falsely fail auth
      warnings.push('بررسی سریع کد جفت‌سازی با مکث شبکه مواجه شد.');
    }
  }

  if (!pairingValid) {
    const guide = buildNoTunnelRecoveryGuide({
      localDirect: probe.localDirect,
      browserTunnel: probe.browserTunnel,
      bridgeVersion: version ?? undefined,
      hasCookies: hasCookies ?? undefined,
      lastErrorText: 'کد جفت‌سازی Termux مطابقت ندارد (403). نسخه جدید ~/soheil.sh را نصب کنید.',
    });
    return {
      ok: false,
      bridgeBase: hit.baseUrl,
      mode: probe.preferredMode,
      pairingValid: false,
      hasCookies,
      version,
      warnings,
      errorFa:
        'کد جفت‌سازی اسکریپت Termux قدیمی است و با سرور فعلی نمی‌خواند. یک‌بار از پنجره «اتصال گوشی» اسکریپت جدید را کپی و در Termux اجرا کنید.',
      recoveryGuide: guide,
    };
  }

  if (version !== null && version < 7) {
    warnings.push(
      `نسخه پل Termux شما قدیمی است (v${version}). برای زیرنویس فوق‌سریع و ثبات بیشتر، اسکریپت v7 را اجرا کنید.`
    );
  }

  if (hasCookies === false) {
    const msg =
      'فایل cookies.txt در /sdcard/Download/cookies.txt پیدا نشد؛ ممکن است یوتیوب درخواست را ربات تشخیص دهد.';
    if (params.requireCookies) {
      const guide = buildNoTunnelRecoveryGuide({
        localDirect: probe.localDirect,
        browserTunnel: probe.browserTunnel,
        bridgeVersion: version ?? undefined,
        hasCookies: false,
        lastErrorText: msg,
      });
      return {
        ok: false,
        bridgeBase: hit.baseUrl,
        mode: probe.preferredMode,
        pairingValid: true,
        hasCookies: false,
        version,
        warnings,
        errorFa: msg,
        recoveryGuide: guide,
      };
    }
    warnings.push(msg);
  }

  return {
    ok: true,
    bridgeBase: hit.baseUrl,
    mode: probe.preferredMode,
    pairingValid: true,
    hasCookies,
    version,
    warnings,
    recoveryGuide: buildNoTunnelRecoveryGuide({
      localDirect: probe.localDirect,
      browserTunnel: probe.browserTunnel,
      bridgeVersion: version ?? undefined,
      hasCookies: hasCookies ?? undefined,
    }),
  };
}


