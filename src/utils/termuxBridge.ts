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

export function probeLocalTermuxDirect(timeoutMs = 1500): Promise<DirectBridgeProbeResult> {
  return probeTermuxEndpointDirect(LOCAL_TERMUX_BRIDGE_URL, timeoutMs);
}

/**
 * Fetches an MP4 clip blob directly from the Termux bridge running on the same
 * phone (`127.0.0.1:8787`) or direct via the Cloudflare tunnel URL in Chrome.
 */
export async function fetchClipBlobFromTermuxDirect(params: {
  baseUrl: string;
  pairingCode: string;
  youtubeUrl: string;
  startSec: number;
  endSec: number;
  timeoutMs?: number;
}): Promise<Blob> {
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const endpoint = `${cleanBase}/clip?url=${encodeURIComponent(params.youtubeUrl)}&start=${Math.max(0, Math.floor(params.startSec))}&end=${Math.max(Math.floor(params.startSec) + 5, Math.ceil(params.endSec))}`;
  const res = await fetch(endpoint, {
    method: 'GET',
    headers: {
      'x-pairing-code': params.pairingCode,
    },
    signal: AbortSignal.timeout(params.timeoutMs ?? 120000),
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
  const blob = await res.blob();
  if (blob.size < 1024) {
    throw new Error('فایل ویدیویی دریافتی از Termux خالی یا ناقص است.');
  }
  return blob;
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
