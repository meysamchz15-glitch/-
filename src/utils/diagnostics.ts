import type {
  CapturePreference,
  ChatMessage,
  ClipCandidate,
  EpisodeSummary,
  MediaSourceInfo,
  StudioLogEntry,
  StudioLogLevel,
  StudioLogSource,
  SystemDiagnosticReport,
} from '../shared/types';
import { extractClientYouTubeId } from './clipMath';

export interface SanitizedChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

/**
 * Strips the initial welcome turn, failed error turns, empty messages, and
 * ensures strictly alternating user <-> assistant conversation turns starting with 'user'.
 */
export function sanitizeChatHistoryForGemini(messages: ChatMessage[]): {
  priorTurns: SanitizedChatTurn[];
  latestUserText: string;
} {
  const cleaned = messages
    .filter(
      (m) =>
        m &&
        m.id !== 'welcome' &&
        !m.isError &&
        typeof m.text === 'string' &&
        m.text.trim().length > 0
    )
    .map((m) => ({
      role: (m.role === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
      text: m.text.trim(),
    }));

  // Drop leading assistant messages so conversation history always begins with user
  while (cleaned.length > 0 && cleaned[0].role !== 'user') {
    cleaned.shift();
  }

  // Merge consecutive identical roles
  const merged: SanitizedChatTurn[] = [];
  for (const item of cleaned) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === item.role) {
      prev.text = `${prev.text}\n\n${item.text}`;
    } else {
      merged.push({ ...item });
    }
  }

  if (merged.length === 0) {
    return {
      priorTurns: [],
      latestUserText: 'سلام! وضعیت فعلی استودیو و لاگ‌ها را بررسی کن.',
    };
  }

  // Pop the latest user turn (if last item is somehow assistant, wrap safely)
  const last = merged[merged.length - 1];
  if (last.role === 'user') {
    return {
      priorTurns: merged.slice(0, -1),
      latestUserText: last.text,
    };
  }

  return {
    priorTurns: merged,
    latestUserText: 'ادامه راهنمایی و بررسی وضعیت فعلی را بده.',
  };
}

/**
 * Keeps selectedEpisode aligned with a pasted YouTube URL so a stale default episode
 * from the channel feed never hijacks an explicitly pasted link.
 */
export function resolveActiveEpisodeForUrl(
  youtubeUrlInput: string,
  episodes: EpisodeSummary[],
  currentSelected: EpisodeSummary | null
): EpisodeSummary | null {
  const trimmed = youtubeUrlInput.trim();
  if (!trimmed) {
    return null;
  }
  const inputId = extractClientYouTubeId(trimmed);
  if (!inputId) {
    return currentSelected && currentSelected.url.trim() === trimmed
      ? currentSelected
      : null;
  }

  const matched = episodes.find(
    (ep) => ep.videoId === inputId || extractClientYouTubeId(ep.url) === inputId
  );
  if (matched) {
    return matched;
  }

  if (
    currentSelected &&
    (currentSelected.videoId === inputId ||
      extractClientYouTubeId(currentSelected.url) === inputId)
  ) {
    return currentSelected;
  }

  return null;
}

/**
 * Prevents Autopilot in 'youtube' mode from accidentally slicing an old uploaded/sample MP4
 * that belongs to a completely different video.
 */
export function shouldReuseMediaSourceForYoutube(
  activeYoutubeId: string | null | undefined,
  mediaSource: MediaSourceInfo | null | undefined
): boolean {
  if (!mediaSource) return false;
  if (mediaSource.isSample) return false;
  if (!activeYoutubeId) return true;
  const hay = `${mediaSource.originalName || ''} ${mediaSource.filename || ''}`.toLowerCase();
  return hay.includes(activeYoutubeId.toLowerCase());
}

/**
 * Ensures startup hydration keeps sample studio assets isolated from real YouTube episodes,
 * preventing sample-studio-ep clips or src-sample-studio MP4 from hijacking active episodes.
 */
export function resolveHydratedStudioState(params: {
  sources?: MediaSourceInfo[];
  candidatesByEpisode?: Record<string, ClipCandidate[]>;
  activeEpisodeId?: string | null;
  preferSample?: boolean;
}): {
  mediaSource: MediaSourceInfo | null;
  candidates: ClipCandidate[];
} {
  const sources = Array.isArray(params.sources) ? params.sources : [];
  const byEp = params.candidatesByEpisode || {};
  const activeId = params.activeEpisodeId?.trim() || null;

  let candidates: ClipCandidate[] = [];
  if (activeId && Array.isArray(byEp[activeId]) && byEp[activeId].length > 0) {
    candidates = byEp[activeId];
  } else if (!activeId) {
    const nonSampleEntries = Object.entries(byEp).filter(
      ([epId, list]) => epId !== 'sample-studio-ep' && Array.isArray(list) && list.length > 0
    );
    if (nonSampleEntries.length > 0) {
      candidates = nonSampleEntries[nonSampleEntries.length - 1][1];
    } else if (params.preferSample && Array.isArray(byEp['sample-studio-ep'])) {
      candidates = byEp['sample-studio-ep'];
    }
  }

  let mediaSource: MediaSourceInfo | null = null;
  const nonSampleSources = sources.filter((s) => s && !s.isSample);
  if (activeId) {
    const matched = [...nonSampleSources]
      .reverse()
      .find((s) => shouldReuseMediaSourceForYoutube(activeId, s));
    mediaSource = matched ?? null;
  } else if (nonSampleSources.length > 0) {
    mediaSource = nonSampleSources[nonSampleSources.length - 1];
  } else if (params.preferSample) {
    mediaSource = sources.find((s) => s && s.isSample) ?? null;
  }

  return { mediaSource, candidates };
}

/**
 * Resolves the active Autopilot acquisition route without silently falling back to browser
 * screen recording when Termux is enabled and either preferred or online.
 */
export function resolveAutopilotAcquisitionMethod(params: {
  capturePreference: CapturePreference;
  termuxEnabled: boolean;
  ytdlnisEnabled: boolean;
  termuxOnline: boolean;
}): 'termux' | 'ytdlnis' | 'screen_rec' | 'ask' {
  const { capturePreference, termuxEnabled, ytdlnisEnabled, termuxOnline } = params;

  if (capturePreference === 'termux') {
    if (termuxEnabled) return 'termux';
    if (ytdlnisEnabled) return 'ytdlnis';
    return 'screen_rec';
  }

  if (capturePreference === 'ytdlnis') {
    if (ytdlnisEnabled) return 'ytdlnis';
    if (termuxEnabled) return 'termux';
    return 'screen_rec';
  }

  if (capturePreference === 'screen_rec') {
    return 'screen_rec';
  }

  // capturePreference === 'ask'
  if (termuxEnabled && (termuxOnline || !ytdlnisEnabled)) {
    return 'termux';
  }
  if (termuxEnabled && ytdlnisEnabled) {
    return 'ask';
  }
  if (ytdlnisEnabled) {
    return 'ytdlnis';
  }
  return 'screen_rec';
}

/**
 * Prevents the synthetic sample studio video (src-sample-studio) from unlocking rendering
 * or standing in for real YouTube candidates.
 */
export function isMediaSourceAllowedForCandidate(params: {
  candidate?: ClipCandidate | null;
  mediaSource?: MediaSourceInfo | null;
  recordedSourcesByClipId?: Record<string, MediaSourceInfo>;
  activeYoutubeId?: string | null;
}): boolean {
  const { candidate, mediaSource, recordedSourcesByClipId, activeYoutubeId } = params;
  if (!candidate) return false;
  const isSampleCandidate =
    candidate.episodeId === 'sample-studio-ep' || candidate.id.startsWith('sample-');

  const recorded = recordedSourcesByClipId?.[candidate.id];
  if (recorded && (!recorded.isSample || isSampleCandidate)) {
    return true;
  }

  if (!mediaSource) return false;
  if (mediaSource.isTermuxRemote) {
    return false;
  }
  if (!isSampleCandidate && mediaSource.isSample) {
    return false;
  }
  if (activeYoutubeId && !isSampleCandidate) {
    return shouldReuseMediaSourceForYoutube(activeYoutubeId, mediaSource);
  }
  return true;
}

/**
 * Strips markdown code fences and parses JSON cleanly with a descriptive error.
 */
export function extractJsonObjectSafe<T>(rawText: string, contextLabel: string): T {
  const trimmed = (rawText || '').trim();
  if (!trimmed) {
    throw new Error(`پاسخ مدل هوش مصنوعی برای «${contextLabel}» خالی بود.`);
  }

  // Strip ```json ... ``` or ``` ... ```
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(unfenced) as T;
  } catch {
    // Attempt extracting outermost JSON object or array
    const firstObj = unfenced.indexOf('{');
    const lastObj = unfenced.lastIndexOf('}');
    const firstArr = unfenced.indexOf('[');
    const lastArr = unfenced.lastIndexOf(']');

    let candidateSlice = '';
    if (
      firstObj !== -1 &&
      lastObj > firstObj &&
      (firstArr === -1 || firstObj < firstArr)
    ) {
      candidateSlice = unfenced.slice(firstObj, lastObj + 1);
    } else if (firstArr !== -1 && lastArr > firstArr) {
      candidateSlice = unfenced.slice(firstArr, lastArr + 1);
    }

    if (candidateSlice) {
      try {
        return JSON.parse(candidateSlice) as T;
      } catch {
        // Fall through to descriptive error
      }
    }

    throw new Error(
      `ساختار JSON خروجی برای «${contextLabel}» معتبر نبود. پیش‌نمایش پاسخ: ${unfenced.slice(0, 120)}`
    );
  }
}

export function mergeAndSortStudioLogs(
  serverLogs: StudioLogEntry[],
  clientLogs: StudioLogEntry[],
  maxEntries = 350
): StudioLogEntry[] {
  const map = new Map<string, StudioLogEntry>();
  for (const item of serverLogs) {
    if (item && item.id) map.set(item.id, item);
  }
  for (const item of clientLogs) {
    if (!item || !item.id) continue;
    const prev = map.get(item.id);
    if (!prev || Date.parse(item.timestamp) >= Date.parse(prev.timestamp)) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values())
    .sort((a, b) => {
      const ta = Date.parse(a.timestamp) || 0;
      const tb = Date.parse(b.timestamp) || 0;
      if (tb !== ta) return tb - ta;
      return (b.seq || 0) - (a.seq || 0);
    })
    .slice(0, maxEntries);
}

export function filterStudioLogs(
  logs: StudioLogEntry[],
  options: {
    level?: 'all' | StudioLogLevel;
    source?: 'all' | StudioLogSource;
    query?: string;
  }
): StudioLogEntry[] {
  const q = (options.query || '').trim().toLowerCase();
  return logs.filter((entry) => {
    if (options.level && options.level !== 'all' && entry.level !== options.level) {
      return false;
    }
    if (options.source && options.source !== 'all' && entry.source !== options.source) {
      return false;
    }
    if (q) {
      const hay = [
        entry.title,
        entry.detail,
        entry.cause,
        entry.suggestion,
        entry.stage,
        entry.endpoint,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function buildAiStudioEscalationReport(params: {
  logs: StudioLogEntry[];
  diagnostics?: SystemDiagnosticReport | null;
  contextSummary?: string;
  userQuestion?: string;
}): string {
  const targetLogs =
    params.logs.length > 0 ? params.logs.slice(0, 12) : [];
  const lines: string[] = [
    'گزارش اشکال استودیو سهیل اقتصادی (برای رفع در AI Studio):',
    `زمان گزارش: ${new Date().toISOString()}`,
  ];

  if (params.userQuestion?.trim()) {
    lines.push(`درخواست کاربر: ${params.userQuestion.trim()}`);
  }
  if (params.contextSummary?.trim()) {
    lines.push('', 'وضعیت استودیو:', params.contextSummary.trim());
  }

  if (params.diagnostics) {
    lines.push(
      '',
      `اسکن سلامت سیستم (${params.diagnostics.overallStatus}):`,
      ...params.diagnostics.checks.map(
        (c) => `- [${c.status.toUpperCase()}] ${c.label}: ${c.detail}${c.suggestion ? ` | پیشنهاد: ${c.suggestion}` : ''}`
      )
    );
  }

  if (targetLogs.length > 0) {
    lines.push('', 'لاگ‌های ثبت‌شده:');
    for (const l of targetLogs) {
      lines.push(
        `- [${l.level.toUpperCase()} | ${l.source}${l.httpStatus ? ` HTTP ${l.httpStatus}` : ''}] ${l.title} (${l.stage})${l.durationMs ? ` - ${l.durationMs}ms` : ''}\n  جزئیات: ${l.detail}${l.cause ? `\n  علت احتمالی: ${l.cause}` : ''}${l.endpoint ? `\n  مسیر: ${l.endpoint}` : ''}`
      );
    }
  }

  lines.push('', 'لطفاً ریشه خطاهای بالا را در کد/تنظیمات سرویس برطرف کن.');
  return lines.join('\n');
}

export function isRecoverableGeminiError(rawMessage: string): boolean {
  const msg = (rawMessage || '').toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('503') ||
    msg.includes('502') ||
    msg.includes('504') ||
    msg.includes('500') ||
    msg.includes('404') ||
    msg.includes('not_found') ||
    msg.includes('not found') ||
    msg.includes('no longer available') ||
    msg.includes('deprecated') ||
    msg.includes('unsupported') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('سقف زمان') ||
    msg.includes('timed out') ||
    msg.includes('fetch failed')
  );
}

export function formatGeminiErrorFa(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();

  if (lower.includes('gemini_api_key') && lower.includes('تعریف نشده')) {
    return raw;
  }
  if (
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied') ||
    lower.includes('api key not valid') ||
    (lower.includes('403') && lower.includes('permission'))
  ) {
    return `کلید GEMINI_API_KEY نامعتبر است یا دسترسی ندارد. از بخش Settings > Secrets کلید معتبر ثبت کنید. (${raw.slice(0, 140)})`;
  }
  if (
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota')
  ) {
    return `سقف مصرف لحظه‌ای یا روزانه جیمینای پر شده است (429). ۳۰ تا ۶۰ ثانیه صبر کنید یا وضعیت سهمیه کلید را در Settings > Secrets بررسی کنید.`;
  }
  if (
    lower.includes('404') ||
    lower.includes('not_found') ||
    lower.includes('no longer available')
  ) {
    return `مدل انتخاب‌شده در دسترس نبود (404). لطفاً اسکن سلامت را دوباره بزنید یا کلید API را در Settings > Secrets بررسی کنید. (${raw.slice(0, 160)})`;
  }
  if (lower.includes('503') || lower.includes('overloaded') || lower.includes('high demand')) {
    return 'سرور جیمینای موقتاً شلوغ است (503). چند لحظه بعد دوباره امتحان کنید.';
  }
  if (lower.includes('سقف زمان') || lower.includes('timed out') || lower.includes('timeout')) {
    return 'پاسخ‌گویی جیمینای بیش از حد انتظار طول کشید. لطفاً یک‌بار دیگر پیام را ارسال کنید.';
  }
  return raw || 'خطای غیرمنتظره در ارتباط با سرویس جیمینای رخ داد.';
}

