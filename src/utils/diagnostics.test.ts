import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  ChatMessage,
  EpisodeSummary,
  MediaSourceInfo,
  StudioLogEntry,
} from '../shared/types';
import {
  buildAiStudioEscalationReport,
  extractJsonObjectSafe,
  filterStudioLogs,
  formatGeminiErrorFa,
  isMediaSourceAllowedForCandidate,
  isRecoverableGeminiError,
  mergeAndSortStudioLogs,
  resolveActiveEpisodeForUrl,
  resolveAutopilotAcquisitionMethod,
  resolveHydratedStudioState,
  sanitizeChatHistoryForGemini,
  shouldReuseMediaSourceForYoutube,
} from './diagnostics';
import type { ClipCandidate } from '../shared/types';

test('sanitizeChatHistoryForGemini strips welcome, error messages, and guarantees user-first alternating turns', () => {
  const msgs: ChatMessage[] = [
    {
      id: 'welcome',
      role: 'assistant',
      text: 'سلام خوش آمدید',
      timestamp: '2026-01-01T00:00:00Z',
    },
    {
      id: 'err-0',
      role: 'assistant',
      isError: true,
      text: 'خطا رخ داد',
      timestamp: '2026-01-01T00:00:05Z',
    },
    {
      id: 'u1',
      role: 'user',
      text: 'سوال اول',
      timestamp: '2026-01-01T00:00:10Z',
    },
    {
      id: 'a1',
      role: 'assistant',
      text: 'پاسخ اول',
      timestamp: '2026-01-01T00:00:15Z',
    },
    {
      id: 'err-1',
      role: 'assistant',
      isError: true,
      text: 'خطای دوم',
      timestamp: '2026-01-01T00:00:20Z',
    },
    {
      id: 'u2',
      role: 'user',
      text: 'سوال دوم بعد از خطا',
      timestamp: '2026-01-01T00:00:25Z',
    },
  ];

  const { priorTurns, latestUserText } = sanitizeChatHistoryForGemini(msgs);
  assert.equal(priorTurns.length, 2);
  assert.equal(priorTurns[0].role, 'user');
  assert.equal(priorTurns[0].text, 'سوال اول');
  assert.equal(priorTurns[1].role, 'assistant');
  assert.equal(priorTurns[1].text, 'پاسخ اول');
  assert.equal(latestUserText, 'سوال دوم بعد از خطا');
});

test('resolveActiveEpisodeForUrl clears stale episode[0] when user pastes an unrelated YouTube URL', () => {
  const episodes: EpisodeSummary[] = [
    {
      videoId: 'ep0Id123456',
      title: 'اپیزود اول لیست',
      publishedAt: '2026-01-01',
      thumbnailUrl: '',
      url: 'https://www.youtube.com/watch?v=ep0Id123456',
      channelTitle: 'Soheil',
    },
    {
      videoId: 'ep1Id789012',
      title: 'اپیزود دوم لیست',
      publishedAt: '2026-01-02',
      thumbnailUrl: '',
      url: 'https://www.youtube.com/watch?v=ep1Id789012',
      channelTitle: 'Soheil',
    },
  ];

  // Pasting custom video not in feed -> must return null so stale ep0Id123456 does NOT override it
  const customResolved = resolveActiveEpisodeForUrl(
    'https://youtu.be/dQw4w9WgXcQ?si=test',
    episodes,
    episodes[0]
  );
  assert.equal(customResolved, null);

  // Pasting second episode URL -> matches ep1
  const matched = resolveActiveEpisodeForUrl(
    'https://www.youtube.com/watch?v=ep1Id789012',
    episodes,
    episodes[0]
  );
  assert.equal(matched?.videoId, 'ep1Id789012');
});

test('shouldReuseMediaSourceForYoutube prevents sample or unrelated MP4 from hijacking a new YouTube URL', () => {
  const sampleSrc: MediaSourceInfo = {
    sourceId: 'src-sample-studio',
    filename: 'src-sample-studio.mp4',
    originalName: 'Soheil_Eghtesadi_Studio_Sample_16x9.mp4',
    durationSec: 45,
    width: 1920,
    height: 1080,
    hasAudio: true,
    fps: 30,
    silences: [],
    streamUrl: '/api/media/stream/src-sample-studio',
    isSample: true,
  };
  assert.equal(shouldReuseMediaSourceForYoutube('dQw4w9WgXcQ', sampleSrc), false);

  const otherVideoSrc: MediaSourceInfo = {
    ...sampleSrc,
    isSample: false,
    sourceId: 'src-tmx-1',
    originalName: 'termux_OLDVIDEOID1_10-40s.mp4',
  };
  assert.equal(shouldReuseMediaSourceForYoutube('NEWVIDEOID2', otherVideoSrc), false);
  assert.equal(shouldReuseMediaSourceForYoutube('OLDVIDEOID1', otherVideoSrc), true);
});

test('resolveHydratedStudioState never loads sample studio video/candidates for real YouTube episode 4ueIWOt1v2I', () => {
  const sampleSrc: MediaSourceInfo = {
    sourceId: 'src-sample-studio',
    filename: 'src-sample-studio.mp4',
    originalName: 'Soheil_Eghtesadi_Studio_Sample_16x9.mp4',
    durationSec: 45,
    width: 1920,
    height: 1080,
    hasAudio: true,
    fps: 30,
    silences: [],
    streamUrl: '/api/media/stream/src-sample-studio',
    isSample: true,
  };
  const sampleCand = {
    id: 'sample-cand-1',
    episodeId: 'sample-studio-ep',
    episodeTitle: 'تست استودیو',
    hookHeadline: 'تو الان در حالت تِست هستی!',
    category: 'تلنگر و چالش ذهن',
    startSec: 1,
    endSec: 36,
    flashForwardStartSec: 20,
    flashForwardEndSec: 22,
    flashForwardQuote: '...',
    scores: {
      viralPotential: 90,
      brandSafety: 100,
      verdict: 'PASS',
      hooksScore: 90,
      adviceScore: 90,
      storyScore: 80,
      cleanControversyScore: 80,
    },
    transcriptPreview: 'تست',
    reasonSummary: 'تست',
    callouts: [],
    status: 'candidate',
  } satisfies ClipCandidate;

  const hydratedForReal = resolveHydratedStudioState({
    sources: [sampleSrc],
    candidatesByEpisode: { 'sample-studio-ep': [sampleCand] },
    activeEpisodeId: '4ueIWOt1v2I',
  });
  assert.equal(hydratedForReal.mediaSource, null);
  assert.deepEqual(hydratedForReal.candidates, []);

  assert.equal(
    isMediaSourceAllowedForCandidate({
      candidate: { ...sampleCand, id: 'real-cand-1', episodeId: '4ueIWOt1v2I' },
      mediaSource: sampleSrc,
      activeYoutubeId: '4ueIWOt1v2I',
    }),
    false
  );
  assert.equal(
    isMediaSourceAllowedForCandidate({
      candidate: sampleCand,
      mediaSource: sampleSrc,
      activeYoutubeId: null,
    }),
    true
  );

  const remoteTermuxSrc: MediaSourceInfo = {
    ...sampleSrc,
    sourceId: 'tmx-src-123',
    isSample: false,
    isTermuxRemote: true,
    termuxFilePath: '/data/data/com.termux/files/home/outputs/ep.mp4',
  };
  const realCand: ClipCandidate = { ...sampleCand, id: 'real-cand-1', episodeId: 'tmx-ep-1' };
  assert.equal(
    isMediaSourceAllowedForCandidate({
      candidate: realCand,
      mediaSource: remoteTermuxSrc,
    }),
    false
  );
  assert.equal(
    isMediaSourceAllowedForCandidate({
      candidate: realCand,
      mediaSource: remoteTermuxSrc,
      recordedSourcesByClipId: {
        'real-cand-1': { ...sampleSrc, sourceId: 'src-slice-1', isSample: false, isRecordedClip: true },
      },
    }),
    true
  );
});

test('resolveAutopilotAcquisitionMethod routes ask->termux when online or YTDLnis disabled', () => {
  assert.equal(
    resolveAutopilotAcquisitionMethod({
      capturePreference: 'termux',
      termuxEnabled: true,
      ytdlnisEnabled: false,
      termuxOnline: true,
    }),
    'termux'
  );
  assert.equal(
    resolveAutopilotAcquisitionMethod({
      capturePreference: 'ask',
      termuxEnabled: true,
      ytdlnisEnabled: false,
      termuxOnline: false,
    }),
    'termux'
  );
  assert.equal(
    resolveAutopilotAcquisitionMethod({
      capturePreference: 'ask',
      termuxEnabled: true,
      ytdlnisEnabled: true,
      termuxOnline: true,
    }),
    'termux'
  );
  assert.equal(
    resolveAutopilotAcquisitionMethod({
      capturePreference: 'ask',
      termuxEnabled: true,
      ytdlnisEnabled: true,
      termuxOnline: false,
    }),
    'ask'
  );
});

test('extractJsonObjectSafe strips markdown fences and throws readable Persian error on garbage', () => {
  const parsed = extractJsonObjectSafe<{ ok: boolean; count: number }>(
    '```json\n{"ok": true, "count": 4}\n```',
    'تست'
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.count, 4);

  assert.throws(
    () => extractJsonObjectSafe('این اصلاً جیسون نیست', 'تست خطا'),
    /ساختار JSON خروجی برای «تست خطا» معتبر نبود/
  );
});

test('mergeAndSortStudioLogs, filterStudioLogs, and buildAiStudioEscalationReport work together cleanly', () => {
  const srvLogs: StudioLogEntry[] = [
    {
      id: 'log-1',
      seq: 1,
      timestamp: '2026-12-18T10:00:00.000Z',
      source: 'termux',
      level: 'error',
      stage: 'پل Termux',
      title: 'قطع تانل Termux',
      detail: 'HTTP 502 Bad Gateway',
      cause: 'ترموکس روی گوشی بسته شده',
      endpoint: '/api/bridge/fetch-section',
      httpStatus: 422,
    },
  ];
  const cliLogs: StudioLogEntry[] = [
    {
      id: 'log-2',
      seq: 2,
      timestamp: '2026-12-18T10:01:00.000Z',
      source: 'client',
      level: 'success',
      stage: 'شکار',
      title: 'آپدیت فید کانال',
      detail: '15 اپیزود دریافت شد',
    },
  ];

  const merged = mergeAndSortStudioLogs(srvLogs, cliLogs);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'log-2');

  const onlyErrors = filterStudioLogs(merged, { level: 'error', query: 'termux' });
  assert.equal(onlyErrors.length, 1);
  assert.equal(onlyErrors[0].id, 'log-1');

  const report = buildAiStudioEscalationReport({
    logs: onlyErrors,
    userQuestion: 'چرا ترموکس قطع شد؟',
  });
  assert.ok(report.includes('قطع تانل Termux'));
  assert.ok(report.includes('HTTP 502 Bad Gateway'));
  assert.ok(report.includes('AI Studio'));
});

test('isRecoverableGeminiError treats 404 retired model and rate limits as fallback-recoverable', () => {
  assert.equal(
    isRecoverableGeminiError(
      '404 This model models/gemini-2.5-flash-lite is no longer available to new users.'
    ),
    true
  );
  assert.equal(isRecoverableGeminiError('429 RESOURCE_EXHAUSTED quota exceeded'), true);
  assert.equal(isRecoverableGeminiError('503 service overloaded'), true);
  assert.equal(isRecoverableGeminiError('API_KEY_INVALID bad key'), false);
});

test('formatGeminiErrorFa converts raw Gemini errors into clear Persian guidance', () => {
  const err429 = formatGeminiErrorFa(new Error('429 RESOURCE_EXHAUSTED'));
  assert.ok(err429.includes('429'));
  assert.ok(err429.includes('Settings > Secrets'));

  const err404 = formatGeminiErrorFa(new Error('404 NOT_FOUND model missing'));
  assert.ok(err404.includes('404'));

  const errKey = formatGeminiErrorFa(new Error('PERMISSION_DENIED 403'));
  assert.ok(errKey.includes('Settings > Secrets'));
});

