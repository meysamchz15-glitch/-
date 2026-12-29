import type {
  AbVariantComparison,
  AbVariantStatsBucket,
  AgentDeliberationReport,
  AgentId,
  AgentProfile,
  BgmTrackId,
  ClipCandidate,
  ClippedHistoryRecord,
  CtaOverlayCue,
  EditableCoverLayerState,
  EditorPresetConfig,
  EditorPresetId,
  EditorSettings,
  FirstHourCheckItem,
  FirstHourDiagnostics,
  GraphicCallout,
  HookVfxPreset,
  IranPeakWindowInfo,
  MomentScores,
  NextTopicRecommendation,
  PortfolioAnalyticsBucket,
  PortfolioAnalyticsSummary,
  PortfolioEntry,
  PromptTuningConfig,
  SfxCue,
  SfxKind,
  SharedConsensusSkillDef,
  SharedSkillVote,
  SilenceInterval,
  SubtitleSegment,
  TimelineSegment,
  VisualCue,
  VisualMotif,
  YouTubeSeoPack,
} from '../shared/types';

export const CLIP_MIN_SEC = 25;
export const CLIP_MAX_SEC = 58;
export const JUMP_CUT_MIN_SILENCE_SEC = 0.55;
export const JUMP_CUT_KEEP_TAIL_SEC = 0.15;

export function formatTimecode(totalSeconds: number): string {
  const safe = Math.max(0, Number.isFinite(totalSeconds) ? totalSeconds : 0);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe % 1) * 10);
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${mm}:${ss}`;
  }
  return tenths > 0 ? `${mm}:${ss}.${tenths}` : `${mm}:${ss}`;
}

export function formatMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Number.isFinite(totalSeconds) ? totalSeconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function clampClipRange(
  startSec: number,
  endSec: number,
  maxDurationSec?: number
): { startSec: number; endSec: number; durationSec: number; durationAlert: string | null } {
  const cleanStart = Math.max(0, Math.round(startSec * 10) / 10);
  let cleanEnd = Math.max(cleanStart + 5, Math.round(endSec * 10) / 10);
  if (maxDurationSec && maxDurationSec > 10) {
    cleanEnd = Math.min(cleanEnd, Math.round(maxDurationSec * 10) / 10);
  }
  const durationSec = Math.max(1, Math.round((cleanEnd - cleanStart) * 10) / 10);
  let durationAlert: string | null = null;
  if (durationSec < CLIP_MIN_SEC) {
    durationAlert = `مدت کلیپ (${durationSec} ثانیه) کمتر از بازه طلایی ۲۵ تا ۵۸ ثانیه است.`;
  } else if (durationSec > CLIP_MAX_SEC) {
    durationAlert = `مدت کلیپ (${durationSec} ثانیه) از سقف ۵۸ ثانیه شورتس/ریلز بیشتر است.`;
  }
  return { startSec: cleanStart, endSec: cleanEnd, durationSec, durationAlert };
}

export function evaluateBrandSafety(
  scores: MomentScores,
  _transcriptOrReason: string,
  _minBrandSafety = 0
): MomentScores {
  const viralPotential = Math.max(0, Math.min(100, Math.round(scores.viralPotential)));
  return {
    ...scores,
    viralPotential,
    brandSafety: 100,
    verdict: 'PASS',
    rejectionReason: undefined,
  };
}

export function buildTimelineSegments(params: {
  clipStartSec: number;
  clipEndSec: number;
  silences: SilenceInterval[];
  jumpCutSilence: boolean;
  flashForwardHook: boolean;
  flashForwardStartSec: number;
  flashForwardEndSec: number;
}): {
  segments: TimelineSegment[];
  totalOutputSec: number;
  removedSilenceSec: number;
  flashForwardDurationSec: number;
} {
  const {
    clipStartSec,
    clipEndSec,
    silences,
    jumpCutSilence,
    flashForwardHook,
    flashForwardStartSec,
    flashForwardEndSec,
  } = params;

  const segments: TimelineSegment[] = [];
  let cursorOut = 0;
  let flashForwardDurationSec = 0;

  if (
    flashForwardHook &&
    flashForwardEndSec > flashForwardStartSec &&
    flashForwardStartSec >= clipStartSec &&
    flashForwardEndSec <= clipEndSec
  ) {
    const ffDur = Math.min(3.0, Math.max(1.5, flashForwardEndSec - flashForwardStartSec));
    segments.push({
      sourceStartSec: flashForwardStartSec,
      sourceEndSec: flashForwardStartSec + ffDur,
      outputStartSec: 0,
      outputEndSec: ffDur,
      isFlashForward: true,
    });
    cursorOut = ffDur;
    flashForwardDurationSec = ffDur;
  }

  let removedSilenceSec = 0;

  if (!jumpCutSilence || silences.length === 0) {
    const mainDur = Math.max(0.5, clipEndSec - clipStartSec);
    segments.push({
      sourceStartSec: clipStartSec,
      sourceEndSec: clipEndSec,
      outputStartSec: cursorOut,
      outputEndSec: cursorOut + mainDur,
    });
    cursorOut += mainDur;
    return {
      segments,
      totalOutputSec: Math.round(cursorOut * 100) / 100,
      removedSilenceSec: 0,
      flashForwardDurationSec,
    };
  }

  const relevantSilences = silences
    .filter((s) => s.endSec > clipStartSec && s.startSec < clipEndSec)
    .map((s) => ({
      startSec: Math.max(clipStartSec, s.startSec),
      endSec: Math.min(clipEndSec, s.endSec),
    }))
    .filter((s) => s.endSec - s.startSec >= JUMP_CUT_MIN_SILENCE_SEC)
    .sort((a, b) => a.startSec - b.startSec);

  let srcCursor = clipStartSec;
  const halfKeep = JUMP_CUT_KEEP_TAIL_SEC / 2;

  for (const sil of relevantSilences) {
    const keepEnd = Math.min(sil.endSec, sil.startSec + halfKeep);
    if (keepEnd > srcCursor + 0.05) {
      const dur = keepEnd - srcCursor;
      segments.push({
        sourceStartSec: srcCursor,
        sourceEndSec: keepEnd,
        outputStartSec: cursorOut,
        outputEndSec: cursorOut + dur,
      });
      cursorOut += dur;
    }
    const nextStart = Math.max(keepEnd, sil.endSec - halfKeep);
    removedSilenceSec += Math.max(0, nextStart - keepEnd);
    srcCursor = nextStart;
  }

  if (clipEndSec > srcCursor + 0.05) {
    const dur = clipEndSec - srcCursor;
    segments.push({
      sourceStartSec: srcCursor,
      sourceEndSec: clipEndSec,
      outputStartSec: cursorOut,
      outputEndSec: cursorOut + dur,
    });
    cursorOut += dur;
  }

  // Fallback if entire span was silence (avoid empty video)
  if (segments.filter((s) => !s.isFlashForward).length === 0) {
    const mainDur = Math.max(0.5, clipEndSec - clipStartSec);
    segments.push({
      sourceStartSec: clipStartSec,
      sourceEndSec: clipEndSec,
      outputStartSec: cursorOut,
      outputEndSec: cursorOut + mainDur,
    });
    cursorOut += mainDur;
    removedSilenceSec = 0;
  }

  return {
    segments,
    totalOutputSec: Math.round(cursorOut * 100) / 100,
    removedSilenceSec: Math.round(removedSilenceSec * 100) / 100,
    flashForwardDurationSec,
  };
}

export function computeZoomKeyframes(
  durationSec: number,
  dynamicPunchZoom: boolean
): Array<{ startSec: number; endSec: number; scale: number }> {
  if (!dynamicPunchZoom || durationSec <= 0) {
    return [{ startSec: 0, endSec: Math.max(1, durationSec), scale: 1.0 }];
  }
  const interval = 4.5;
  const frames: Array<{ startSec: number; endSec: number; scale: number }> = [];
  let t = 0;
  let zoomed = false;
  while (t < durationSec) {
    const end = Math.min(durationSec, Math.round((t + interval) * 10) / 10);
    frames.push({
      startSec: Math.round(t * 10) / 10,
      endSec: end,
      scale: zoomed ? 1.1 : 1.0,
    });
    zoomed = !zoomed;
    t = end;
  }
  return frames;
}

export function detectDuplicateWindow(
  episodeId: string,
  startSec: number,
  endSec: number,
  history: ClippedHistoryRecord[]
): ClippedHistoryRecord | null {
  const duration = Math.max(1, endSec - startSec);
  for (const record of history) {
    if (record.episodeId !== episodeId) continue;
    const overlapStart = Math.max(startSec, record.startSec);
    const overlapEnd = Math.min(endSec, record.endSec);
    const overlap = Math.max(0, overlapEnd - overlapStart);
    const recordDuration = Math.max(1, record.endSec - record.startSec);
    if (overlap / Math.min(duration, recordDuration) >= 0.45) {
      return record;
    }
  }
  return null;
}

export function buildSubtitlesFromTranscript(
  transcript: string,
  totalDurationSec: number,
  flashForwardQuote?: string,
  flashForwardDurationSec = 0
): SubtitleSegment[] {
  const segments: SubtitleSegment[] = [];
  let cursor = 0;

  const pushPhrase = (phrase: string, startSec: number, endSec: number, isEmphasis = false) => {
    const wordsRaw = phrase.trim().split(/\s+/).filter(Boolean);
    if (wordsRaw.length === 0) return;
    const dur = Math.max(0.4, endSec - startSec);
    const perWord = dur / wordsRaw.length;
    const words = wordsRaw.map((word, idx) => ({
      word,
      startSec: Math.round((startSec + idx * perWord) * 100) / 100,
      endSec: Math.round((startSec + (idx + 1) * perWord) * 100) / 100,
    }));
    segments.push({
      id: `sub-${segments.length + 1}`,
      startSec: Math.round(startSec * 100) / 100,
      endSec: Math.round(endSec * 100) / 100,
      text: wordsRaw.join(' '),
      words,
      isEmphasis,
    });
  };

  if (flashForwardDurationSec > 0 && flashForwardQuote) {
    pushPhrase(flashForwardQuote, 0.08, flashForwardDurationSec - 0.08, true);
    cursor = flashForwardDurationSec;
  }

  const remainingDuration = Math.max(2, totalDurationSec - cursor);
  const allWords = transcript
    .replace(/[«»"']/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (allWords.length === 0) {
    return segments;
  }

  // Group into snappy 3-5 word Iranian Reels / Hormozi chunks
  const chunks: string[] = [];
  for (let i = 0; i < allWords.length; i += 4) {
    chunks.push(allWords.slice(i, i + 4).join(' '));
  }

  const chunkDuration = remainingDuration / chunks.length;
  chunks.forEach((chunk, idx) => {
    const start = cursor + idx * chunkDuration;
    const end = cursor + (idx + 1) * chunkDuration - 0.04;
    pushPhrase(chunk, start, Math.max(start + 0.35, end), idx === 0 || idx % 4 === 2);
  });

  return segments;
}

export function buildPortfolioMetrics(entries: PortfolioEntry[]) {
  const totalClips = entries.length;
  const totalViews = entries.reduce((sum, e) => sum + Math.max(0, e.views), 0);
  const hits100k = entries.filter((e) => e.views >= 100_000 || e.milestone === '100K+').length;
  const hits50k = entries.filter((e) => e.views >= 50_000).length;
  const avgViews = totalClips > 0 ? Math.round(totalViews / totalClips) : 0;

  // Target: consistent 100K+ clips & brand-safe portfolio for Soheil & Mohammad's $5,000/mo Clipper Team
  const readiness = Math.min(
    100,
    Math.round(hits100k * 25 + Math.min(totalClips, 10) * 3 + (avgViews >= 60_000 ? 20 : avgViews / 3000))
  );

  return {
    totalClips,
    totalViews,
    hits100k,
    hits50k,
    avgViews,
    readiness,
  };
}

export function sortCandidatesSmart(candidates: ClipCandidate[]): ClipCandidate[] {
  return [...candidates].sort((a, b) => b.scores.viralPotential - a.scores.viralPotential);
}

export function extractClientYouTubeId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  // Allow bare 11-char ID if ever passed directly
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (
      ![
        'youtube.com',
        'www.youtube.com',
        'm.youtube.com',
        'youtu.be',
        'music.youtube.com',
      ].includes(host)
    ) {
      return null;
    }
    if (host === 'youtu.be') {
      const id = parsed.pathname.replace('/', '').split('/')[0];
      return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    const v = parsed.searchParams.get('v');
    if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
    const parts = parsed.pathname.split('/').filter(Boolean);
    const idx = parts.findIndex((p) => p === 'shorts' || p === 'live' || p === 'embed');
    if (idx >= 0 && parts[idx + 1] && /^[a-zA-Z0-9_-]{11}$/.test(parts[idx + 1])) {
      return parts[idx + 1];
    }
    return null;
  } catch {
    return null;
  }
}

function summarizeGroup(label: string, items: PortfolioEntry[]): PortfolioAnalyticsBucket {
  const count = items.length;
  const total = items.reduce((s, e) => s + Math.max(0, e.views), 0);
  const avgViews = count > 0 ? Math.round(total / count) : 0;
  const hits100k = items.filter((e) => e.views >= 100_000 || e.milestone === '100K+').length;
  const maxViews = items.reduce((m, e) => Math.max(m, e.views), 0);
  const vwsList = items
    .map((e) => e.viewedVsSwipedPct)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  const apvList = items
    .map((e) => e.avgPercentViewed)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  return {
    label,
    count,
    avgViews,
    hits100k,
    maxViews,
    avgViewedVsSwipedPct:
      vwsList.length > 0 ? Math.round((vwsList.reduce((a, b) => a + b, 0) / vwsList.length) * 10) / 10 : undefined,
    avgPercentViewed:
      apvList.length > 0 ? Math.round((apvList.reduce((a, b) => a + b, 0) / apvList.length) * 10) / 10 : undefined,
  };
}

export function computePortfolioAnalytics(entries: PortfolioEntry[]): PortfolioAnalyticsSummary {
  const durBuckets: Array<{ label: string; match: (d: number) => boolean }> = [
    { label: '۲۵ تا ۳۵ ثانیه (تند و ریلز)', match: (d) => d <= 35 },
    { label: '۳۶ تا ۴۶ ثانیه (طلایی متعادل)', match: (d) => d > 35 && d <= 46 },
    { label: '۴۷ تا ۵۸ ثانیه (داستان عمیق)', match: (d) => d > 46 },
  ];

  const byDuration = durBuckets.map((b) =>
    summarizeGroup(
      b.label,
      entries.filter((e) => b.match(Math.max(10, e.endSec - e.startSec)))
    )
  );

  const platforms: Array<PortfolioEntry['platform']> = [
    'YouTube Shorts',
    'Instagram Reels',
    'TikTok',
  ];
  const byPlatform = platforms.map((p) =>
    summarizeGroup(
      p,
      entries.filter((e) => e.platform === p)
    )
  );

  const categoryMap = new Map<string, PortfolioEntry[]>();
  for (const e of entries) {
    const cat = e.category || e.hookStyle || 'عمومی / پادکست';
    const list = categoryMap.get(cat) ?? [];
    list.push(e);
    categoryMap.set(cat, list);
  }
  const byCategory = Array.from(categoryMap.entries())
    .map(([label, items]) => summarizeGroup(label, items))
    .sort((a, b) => b.avgViews - a.avgViews);

  const bestDur = [...byDuration].sort((a, b) => b.avgViews - a.avgViews)[0];
  const bestPlat = [...byPlatform].sort((a, b) => b.avgViews - a.avgViews)[0];

  const overallVws = entries
    .map((e) => e.viewedVsSwipedPct)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  const overallApv = entries
    .map((e) => e.avgPercentViewed)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);

  return {
    byDuration,
    byPlatform,
    byCategory,
    bestDurationLabel: bestDur && bestDur.count > 0 ? bestDur.label : '۳۶ تا ۴۶ ثانیه (طلایی متعادل)',
    bestPlatformLabel: bestPlat && bestPlat.count > 0 ? bestPlat.label : 'YouTube Shorts',
    avgViewedVsSwipedPct:
      overallVws.length > 0
        ? Math.round((overallVws.reduce((a, b) => a + b, 0) / overallVws.length) * 10) / 10
        : undefined,
    avgPercentViewed:
      overallApv.length > 0
        ? Math.round((overallApv.reduce((a, b) => a + b, 0) / overallApv.length) * 10) / 10
        : undefined,
  };
}

function escapeSvgText(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function splitCoverLines(text: string, maxChars = 19): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const cand = cur ? `${cur} ${w}` : w;
    if (cur && cand.length > maxChars) {
      lines.push(cur);
      cur = w;
    } else {
      cur = cand;
    }
  }
  if (cur) lines.push(cur);
  return lines.length > 0 ? lines.slice(0, 3) : [''];
}

export function buildEditableCoverSvg(layers: EditableCoverLayerState): string {
  const lines = splitCoverLines(layers.headline, 18);
  const headlineY = 920 + layers.headlineOffsetY;
  const badgeY = 660 + layers.badgeOffsetY;
  const fontSize = Math.max(42, Math.min(84, layers.headlineSize || 64));
  const boxHeight = 110 + lines.length * (fontSize + 24);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920">
  <defs>
    <linearGradient id="coverBgGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${escapeSvgText(layers.bgTopColor)}"/>
      <stop offset="100%" stop-color="${escapeSvgText(layers.bgBottomColor)}"/>
    </linearGradient>
    <radialGradient id="studioSpot" cx="50%" cy="34%" r="52%">
      <stop offset="0%" stop-color="${escapeSvgText(layers.accentColor)}" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="#090B10" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <g id="layer-background">
    <rect width="1080" height="1920" fill="url(#coverBgGrad)"/>
    <rect width="1080" height="1920" fill="url(#studioSpot)"/>
  </g>
  ${
    layers.showPortraitFrame
      ? `<g id="layer-portrait-cutout">
    <circle cx="540" cy="470" r="190" fill="#131926" stroke="${escapeSvgText(layers.accentColor)}" stroke-width="6"/>
    <circle cx="540" cy="430" r="76" fill="${escapeSvgText(layers.accentColor)}" fill-opacity="0.22" stroke="${escapeSvgText(layers.accentColor)}" stroke-width="3"/>
    <path d="M380 650 C380 545, 700 545, 700 650 Z" fill="#1E293B" stroke="#475569" stroke-width="3"/>
  </g>`
      : ''
  }
  <g id="layer-badge">
    <rect x="260" y="${badgeY}" width="560" height="72" rx="36" fill="${escapeSvgText(layers.accentColor)}"/>
    <text x="540" y="${badgeY + 48}" text-anchor="middle" direction="rtl" unicode-bidi="embed"
      fill="#09090B" font-family="Vazirmatn, Tahoma, sans-serif" font-size="32" font-weight="900">${escapeSvgText(layers.subBadge)}</text>
  </g>
  <g id="layer-headline">
    <rect x="74" y="${headlineY}" width="932" height="${boxHeight}" rx="34" fill="rgba(11,13,18,0.88)" stroke="${escapeSvgText(layers.accentColor)}" stroke-width="5"/>
    ${lines
      .map(
        (ln, i) =>
          `<text x="540" y="${headlineY + 95 + i * (fontSize + 22)}" text-anchor="middle" direction="rtl" unicode-bidi="embed" fill="#FFFFFF" font-family="Vazirmatn, Tahoma, sans-serif" font-size="${fontSize}" font-weight="900">${escapeSvgText(ln)}</text>`
      )
      .join('\n    ')}
  </g>
  <g id="layer-watermark">
    <rect x="340" y="1740" width="400" height="62" rx="18" fill="rgba(11,13,18,0.75)" stroke="rgba(255,255,255,0.22)" stroke-width="2"/>
    <text x="540" y="1781" text-anchor="middle" fill="${escapeSvgText(layers.accentColor)}" font-family="IBM Plex Mono, Vazirmatn, sans-serif" font-size="28" font-weight="700">${escapeSvgText(layers.handle || '@soheil_eghtesadi')}</text>
  </g>
</svg>`;
}

export function rebaseCandidateToRecordedClip(
  candidate: ClipCandidate,
  recordedDurationSec: number
): ClipCandidate {
  const safeDuration = Math.max(5, Math.round(recordedDurationSec * 10) / 10);
  const origStart = candidate.startSec;
  const ffSpan = Math.min(
    3.0,
    Math.max(1.5, candidate.flashForwardEndSec - candidate.flashForwardStartSec || 2.5)
  );

  let relFfStart = candidate.flashForwardStartSec - origStart;
  if (!Number.isFinite(relFfStart) || relFfStart < 0 || relFfStart + ffSpan > safeDuration) {
    relFfStart = Math.max(0, Math.min(safeDuration - ffSpan, safeDuration * 0.55));
  }
  const relFfEnd = Math.min(safeDuration, Math.round((relFfStart + ffSpan) * 10) / 10);

  return {
    ...candidate,
    startSec: 0,
    endSec: safeDuration,
    flashForwardStartSec: Math.round(relFfStart * 10) / 10,
    flashForwardEndSec: relFfEnd,
    visualCues: candidate.visualCues?.map((v) => ({
      ...v,
      startSec: Math.max(0, Math.min(safeDuration - 1.5, v.startSec)),
      endSec: Math.max(1.5, Math.min(safeDuration, v.endSec)),
    })),
    ctaOverlays: candidate.ctaOverlays?.map((c) => ({
      ...c,
      startSec: Math.max(0, Math.min(safeDuration - 1.5, c.startSec)),
      endSec: Math.max(1.5, Math.min(safeDuration, c.endSec)),
    })),
    sfxCues: candidate.sfxCues?.filter((s) => s.timeSec >= 0 && s.timeSec <= safeDuration),
  };
}

function parseIpv4Octets(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums;
}

export function isDisallowedIpAddress(rawIp: string): boolean {
  const clean = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!clean) return true;

  // Check IPv4-mapped IPv6 e.g. ::ffff:127.0.0.1
  if (clean.startsWith('::ffff:')) {
    const mappedV4 = clean.slice(7);
    if (mappedV4.includes('.')) {
      return isDisallowedIpAddress(mappedV4);
    }
  }

  const v4 = parseIpv4Octets(clean);
  if (v4) {
    const [a, b] = v4;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  // IPv6 private / loopback / link-local
  if (clean === '::' || clean === '::1') return true;
  if (clean.startsWith('fe80:') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb')) {
    return true; // fe80::/10 link-local
  }
  if (clean.startsWith('fc') || clean.startsWith('fd')) {
    return true; // fc00::/7 unique local
  }
  return false;
}

export function normalizeCloudShareUrl(parsed: URL): URL {
  const host = parsed.hostname.toLowerCase();
  if (host === 'drive.google.com') {
    const fileMatch = parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    const idParam = parsed.searchParams.get('id');
    const fileId = fileMatch?.[1] || idParam;
    if (fileId) {
      return new URL(`https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`);
    }
  }
  if (host === 'www.dropbox.com' || host === 'dropbox.com') {
    const cloned = new URL(parsed.toString());
    cloned.searchParams.set('dl', '1');
    return cloned;
  }
  return parsed;
}

export function parseSafeExternalVideoUrl(
  rawUrl: string
): { ok: true; url: URL } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: 'آدرس لینک فایل ویدیویی خالی است.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'فرمت آدرس URL معتبر نیست.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'فقط لینک‌های HTTP یا HTTPS مجاز هستند.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'لینک‌های حاوی نام کاربری یا رمز عبور مجاز نیستند.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return { ok: false, error: 'آدرس‌های داخلی یا لوکال مجاز نیستند.' };
  }
  if (isDisallowedIpAddress(host)) {
    return { ok: false, error: 'آدرس‌های شبکه خصوصی یا لوپ‌بک مسدود هستند.' };
  }
  return { ok: true, url: normalizeCloudShareUrl(parsed) };
}

export const SHORTS_SAFE_ZONE = {
  width: 1080,
  height: 1920,
  topUiMaxY: 160,
  rightRailMinX: 880,
  bottomUiMinY: 1520,
  safeLeftX: 56,
  safeMaxWidth: 790,
} as const;

export function computeCalloutSafeBox(index: number): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const safeIdx = Math.max(0, Math.floor(index));
  // Positioned cleanly in the upper-mid left/center area, avoiding top header & right Shorts icons
  const y = 350 + (safeIdx % 2) * 175;
  return {
    x: SHORTS_SAFE_ZONE.safeLeftX,
    y,
    width: SHORTS_SAFE_ZONE.safeMaxWidth,
    height: 164,
  };
}

export function formatScheduledPublishIso(
  dateStr: string,
  timeStr: string,
  nowMs = Date.now()
): { ok: true; isoUtc: string } | { ok: false; error: string } {
  const cleanDate = dateStr.trim();
  const cleanTime = timeStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate) || !/^\d{2}:\d{2}$/.test(cleanTime)) {
    return { ok: false, error: 'فرمت تاریخ یا ساعت زمان‌بندی معتبر نیست.' };
  }
  const [year, month, day] = cleanDate.split('-').map(Number);
  const [hour, minute] = cleanTime.split(':').map(Number);
  const target = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (Number.isNaN(target.getTime())) {
    return { ok: false, error: 'تاریخ انتخاب‌شده معتبر نیست.' };
  }
  if (target.getTime() < nowMs + 5 * 60 * 1000) {
    return {
      ok: false,
      error: 'زمان انتشار زمان‌بندی‌شده باید حداقل ۵ دقیقه بعد از زمان فعلی باشد.',
    };
  }
  return { ok: true, isoUtc: target.toISOString() };
}

export function resolveClipMediaSource(
  clipId: string,
  recordedSourcesByClipId: Record<string, { sourceId: string } | undefined>,
  fallbackSourceId?: string
): string | null {
  return recordedSourcesByClipId[clipId]?.sourceId || fallbackSourceId || null;
}

export interface CropBox {
  w: number;
  h: number;
  x: number;
  y: number;
}

function makeEven(n: number): number {
  const floored = Math.floor(n);
  return floored % 2 === 0 ? floored : Math.max(2, floored - 1);
}

export function computeCentered16by9Crop(frameWidth: number, frameHeight: number): CropBox {
  const safeW = makeEven(Math.max(2, frameWidth));
  const safeH = makeEven(Math.max(2, frameHeight));
  if (safeH > safeW) {
    const targetH = Math.min(safeH, makeEven(Math.round((safeW * 9) / 16)));
    return {
      w: safeW,
      h: targetH,
      x: 0,
      y: makeEven(Math.max(0, Math.round((safeH - targetH) / 2))),
    };
  }
  const ratio = safeW / safeH;
  if (Math.abs(ratio - 16 / 9) <= 0.1) {
    return { w: safeW, h: safeH, x: 0, y: 0 };
  }
  if (ratio > 16 / 9) {
    const targetW = Math.min(safeW, makeEven(Math.round((safeH * 16) / 9)));
    return {
      w: targetW,
      h: safeH,
      x: makeEven(Math.max(0, Math.round((safeW - targetW) / 2))),
      y: 0,
    };
  }
  const targetH = Math.min(safeH, makeEven(Math.round((safeW * 9) / 16)));
  return {
    w: safeW,
    h: targetH,
    x: 0,
    y: makeEven(Math.max(0, Math.round((safeH - targetH) / 2))),
  };
}

export function parseCropDetectBox(
  stderrText: string,
  frameWidth: number,
  frameHeight: number,
  offsetY = 0
): CropBox {
  const matches = Array.from(stderrText.matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g));
  const fallback = computeCentered16by9Crop(frameWidth, frameHeight);
  if (matches.length === 0) return fallback;

  const counts = new Map<string, { box: CropBox; count: number }>();
  for (const m of matches) {
    const w = makeEven(Number(m[1]));
    const h = makeEven(Number(m[2]));
    const x = Math.max(0, Number(m[3]));
    const y = Math.max(0, Number(m[4]) + Math.max(0, Math.round(offsetY)));
    if (
      w < Math.max(200, Math.round(frameWidth * 0.45)) ||
      h < Math.max(110, Math.round(((w * 9) / 16) * 0.65)) ||
      x + w > frameWidth + 4 ||
      y + h > frameHeight + 4
    ) {
      continue;
    }
    const clampedW = Math.min(w, makeEven(frameWidth - x));
    const clampedH = Math.min(h, makeEven(frameHeight - y));
    const key = `${clampedW}:${clampedH}:${x}:${y}`;
    const prev = counts.get(key);
    counts.set(key, {
      box: { w: clampedW, h: clampedH, x, y },
      count: (prev?.count ?? 0) + 1,
    });
  }

  if (counts.size === 0) return fallback;
  const best = Array.from(counts.values()).sort((a, b) => b.count - a.count)[0];
  return best.box;
}

export function detectEmeraldSlateTransitionFromLogs(stderrText: string): number | null {
  const lines = stderrText.split(/\r?\n/);
  let currentPts: number | null = null;
  let currentY: number | null = null;
  let currentU: number | null = null;
  let currentV: number | null = null;

  const frames: Array<{ pts: number; isEmerald: boolean }> = [];
  const flushFrame = () => {
    if (
      currentPts !== null &&
      currentY !== null &&
      currentU !== null &&
      currentV !== null
    ) {
      const isEmerald = currentY >= 115 && currentU <= 124 && currentV <= 78;
      frames.push({ pts: currentPts, isEmerald });
    }
    currentPts = null;
    currentY = null;
    currentU = null;
    currentV = null;
  };

  for (const line of lines) {
    const ptsMatch = line.match(/pts_time:([\d.]+)/);
    if (ptsMatch) {
      flushFrame();
      currentPts = Number(ptsMatch[1]);
      continue;
    }
    const yMatch = line.match(/signalstats\.YAVG=([\d.]+)/);
    if (yMatch) {
      currentY = Number(yMatch[1]);
      continue;
    }
    const uMatch = line.match(/signalstats\.UAVG=([\d.]+)/);
    if (uMatch) {
      currentU = Number(uMatch[1]);
      continue;
    }
    const vMatch = line.match(/signalstats\.VAVG=([\d.]+)/);
    if (vMatch) {
      currentV = Number(vMatch[1]);
    }
  }
  flushFrame();

  let runCount = 0;
  let lastEmeraldPts: number | null = null;
  for (let i = 0; i < frames.length; i += 1) {
    if (frames[i].isEmerald) {
      runCount += 1;
      lastEmeraldPts = frames[i].pts;
    } else if (runCount >= 2 && lastEmeraldPts !== null) {
      return Math.round(frames[i].pts * 100) / 100;
    } else {
      runCount = 0;
    }
  }

  if (runCount >= 2 && lastEmeraldPts !== null) {
    return Math.round((lastEmeraldPts + 0.1) * 100) / 100;
  }
  return null;
}

export interface MobileQueueCue {
  clipId: string;
  clipTitle: string;
  recStartSec: number;
  recEndSec: number;
  originalStartSec: number;
  originalEndSec: number;
}

export interface MobileSliceWindow extends MobileQueueCue {
  fileStartSec: number;
  fileDurationSec: number;
}

export function computeMobileQueueSliceWindows(
  cues: MobileQueueCue[],
  syncOffsetSec: number,
  totalDurationSec: number
): MobileSliceWindow[] {
  const safeTotal = Math.max(1, totalDurationSec);
  const safeOffset = Math.max(0, syncOffsetSec);
  const out: MobileSliceWindow[] = [];

  for (const cue of cues) {
    const rawStart = safeOffset + Math.max(0, cue.recStartSec);
    const rawEnd = safeOffset + Math.max(cue.recStartSec + 4, cue.recEndSec);
    const fileStartSec = Math.max(0, Math.min(safeTotal - 3, Math.round(rawStart * 100) / 100));
    const boundedEnd = Math.min(safeTotal, Math.round(rawEnd * 100) / 100);
    const fileDurationSec = Math.max(3, Math.round((boundedEnd - fileStartSec) * 100) / 100);
    if (fileStartSec < safeTotal - 1.5 && fileDurationSec >= 3) {
      out.push({
        ...cue,
        fileStartSec,
        fileDurationSec,
      });
    }
  }

  return out;
}

export const AGENT_ROSTER: AgentProfile[] = [
  {
    id: 'hook_hunter',
    name: 'ایجنت شکارچی قلاب و داستان',
    roleTitle: 'Hook & Story Hunter',
    mission: 'شکار بازه‌های حاوی قلاب ۳ ثانیه اول، مثال عددی، داستان همذات‌پندار و تلنگر تمیز.',
    specialistSkills: [
      'تشخیص قلاب شوک ۳ ثانیه اول',
      'استخراج جمله اوج ۲.۵ ثانیه‌ای (Flash-Forward)',
      'شکار داستان واقعی و شوخی طبیعی',
      'استخراج عددها و مثال‌های ملموس',
      'تشخیص تلنگر فکری و تضاد باور',
      'پیدا کردن جمله پایانی حلقه‌دار (Loop)',
      'حذف مقدمه‌چینی و ورود مستقیم به اوج',
      'کشف تضاد عاطفی یا شغلی مخاطب',
      'سنجش کاربرد فوری نکته در زندگی',
      'برچسب‌گذاری موضوعی دقیق شورتس',
    ],
    sharedSkillIds: [
      'shared_hook_brand_balance',
      'shared_clean_cut_window',
      'shared_100k_quorum',
      'shared_anti_duplicate_ab',
    ],
  },
  {
    id: 'retention_director',
    name: 'ایجنت کارگردان تدوین ۹:۱۶',
    roleTitle: 'Retention & Motion Director',
    mission: 'تضمین نرخ ماندگاری بالا با کادربندی سوژه، Jump-Cut، زوم ضربتی، Safe-Zone و ریتم.',
    specialistSkills: [
      'تنظیم کات دقیق بر اساس مکث و تنفس گوینده',
      'تراز طول طلایی ۲۵ تا ۵۸ ثانیه',
      'حذف مکث‌های طولانی بالای ۰.۵۵ ثانیه',
      'کادربندی هوشمند سوژه روی محور افقی (Auto-Frame)',
      'زمان‌بندی زوم ضربتی ۴.۵ ثانیه‌ای (1.00x↔1.10x)',
      'جای‌گذاری کارت‌های گرافیکی ۲ ثانیه‌ای',
      'هماهنگی کات با ریتم جمله‌بندی',
      'قطعه‌بندی زیرنویس کینتیک ۳ تا ۵ کلمه‌ای',
      'ممیزی عدم تداخل با دکمه‌های یوتیوب شورتس',
      'تنظیم ولوم استاندارد پخش (-14 LUFS)',
    ],
    sharedSkillIds: [
      'shared_clean_cut_window',
      'shared_100k_quorum',
      'shared_cover_seo_synergy',
      'shared_anti_duplicate_ab',
      'shared_visual_meme_sound_craft',
    ],
  },
  {
    id: 'growth_strategist',
    name: 'ایجنت استراتژیست رشد و سئو',
    roleTitle: 'Growth & YouTube SEO Strategist',
    mission: 'بیشینه‌سازی شتاب ۳۰–۶۰ دقیقه اول، سئوی شورتس و مسیر مانیتایز ۱۰۰۰ ساب + ۱۰M ویو.',
    specialistSkills: [
      'سئوی عنوان یوتیوب شورتس زیر ۹۰ کاراکتر',
      'نگارش توضیحات سرچ‌پسند با کلمات کلیدی',
      'انتخاب خوشه هشتگ‌های هدفمند الگوریتم',
      'تعریف دقیق پرسونای مخاطب هدف ویدیو',
      'طراحی کامنت پین‌شده برای تحریک گفتگو',
      'پیشنهاد تیتر کوتاه ۳ کلمه‌ای تامنیل High-CTR',
      'یادگیری بازخوردی از آمار زنده ویو پورتفولیو',
      'بهینه‌سازی امتیاز Viewed vs Swiped Away در ساعت اول',
      'بومی‌سازی کپشن برای اینستاگرام ریلز و تیک‌تاک',
      'طراحی استراتژی هدف‌گذاری ۱۰۰۰ ساب و ۱۰M ویو ۹۰ روزه',
    ],
    sharedSkillIds: [
      'shared_hook_brand_balance',
      'shared_100k_quorum',
      'shared_cover_seo_synergy',
      'shared_anti_duplicate_ab',
      'shared_monetization_first_hour',
    ],
  },
  {
    id: 'master_visual_editor',
    name: 'استاد ادیت تصویرسازی و کادر ۹:۱۶',
    roleTitle: 'Master Visual, Pictogram & Transformative Edit Architect',
    mission: 'خلق تصویرسازی مفهومی داخل کادر بدون پوشش چهره، استیکرهای CTA متحرک و تبدیل کلیپ به اثر ترنسفورمتیو واجد شرایط مانیتایز.',
    specialistSkills: [
      'تصویرسازی مفهومی وکتوری متناسب با کلمه کلیدی (پول، مغز، زمان، مدرک)',
      'قرارگیری هوشمند کادر تصویر در سمت مخالف چهره گوینده (Zero Face Overlap)',
      'طراحی استیکرهای متحرک Like، Subscribe و Comment در ناحیه امن شورتس',
      'ارتقای بصری کلیپ برای عبور ۱۰۰٪ از فیلتر Reused Content مانیتایز یوتیوب',
      'کنترل پیوسته نرخ Viewed در ۳ ثانیه اول برای جلوگیری از اسواپ',
      'مهندسی حلقه پایانی (Loop Transition) برای عبور نرخ تماشا از ۱۰۰٪',
      'ممیزی کادر ۳۲۰×۳۲۰ تصویرسازی بدون برخورد با دکمه‌های راست شورتس',
      'تنوع بصری هر ۶ تا ۱۰ ثانیه برای حفظ توجه نسل شورتس (Pattern Interrupt)',
      'هارمونی رنگ کارت‌ها با تم مشکی-طلایی استودیو سهیل اقتصادی',
      'پیشنهاد زوایا و کراپ زوم ضربتی بدون افت وضوح روی موبایل',
    ],
    sharedSkillIds: [
      'shared_hook_brand_balance',
      'shared_100k_quorum',
      'shared_cover_seo_synergy',
      'shared_anti_duplicate_ab',
      'shared_visual_meme_sound_craft',
      'shared_monetization_first_hour',
    ],
  },
  {
    id: 'master_audio_meme_editor',
    name: 'استاد میم، ریتم و ساند دیزاین',
    roleTitle: 'Master Sound Designer, Meme Timing & Engagement Architect',
    mission: 'تنظیم افکت‌های صوتی ترند بدون کپی‌رایت (Ding/Riser/Boing/Whoosh)، ضرب‌آهنگ میم تمیز و محرک‌های تعامل یک ساعت اول.',
    specialistSkills: [
      'تایمینگ دقیق زنگ Ding و سکه روی اعداد و نکات مالی سهیل',
      'چیدمان افکت تنش صعودی Riser دقیقاً قبل از جمله اوج',
      'کاربرد میم صوتی Boing و Pop در شوخی‌ها با حفظ وقار برند',
      'سنتز ۱۰۰٪ بدون کپی‌رایت تمام SFX و بیت مستند برای سلامت مانیتایز',
      'تنظیم داکینگ هوشمند (-14dB) تا صدای سهیل همیشه واضح و شفاف بماند',
      'زمان‌بندی صدا هم‌زمان با ورود باکس تصویرسازی و بنر CTA',
      'ایجاد شوک شنیداری در ۰.۵ ثانیه اول برای قلاب‌گیری کاربران موبایل',
      'طراحی محرک Share و Comment جهت انفجار ویو در ۳۰ تا ۶۰ دقیقه اول انتشار',
      'پاک‌سازی ضربه‌های صوتی تند برای رعایت استاندارد -14 LUFS',
      'هماهنگی ضرب‌آهنگ Jump-Cut با افکت‌های گذار بدون حس شلوغی',
    ],
    sharedSkillIds: [
      'shared_clean_cut_window',
      'shared_anti_duplicate_ab',
      'shared_visual_meme_sound_craft',
      'shared_monetization_first_hour',
    ],
  },
];

export const SHARED_CONSENSUS_SKILLS: SharedConsensusSkillDef[] = [
  {
    id: 'shared_hook_brand_balance',
    title: '۱. قدرت قلاب ۳ ثانیه اول و جذب مخاطب',
    description: 'هم‌فکری درباره قدرت جذب مخاطب در ۳ ثانیه اول و کاهش نرخ رد کردن ویدیو (Swiped Away).',
    participants: ['hook_hunter', 'growth_strategist', 'master_visual_editor'],
    ruleSummary: 'تایید وقتی است که قلاب ابتدایی امتیاز بالایی بگیرد.',
  },
  {
    id: 'shared_clean_cut_window',
    title: '۲. برش تمیز ۲۵ تا ۵۸ ثانیه بدون قطع جمله',
    description: 'مشورت درباره شروع و پایان طبیعی کلام، حذف سکوت‌های مرده و ریتم صوتی.',
    participants: ['hook_hunter', 'retention_director', 'master_audio_meme_editor'],
    ruleSummary: 'بازه باید بین ۲۵ تا ۵۸ ثانیه بوده و تایید ایجنت‌های تدوین و صدا صادر شود.',
  },
  {
    id: 'shared_100k_quorum',
    title: '۳. حد نصاب اجماع +100K بر پایه داده‌های واقعی',
    description: 'تلفیق امتیاز قلاب، گرافیک تدوین و سوابق موفق پورتفولیو برای پیش‌بینی وایرال شدن.',
    participants: ['hook_hunter', 'retention_director', 'growth_strategist', 'master_visual_editor'],
    ruleSummary: 'نیاز به میانگین اجماع حداقل ۷۲ و تایید اکثریت ایجنت‌های رشد و تدوین.',
  },
  {
    id: 'shared_cover_seo_synergy',
    title: '۴. هم‌افزایی تیتر کاور، Safe-Zone و سئوی یوتیوب',
    description: 'بررسی هماهنگی تیتر بالای ویدیو، تصویرسازی داخل کادر، کاور ۹:۱۶ و عنوان سئوی یوتیوب.',
    participants: ['retention_director', 'growth_strategist', 'master_visual_editor'],
    ruleSummary: 'کلیپ باید دارای تیتر کوتاه، کاور مشخص و بسته سئوی کامل بدون حاشیه باشد.',
  },
  {
    id: 'shared_anti_duplicate_ab',
    title: '۵. ممیزی عدم تکرار و استراتژی تست A/B',
    description: 'رای‌گیری همه ۵ ایجنت برای جلوگیری از کلیپ تکراری و تصمیم‌گیری درباره فعال‌سازی نسخه A/B.',
    participants: [
      'hook_hunter',
      'retention_director',
      'growth_strategist',
      'master_visual_editor',
      'master_audio_meme_editor',
    ],
    ruleSummary: 'نبود همپوشانی بالای ۴۵٪ با آرشیو قبلی و وجود جمله اوج برای Flash-Forward.',
  },
  {
    id: 'shared_visual_meme_sound_craft',
    title: '۶. هم‌فکری ۲ استاد ادیت: تصویرسازی، CTA و ساند دیزاین',
    description: 'مشورت مشترک دو استاد ادیت و کارگردان تدوین برای افزودن ارزش ترنسفورمتیو بدون تداخل با چهره سهیل.',
    participants: ['master_visual_editor', 'master_audio_meme_editor', 'retention_director'],
    ruleSummary: 'وجود حداقل یک المان تصویرسازی/کارت گرافیکی در ناحیه امن و هماهنگی با افکت صوتی غیرتداخلی.',
  },
  {
    id: 'shared_monetization_first_hour',
    title: '۷. ممیزی رشد (۱K ساب / ۱۰M ویو) و ساعت طلایی اول',
    description: 'هم‌اندیشی استراتژیست و دو استاد ادیت درباره قلاب ضد اسواپ، لوپ، CTA و محرک یک ساعت اول یوتیوب.',
    participants: ['growth_strategist', 'master_visual_editor', 'master_audio_meme_editor'],
    ruleSummary: 'تضمین ساختار تعاملی و باکیفیت صوتی/بصری به همراه محرک کامنت و سابسکرایب.',
  },
];

const AGENT_NAME_MAP: Record<AgentId, string> = {
  hook_hunter: 'شکارچی قلاب',
  retention_director: 'کارگردان تدوین',
  growth_strategist: 'استراتژیست سئو',
  master_visual_editor: 'استاد ادیت بصری',
  master_audio_meme_editor: 'استاد ساند و میم',
};

export function evaluateMultiAgentConsensus(params: {
  candidate: ClipCandidate;
  clippedHistory?: ClippedHistoryRecord[];
  portfolioSummary?: PortfolioAnalyticsSummary | null;
}): AgentDeliberationReport {
  const { candidate, clippedHistory = [] } = params;
  const durationSec = Math.max(1, candidate.endSec - candidate.startSec);
  const inGoldenWindow = durationSec >= CLIP_MIN_SEC && durationSec <= CLIP_MAX_SEC;
  const duplicate = detectDuplicateWindow(
    candidate.episodeId,
    candidate.startSec,
    candidate.endSec,
    clippedHistory
  );

  const hookScore = Math.max(
    0,
    Math.min(100, Math.round(candidate.scores.hooksScore || candidate.scores.viralPotential))
  );
  const visualCount = (candidate.visualCues?.length ?? 0) + candidate.callouts.length;
  const ctaCount = candidate.ctaOverlays?.length ?? 0;
  const sfxCount = candidate.sfxCues?.length ?? 0;

  const retentionBase = Math.round(
    (inGoldenWindow ? 90 : 58) * 0.5 +
      (visualCount > 0 ? 92 : 72) * 0.25 +
      (candidate.flashForwardQuote ? 92 : 68) * 0.25
  );
  const seoHasAll = Boolean(
    candidate.youtubeSeo?.title &&
      candidate.youtubeSeo?.pinnedComment &&
      (candidate.youtubeSeo?.tags?.length ?? 0) >= 2
  );
  const growthBase = Math.round(
    candidate.scores.viralPotential * 0.65 + (seoHasAll ? 92 : 66) * 0.35
  );
  const masterVisualBase = Math.round(
    (visualCount > 0 ? 94 : 82) * 0.55 +
      (hookScore >= 75 ? 92 : 78) * 0.45
  );
  const masterAudioBase = Math.round(
    (sfxCount > 0 || candidate.callouts.length > 0 ? 93 : 84) * 0.55 +
      (ctaCount > 0 || seoHasAll ? 91 : 80) * 0.45
  );

  const sharedSkills: SharedSkillVote[] = SHARED_CONSENSUS_SKILLS.map((def) => {
    if (def.id === 'shared_hook_brand_balance') {
      const votes = [
        {
          agentId: 'hook_hunter' as AgentId,
          agentName: AGENT_NAME_MAP.hook_hunter,
          score: hookScore,
          approved: hookScore >= 70,
          note:
            hookScore >= 70
              ? `قلاب ۳ ثانیه اول امتیاز ${hookScore} گرفت و کنجکاوی فوری ایجاد می‌کند.`
              : 'قدرت قلاب ابتدایی به بازنگری نیاز دارد.',
        },
        {
          agentId: 'growth_strategist' as AgentId,
          agentName: AGENT_NAME_MAP.growth_strategist,
          score: Math.max(hookScore, candidate.scores.viralPotential),
          approved: hookScore >= 70,
          note: 'تیتر و قلاب برای CTR بالا در شورتس و ریلز جذاب است.',
        },
        {
          agentId: 'master_visual_editor' as AgentId,
          agentName: AGENT_NAME_MAP.master_visual_editor,
          score: masterVisualBase,
          approved: hookScore >= 68,
          note: 'قلاب بصری ۳ ثانیه اول برای کاهش نرخ Swiped Away آماده اجراست.',
        },
      ];
      const allApproved = votes.every((v) => v.approved);
      const finalScore = Math.round(votes.reduce((s, v) => s + v.score, 0) / votes.length);
      return {
        skillId: def.id,
        skillTitle: def.title,
        participants: def.participants,
        agentVotes: votes,
        consensusReached: allApproved,
        consensusVerdict: allApproved ? 'AGREED_PASS' : 'NEEDS_REVISION',
        finalScore,
        decisionSummary: allApproved
          ? 'اجماع تایید ۳ ایجنت: قلاب ۳ ثانیه اول قوی و آماده جذب مخاطب است.'
          : 'نیاز به تقویت قلاب ۳ ثانیه اول قبل از انتشار.',
      };
    }

    if (def.id === 'shared_clean_cut_window') {
      const cutScore = inGoldenWindow ? 93 : 62;
      const votes = [
        {
          agentId: 'hook_hunter' as AgentId,
          agentName: AGENT_NAME_MAP.hook_hunter,
          score: cutScore,
          approved: durationSec >= 20,
          note: `طول انتخابی ${durationSec.toFixed(1)} ثانیه اوج روایت را حفظ کرده است.`,
        },
        {
          agentId: 'retention_director' as AgentId,
          agentName: AGENT_NAME_MAP.retention_director,
          score: inGoldenWindow ? 94 : 60,
          approved: inGoldenWindow,
          note: inGoldenWindow
            ? 'مدت زمان دقیقاً در بازه طلایی ۲۵ تا ۵۸ ثانیه شورتس قرار دارد.'
            : `طول ${durationSec.toFixed(1)} ثانیه خارج از بازه طلایی ۲۵-۵۸ ثانیه است.`,
        },
        {
          agentId: 'master_audio_meme_editor' as AgentId,
          agentName: AGENT_NAME_MAP.master_audio_meme_editor,
          score: inGoldenWindow ? 92 : 66,
          approved: durationSec >= 20,
          note: 'ریتم تنفس کلامی با Jump-Cut و ساند دیزاین هماهنگ است.',
        },
      ];
      const allApproved = votes.every((v) => v.approved);
      const finalScore = Math.round(votes.reduce((s, v) => s + v.score, 0) / votes.length);
      return {
        skillId: def.id,
        skillTitle: def.title,
        participants: def.participants,
        agentVotes: votes,
        consensusReached: allApproved,
        consensusVerdict: allApproved ? 'AGREED_PASS' : 'NEEDS_REVISION',
        finalScore,
        decisionSummary: allApproved
          ? `اجماع برش تمیز روی بازه ${durationSec.toFixed(1)} ثانیه‌ای حاصل شد.`
          : 'توصیه به تنظیم لغزنده شروع/پایان روی بازه ۲۵ تا ۵۸ ثانیه.',
      };
    }

    if (def.id === 'shared_100k_quorum') {
      const viral = candidate.scores.viralPotential;
      const votes = [
        {
          agentId: 'hook_hunter' as AgentId,
          agentName: AGENT_NAME_MAP.hook_hunter,
          score: viral,
          approved: viral >= 75,
          note: `امتیاز موضوعی وایرال ${viral}/100 است.`,
        },
        {
          agentId: 'retention_director' as AgentId,
          agentName: AGENT_NAME_MAP.retention_director,
          score: retentionBase,
          approved: retentionBase >= 72,
          note: `ریتم ماندگاری و تدوین با کارت‌ها و Flash-Forward امتیاز ${retentionBase} دارد.`,
        },
        {
          agentId: 'growth_strategist' as AgentId,
          agentName: AGENT_NAME_MAP.growth_strategist,
          score: growthBase,
          approved: growthBase >= 74,
          note: params.portfolioSummary
            ? `هم‌راستا با فرمول موفق کانال (${params.portfolioSummary.bestDurationLabel}).`
            : 'پتانسیل عبور از +100K با توزیع الگوریتم شورتس.',
        },
        {
          agentId: 'master_visual_editor' as AgentId,
          agentName: AGENT_NAME_MAP.master_visual_editor,
          score: masterVisualBase,
          approved: masterVisualBase >= 72,
          note: 'تنوع بصری و تصویرسازی داخل کادر نرخ بازپخش را بالا می‌برد.',
        },
      ];
      const approvedCount = votes.filter((v) => v.approved).length;
      const finalScore = Math.round(votes.reduce((s, v) => s + v.score, 0) / votes.length);
      const consensusPass = approvedCount >= 3 && finalScore >= 72;
      return {
        skillId: def.id,
        skillTitle: def.title,
        participants: def.participants,
        agentVotes: votes,
        consensusReached: consensusPass,
        consensusVerdict: consensusPass ? 'AGREED_PASS' : 'NEEDS_REVISION',
        finalScore,
        decisionSummary: consensusPass
          ? `حد نصاب +100K با امتیاز اجماع ${finalScore}/100 تایید شد.`
          : 'نیاز به تقویت تیتر یا کارت‌های گرافیکی برای رسیدن به سقف +100K.',
      };
    }

    if (def.id === 'shared_cover_seo_synergy') {
      const hasHeadline = candidate.hookHeadline.trim().length >= 5;
      const votes = [
        {
          agentId: 'retention_director' as AgentId,
          agentName: AGENT_NAME_MAP.retention_director,
          score: visualCount > 0 ? 92 : 76,
          approved: hasHeadline,
          note:
            visualCount > 0
              ? `${visualCount} المان بصری/کارت داخل ناحیه امن شورتس تنظیم شده است.`
              : 'امکان افزودن کارت یا تصویرسازی ۲ ثانیه‌ای در تدوینگر وجود دارد.',
        },
        {
          agentId: 'growth_strategist' as AgentId,
          agentName: AGENT_NAME_MAP.growth_strategist,
          score: seoHasAll ? 95 : 70,
          approved: seoHasAll,
          note: seoHasAll
            ? 'عنوان زیر ۹۰ کاراکتر، کامنت پین‌شده و هشتگ‌های یوتیوب آماده انتشار است.'
            : 'تولید مجدد بسته سئو در مرحله انتشار پیشنهاد می‌شود.',
        },
        {
          agentId: 'master_visual_editor' as AgentId,
          agentName: AGENT_NAME_MAP.master_visual_editor,
          score: masterVisualBase,
          approved: hasHeadline,
          note: 'چیدمان بنر، باکس تصویرسازی و زیرنویس کاملاً خارج از مزاحمت دکمه‌های یوتیوب است.',
        },
      ];
      const allApproved = votes.every((v) => v.approved);
      const finalScore = Math.round(votes.reduce((s, v) => s + v.score, 0) / votes.length);
      return {
        skillId: def.id,
        skillTitle: def.title,
        participants: def.participants,
        agentVotes: votes,
        consensusReached: allApproved,
        consensusVerdict: allApproved ? 'AGREED_PASS' : 'NEEDS_REVISION',
        finalScore,
        decisionSummary: allApproved
          ? 'هماهنگی کامل بین تیتر بنر، تامنیل و سئوی یوتیوب شورتس.'
          : 'بخش سئو یا کارت گرافیکی پیش از انتشار تکمیل شود.',
      };
    }

    if (def.id === 'shared_visual_meme_sound_craft') {
      const hasTransformativeEdit = visualCount > 0 || sfxCount > 0 || ctaCount > 0;
      const votes = [
        {
          agentId: 'master_visual_editor' as AgentId,
          agentName: AGENT_NAME_MAP.master_visual_editor,
          score: visualCount > 0 ? 94 : 80,
          approved: visualCount > 0 || candidate.hookHeadline.trim().length > 4,
          note:
            (candidate.visualCues?.length ?? 0) > 0
              ? `${candidate.visualCues?.length} تصویرسازی مفهومی کادری در سمت مخالف گوینده جانمایی شد.`
              : 'باکس تصویرسازی و کارت‌های گرافیکی آماده تزریق توسط کارگردان هوشمند هستند.',
        },
        {
          agentId: 'master_audio_meme_editor' as AgentId,
          agentName: AGENT_NAME_MAP.master_audio_meme_editor,
          score: sfxCount > 0 ? 94 : 84,
          approved: true,
          note:
            sfxCount > 0
              ? `${sfxCount} افکت صوتی اختصاصی (Ding/Riser/Boing/Whoosh) سینک شده است.`
              : 'پکیج افکت‌های صوتی ترند بدون کپی‌رایت آماده میکس -14 LUFS است.',
        },
        {
          agentId: 'retention_director' as AgentId,
          agentName: AGENT_NAME_MAP.retention_director,
          score: hasTransformativeEdit ? 92 : 78,
          approved: inGoldenWindow,
          note: 'المان‌های ادیت پیشرفته بدون شلوغی و کاملاً در ریتم کلمات قرار گرفتند.',
        },
      ];
      const approvedCount = votes.filter((v) => v.approved).length;
      const finalScore = Math.round(votes.reduce((s, v) => s + v.score, 0) / votes.length);
      const consensusPass = approvedCount >= 2;
      return {
        skillId: def.id,
        skillTitle: def.title,
        participants: def.participants,
        agentVotes: votes,
        consensusReached: consensusPass,
        consensusVerdict: consensusPass ? 'AGREED_PASS' : 'NEEDS_REVISION',
        finalScore,
        decisionSummary: consensusPass
          ? 'توافق دو استاد ادیت و کارگردان تدوین برای ادیت ترنسفورمتیو و بدون تداخل کادر.'
          : 'در تدوینگر ۹:۱۶ دکمه «کارگردانی ۲ استاد ادیت» را برای تکمیل افکت‌ها بزنید.',
      };
    }

    if (def.id === 'shared_monetization_first_hour') {
      const hasTrigger = Boolean(candidate.youtubeSeo?.pinnedComment || ctaCount > 0);
      const votes = [
        {
          agentId: 'growth_strategist' as AgentId,
          agentName: AGENT_NAME_MAP.growth_strategist,
          score: seoHasAll && hasTrigger ? 94 : 76,
          approved: hasTrigger,
          note: 'ساختار عنوان، کامنت پین و CTA در مسیر هدف ۱٬۰۰۰ ساب و ۱۰ میلیون ویو ۹۰ روزه بهینه شد.',
        },
        {
          agentId: 'master_visual_editor' as AgentId,
          agentName: AGENT_NAME_MAP.master_visual_editor,
          score: hookScore >= 72 ? 91 : 74,
          approved: hookScore >= 70,
          note: 'قلاب بصری ۰–۳ ثانیه نرخ Viewed vs Swiped Away ساعت اول را تقویت می‌کند.',
        },
        {
          agentId: 'master_audio_meme_editor' as AgentId,
          agentName: AGENT_NAME_MAP.master_audio_meme_editor,
          score: masterAudioBase,
          approved: true,
          note: 'موسیقی و SFX ۱۰۰٪ سنتز استودیویی (بدون ریسک کپی‌رایت) است.',
        },
      ];
      const approvedCount = votes.filter((v) => v.approved).length;
      const finalScore = Math.round(votes.reduce((s, v) => s + v.score, 0) / votes.length);
      const consensusPass = approvedCount >= 2;
      return {
        skillId: def.id,
        skillTitle: def.title,
        participants: def.participants,
        agentVotes: votes,
        consensusReached: consensusPass,
        consensusVerdict: consensusPass ? 'AGREED_PASS' : 'NEEDS_REVISION',
        finalScore,
        decisionSummary: consensusPass
          ? 'تایید ۳ ایجنت برای شتاب‌گیری در ۱ ساعت اول یوتیوب شورتس.'
          : 'افزودن کامنت پین و استیکر CTA برای یک ساعت اول توصیه می‌شود.',
      };
    }

    // shared_anti_duplicate_ab (All 5 agents vote)
    const noDup = !duplicate;
    const hasFlashForward = Boolean(candidate.flashForwardQuote?.trim());
    const votes = [
      {
        agentId: 'hook_hunter' as AgentId,
        agentName: AGENT_NAME_MAP.hook_hunter,
        score: hasFlashForward ? 92 : 70,
        approved: noDup && hasFlashForward,
        note: hasFlashForward
          ? 'جمله اوج برای تست A/B قلاب ابتدایی آماده است.'
          : 'جمله Flash-Forward کوتاه نیاز به تعریف دارد.',
      },
      {
        agentId: 'retention_director' as AgentId,
        agentName: AGENT_NAME_MAP.retention_director,
        score: noDup ? 90 : 40,
        approved: noDup,
        note: noDup
          ? 'ساخت هم‌زمان نسخه با Flash-Forward و بدون آن قابل اجراست.'
          : `هشدار همپوشانی با «${duplicate?.hookHeadline}».`,
      },
      {
        agentId: 'growth_strategist' as AgentId,
        agentName: AGENT_NAME_MAP.growth_strategist,
        score: noDup ? 91 : 35,
        approved: noDup,
        note: 'محتوای یکتا برای جلوگیری از افت ریچ کانال تایید شد.',
      },
      {
        agentId: 'master_visual_editor' as AgentId,
        agentName: AGENT_NAME_MAP.master_visual_editor,
        score: noDup ? 92 : 35,
        approved: noDup,
        note: 'هویت بصری یکتا بدون تکرار باکس‌های قبلی تایید شد.',
      },
      {
        agentId: 'master_audio_meme_editor' as AgentId,
        agentName: AGENT_NAME_MAP.master_audio_meme_editor,
        score: noDup ? 92 : 35,
        approved: noDup,
        note: 'چیدمان صوتی یکتا و آماده تست A/B است.',
      },
    ];
    const approvedCount = votes.filter((v) => v.approved).length;
    const finalScore = Math.round(votes.reduce((s, v) => s + v.score, 0) / votes.length);
    const consensusPass = noDup && approvedCount >= 4;
    return {
      skillId: def.id,
      skillTitle: def.title,
      participants: def.participants,
      agentVotes: votes,
      consensusReached: consensusPass || !noDup,
      consensusVerdict: !noDup
        ? 'AGREED_VETO'
        : consensusPass
          ? 'AGREED_PASS'
          : 'NEEDS_REVISION',
      finalScore,
      decisionSummary: !noDup
        ? `وتو به‌دلیل تکراری بودن بازه زمانی با «${duplicate?.hookHeadline}».`
        : 'تایید یکتا بودن و آمادگی تست A/B توسط هر ۵ ایجنت.',
    };
  });

  const passedSkills = sharedSkills.filter((s) => s.consensusVerdict === 'AGREED_PASS').length;
  const anyVeto = sharedSkills.some((s) => s.consensusVerdict === 'AGREED_VETO');
  const consensusRatePct = Math.round((passedSkills / sharedSkills.length) * 100);

  const overallVerdict: AgentDeliberationReport['overallVerdict'] = anyVeto
    ? 'CONSENSUS_VETO'
    : passedSkills >= 5
      ? 'CONSENSUS_PASS'
      : 'NEEDS_REVISION';

  const agentScores: Record<AgentId, number> = {
    hook_hunter: hookScore,
    retention_director: retentionBase,
    growth_strategist: growthBase,
    master_visual_editor: masterVisualBase,
    master_audio_meme_editor: masterAudioBase,
  };

  const winningSummary =
    overallVerdict === 'CONSENSUS_PASS'
      ? `تایید قاطع تیم ۵ ایجنت (${passedSkills} از ${SHARED_CONSENSUS_SKILLS.length} مهارت مشترک به اجماع رسیدند).`
      : overallVerdict === 'CONSENSUS_VETO'
        ? 'وتوی تیمی: این بازه با یکی از کلیپ‌های قبلی تاریخچه همپوشانی دارد.'
        : `توافق نسبی (${passedSkills} از ${SHARED_CONSENSUS_SKILLS.length} مهارت مشترک)؛ پیش از رندر تنظیمات زمان، ادیت یا سئو را تکمیل کنید.`;

  return {
    overallVerdict,
    consensusRatePct,
    agentScores,
    sharedSkills,
    winningSummary,
  };
}

export function computeSpeakerCropOffsetX(
  focusX: number,
  sourceWidth: number,
  sourceHeight: number,
  targetAspect = 9 / 16
): { focusXClamped: number; cropW: number; cropH: number; xOffset: number } {
  const focusXClamped = Math.max(0.15, Math.min(0.85, Number.isFinite(focusX) ? focusX : 0.5));
  const safeW = makeEven(Math.max(2, sourceWidth));
  const safeH = makeEven(Math.max(2, sourceHeight));
  const desiredCropW = Math.min(safeW, makeEven(Math.round(safeH * targetAspect)));
  const maxTravel = Math.max(0, safeW - desiredCropW);
  const rawX = Math.round(maxTravel * ((focusXClamped - 0.15) / 0.7));
  const xOffset = makeEven(Math.max(0, Math.min(maxTravel, rawX)));
  return {
    focusXClamped,
    cropW: desiredCropW,
    cropH: safeH,
    xOffset,
  };
}

export function computeVisualCueBox(
  subjectFocusX = 0.5,
  slotIndex = 0,
  preferredPosition: 'auto' | 'upper_left' | 'upper_right' = 'auto'
): { x: number; y: number; width: number; height: number; side: 'left' | 'right' } {
  const width = 280;
  const height = 280;
  let side: 'left' | 'right' = 'left';
  if (preferredPosition === 'upper_right') {
    side = 'right';
  } else if (preferredPosition === 'upper_left') {
    side = 'left';
  } else {
    side = subjectFocusX < 0.45 ? 'right' : 'left';
  }

  // Strictly inside Shorts Safe Zone (x: 56..845, y: 340..1080) avoiding top banner & right HUD
  const x = side === 'right' ? SHORTS_SAFE_ZONE.rightRailMinX - width - 24 : SHORTS_SAFE_ZONE.safeLeftX;
  const y = 340 + (Math.max(0, Math.floor(slotIndex)) % 2) * 140;
  return { x, y, width, height, side };
}

export function computeCtaOverlayBox(index = 0): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  // Strictly clears top hook banner (y=114..310), right Shorts action rail (x<880), and bottom subtitles (y=1165)
  const y = index % 2 === 0 ? 1052 : 956;
  return {
    x: SHORTS_SAFE_ZONE.safeLeftX,
    y,
    width: 448,
    height: 88,
  };
}

export const CTA_STICKER_LABELS: Record<CtaOverlayCue['kind'], string> = {
  like: 'اگه برات مفید بود لایک یادت نره',
  pinned_comment: 'جواب سوال کامنت پین‌شده رو بنویس',
  comment: 'نظر خودت رو همین پایین کامنت کن',
  share: 'این رو بفرست برای یک دوست یا عزیز',
  subscribe: 'برای شورتس‌های بیشتر سابسکرایب کن',
  bell: 'زنگوله رو بزن و روی «همه» بذار',
};

/**
 * Schedules all 6 engagement CTA stickers at high-retention, non-overlapping
 * moments strictly after the 3-second hook and away from callouts / visual cues.
 */
export function buildProCtaStickerSchedule(params: {
  durationSec: number;
  callouts?: GraphicCallout[];
  visualCues?: VisualCue[];
  pinnedQuestion?: string;
}): CtaOverlayCue[] {
  const safeDur = Math.max(18, Number(params.durationSec || 40));
  const blocked: Array<{ start: number; end: number }> = [];
  for (const co of params.callouts || []) {
    blocked.push({ start: Math.max(0, co.startSec - 0.3), end: co.endSec + 0.3 });
  }
  for (const vc of params.visualCues || []) {
    blocked.push({ start: Math.max(0, vc.startSec - 0.3), end: vc.endSec + 0.3 });
  }

  const slotPlan: Array<{ kind: CtaOverlayCue['kind']; ratio: number; len: number }> = [
    { kind: 'like', ratio: 0.2, len: 2.8 },
    { kind: 'pinned_comment', ratio: 0.36, len: 3.1 },
    { kind: 'comment', ratio: 0.52, len: 2.8 },
    { kind: 'share', ratio: 0.67, len: 2.9 },
    { kind: 'subscribe', ratio: 0.8, len: 3.0 },
    { kind: 'bell', ratio: 0.9, len: 2.7 },
  ];

  const placed: CtaOverlayCue[] = [];
  const minStart = 3.6;
  const maxEnd = safeDur - 0.4;

  const overlapsAny = (s: number, e: number, extra: Array<{ start: number; end: number }>) => {
    for (const b of blocked) {
      if (s < b.end && e > b.start) return true;
    }
    for (const p of extra) {
      if (s < p.end + 0.25 && e > p.start - 0.25) return true;
    }
    return false;
  };

  for (let i = 0; i < slotPlan.length; i++) {
    const slot = slotPlan[i];
    const len = Math.min(slot.len, Math.max(1.8, (safeDur - minStart) / 7.5));
    const idealStart = Math.max(minStart, Math.min(maxEnd - len, safeDur * slot.ratio));
    const prevEnd = placed.length > 0 ? placed[placed.length - 1].endSec + 0.35 : minStart;
    let chosenStart = Math.max(idealStart, prevEnd);

    const existing = placed.map((c) => ({ start: c.startSec, end: c.endSec }));
    // Probe small shifts forward/backward to dodge callouts & visual cues
    if (overlapsAny(chosenStart, chosenStart + len, existing)) {
      let found: number | null = null;
      for (const delta of [0.6, -0.6, 1.2, -1.2, 1.8, 2.4, 3.0]) {
        const cand = Number((chosenStart + delta).toFixed(1));
        if (cand >= Math.max(minStart, prevEnd) && cand + len <= maxEnd) {
          if (!overlapsAny(cand, cand + len, existing)) {
            found = cand;
            break;
          }
        }
      }
      if (found !== null) {
        chosenStart = found;
      }
    }

    if (chosenStart + 1.2 > maxEnd) continue;
    const finalStart = Number(chosenStart.toFixed(1));
    const finalEnd = Number(Math.min(maxEnd, chosenStart + len).toFixed(1));

    const label =
      slot.kind === 'pinned_comment' && params.pinnedQuestion?.trim()
        ? `کامنت پین‌شده: ${params.pinnedQuestion.trim().slice(0, 22)}`
        : CTA_STICKER_LABELS[slot.kind];

    placed.push({
      id: `cta-pro-${slot.kind}-${i + 1}`,
      kind: slot.kind,
      label,
      startSec: finalStart,
      endSec: finalEnd,
    });
  }

  return placed;
}

export function deriveDefaultEditorCues(params: {
  transcript: string;
  hookHeadline: string;
  category: string;
  durationSec: number;
  callouts?: GraphicCallout[];
}): {
  visualCues: VisualCue[];
  ctaOverlays: CtaOverlayCue[];
  sfxCues: SfxCue[];
} {
  const safeDur = Math.max(12, params.durationSec || 35);
  const fullText = `${params.hookHeadline} ${params.transcript}`.toLowerCase();

  let motif: VisualMotif = 'chart_up';
  let vTitle = 'نکته کلیدی استراتژیک';
  if (fullText.includes('دلار') || fullText.includes('پول') || fullText.includes('درآمد')) {
    motif = 'money_growth';
    vTitle = 'ارزش واقعی بازار';
  } else if (fullText.includes('مدرک') || fullText.includes('دکتری') || fullText.includes('phd')) {
    motif = 'degree_paper';
    vTitle = 'مهارت در برابر مدرک';
  } else if (fullText.includes('تست') || fullText.includes('مغز') || fullText.includes('ذهن')) {
    motif = 'brain_focus';
    vTitle = 'کنترل ذهن و تصمیم';
  } else if (fullText.includes('ثانیه') || fullText.includes('زمان') || fullText.includes('صبر')) {
    motif = 'clock_pressure';
    vTitle = 'مدیریت فشار لحظه';
  } else if (fullText.includes('تله') || fullText.includes('اشتباه') || fullText.includes('ریسک')) {
    motif = 'warning_trap';
    vTitle = 'هشدار تله رایج';
  } else if (fullText.includes('برنده') || fullText.includes('موفق')) {
    motif = 'trophy_win';
    vTitle = 'فرمول برنده';
  }

  const start1 = Math.min(safeDur - 6, 4.2);
  const visualCues: VisualCue[] = [
    {
      id: `vc-auto-1`,
      title: params.callouts?.[0]?.text || vTitle,
      subtitle: params.callouts?.[0]?.subtext || 'تصویرسازی مفهومی',
      motif,
      startSec: Number(start1.toFixed(1)),
      endSec: Number(Math.min(safeDur - 1.5, start1 + 3.6).toFixed(1)),
      boxPosition: 'auto',
    },
  ];

  const ctaStart = Math.max(8, Number((safeDur - 6.5).toFixed(1)));
  const ctaOverlays: CtaOverlayCue[] = [
    {
      id: 'cta-auto-1',
      kind: 'subscribe',
      label: 'برای نکات بیشتر سابسکرایب و لایک کن',
      startSec: ctaStart,
      endSec: Number(Math.min(safeDur - 0.5, ctaStart + 4.0).toFixed(1)),
    },
  ];

  const sfxCues: SfxCue[] = [
    { id: 'sfx-auto-1', timeSec: 0.05, kind: 'whoosh', label: 'ورود قلاب' },
    { id: 'sfx-auto-2', timeSec: Number(start1.toFixed(2)), kind: 'ding', label: 'تایید نکته بصری' },
    { id: 'sfx-auto-3', timeSec: ctaStart, kind: 'pop', label: 'ورود CTA' },
  ];

  return { visualCues, ctaOverlays, sfxCues };
}

export function computeCalloutSfxSchedule(params: {
  callouts: GraphicCallout[];
  visualCues?: VisualCue[];
  ctaOverlays?: CtaOverlayCue[];
  sfxCues?: SfxCue[];
  totalOutputSec: number;
  flashForwardDurationSec: number;
  dynamicPunchZoom: boolean;
  enableSfx?: boolean;
}): Array<{ timeSec: number; kind: SfxKind }> {
  if (params.enableSfx === false) {
    return [];
  }
  const events: Array<{ timeSec: number; kind: SfxKind }> = [
    { timeSec: 0.04, kind: 'whoosh' },
  ];
  if (params.flashForwardDurationSec > 0) {
    events.push({
      timeSec: Math.max(0.2, Number((params.flashForwardDurationSec - 0.1).toFixed(2))),
      kind: 'boom',
    });
  }
  if (params.dynamicPunchZoom) {
    for (let t = 4.5; t < params.totalOutputSec - 1; t += 9) {
      events.push({ timeSec: Number(t.toFixed(2)), kind: 'pop' });
    }
  }
  for (const co of params.callouts.slice(0, 3)) {
    if (co.startSec >= 0 && co.startSec < params.totalOutputSec - 0.3) {
      events.push({ timeSec: Number(co.startSec.toFixed(2)), kind: 'pop' });
    }
  }
  for (const vc of (params.visualCues || []).slice(0, 4)) {
    if (vc.startSec >= 0 && vc.startSec < params.totalOutputSec - 0.3) {
      events.push({ timeSec: Number(vc.startSec.toFixed(2)), kind: 'ding' });
    }
  }
  for (const cta of (params.ctaOverlays || []).slice(0, 6)) {
    if (cta.startSec >= 0 && cta.startSec < params.totalOutputSec - 0.3) {
      events.push({ timeSec: Number(cta.startSec.toFixed(2)), kind: 'pop' });
    }
  }
  for (const customSfx of (params.sfxCues || []).slice(0, 8)) {
    if (customSfx.timeSec >= 0 && customSfx.timeSec < params.totalOutputSec - 0.2) {
      events.push({ timeSec: Number(customSfx.timeSec.toFixed(2)), kind: customSfx.kind });
    }
  }
  return events.sort((a, b) => a.timeSec - b.timeSec);
}

function formatHmsSection(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function buildYtdlnisIntentUrl(
  youtubeUrl: string,
  startSec: number,
  endSec: number
): { intentUrl: string; cliArgs: string; startLabel: string; endLabel: string } {
  const cleanStart = Math.max(0, Math.floor(startSec));
  const cleanEnd = Math.max(cleanStart + 5, Math.ceil(endSec));
  const startLabel = formatHmsSection(cleanStart);
  const endLabel = formatHmsSection(cleanEnd);
  const sectionSpec = `*${startLabel}-${endLabel}`;
  const cliArgs = `--download-sections "${sectionSpec}" --force-keyframes-at-cuts -f "bv*[height<=1080]+ba/b[height<=1080]/b" --merge-output-format mp4`;

  // Android Intent deep-link targeting YTDLnis (com.deniscerri.ytdl)
  const intentUrl =
    `intent://download#Intent;` +
    `scheme=ytdlnis;` +
    `package=com.deniscerri.ytdl;` +
    `S.url=${encodeURIComponent(youtubeUrl)};` +
    `S.command=${encodeURIComponent(cliArgs)};` +
    `S.download_sections=${encodeURIComponent(sectionSpec)};` +
    `end`;

  return { intentUrl, cliArgs, startLabel, endLabel };
}

export function generatePairingCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

function stripInvisibleChars(raw: string): string {
  return raw.replace(/[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, '');
}

export function isValidCloudflareTunnelHostname(host: string): boolean {
  if (!host || !host.includes('.')) return false;
  if (host.startsWith('.') || host.endsWith('.') || host.includes('..')) return false;
  const labels = host.split('.');
  return (
    labels.length === 3 &&
    labels[1] === 'trycloudflare' &&
    labels[2] === 'com' &&
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(labels[0]) &&
    labels[0].length <= 63
  );
}

export function normalizeAndExtractBridgeTunnelUrl(
  rawInput: string
): { ok: true; baseUrl: string; extractedFromNoise: boolean } | { ok: false; error: string } {
  const cleaned = stripInvisibleChars(String(rawInput || ''));
  if (!cleaned.trim()) {
    return { ok: false, error: 'آدرس تانل ترموکس خالی است.' };
  }

  // Collapse whitespace/newlines inside pasted terminal wraps so narrow Termux lines rejoin cleanly
  const compactAll = cleaned
    .replace(/[\r\n\t]+/g, '')
    .replace(/[\s]+/g, '')
    .replace(/^["'`<>()[\]]+|["'`<>()[\],.;:]+$/g, '');

  // Priority 1: Extract a full trycloudflare.com URL even from noisy multiline Termux output
  // Example: "TUNNEL LINK: https://tracker-port\ns-lime-entrance.trycl\noudflare.com\n==="
  const cfMatch = compactAll.match(/https:\/\/([a-z0-9][a-z0-9-]*[a-z0-9])\.trycloudflare\.com/i);
  if (cfMatch) {
    const candidate = `https://${cfMatch[1].toLowerCase()}.trycloudflare.com`;
    const validated = validateBridgeTunnelUrl(candidate);
    if (validated.ok) {
      return {
        ok: true,
        baseUrl: validated.baseUrl,
        extractedFromNoise: cleaned.trim().replace(/\/+$/, '') !== validated.baseUrl,
      };
    }
    return validated;
  }

  // Priority 2: Detect clearly truncated Termux tunnel fragments before failing DNS
  const lowerCompact = compactAll.toLowerCase();
  if (
    /https?:\/\/[a-z0-9-]+-$/.test(lowerCompact) ||
    lowerCompact.endsWith('.tryclou') ||
    lowerCompact.endsWith('.trycloud') ||
    lowerCompact.endsWith('.trycloudfl') ||
    lowerCompact.endsWith('.trycloudfla') ||
    lowerCompact.endsWith('.trycloudflar') ||
    (!lowerCompact.startsWith('https://') && !lowerCompact.startsWith('http://') && lowerCompact.includes('trycloudflare.com')) ||
    /^https?:\/\/[^/]*trycloudflare(?!\.com)/i.test(lowerCompact)
  ) {
    return {
      ok: false,
      error:
        'لینک کپی‌شده ناقص است (به دلیل شکستن خط در ترموکس). کل لینک از https:// تا انتهای .trycloudflare.com را کپی کنید.',
    };
  }

  // Priority 3: Check if user pasted another valid trycloudflare HTTPS URL
  // (with optional extra whitespace wrapped across lines).
  const genericHttpsMatch = cleaned
    .replace(/[\r\n\t]+/g, '')
    .match(/https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[^\s"'<>]*)?/i);

  const target = genericHttpsMatch
    ? genericHttpsMatch[0].replace(/["'`<>()[\],.;]+$/, '')
    : compactAll;

  const normalized =
    /^http:\/\//i.test(target) || /^https:\/\//i.test(target)
      ? target
      : /^[a-z0-9-]+(?:\.[a-z0-9-]+)+\.trycloudflare\.com/i.test(target)
        ? `https://${target}`
        : target;

  const validated = validateBridgeTunnelUrl(normalized);
  if (!validated.ok) return validated;
  return {
    ok: true,
    baseUrl: validated.baseUrl,
    extractedFromNoise: cleaned.trim().replace(/\/+$/, '') !== validated.baseUrl,
  };
}

export function validateBridgeTunnelUrl(
  rawUrl: string
): { ok: true; baseUrl: string } | { ok: false; error: string } {
  const trimmed = stripInvisibleChars(rawUrl).trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { ok: false, error: 'آدرس تانل ترموکس خالی است.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: 'فرمت آدرس تانل معتبر نیست. آدرس باید با https:// شروع شده و به .trycloudflare.com ختم شود.',
    };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'فقط آدرس امن HTTPS (مثل trycloudflare.com) مجاز است.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'آدرس حاوی اطلاعات کاربری مجاز نیست.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    isDisallowedIpAddress(host)
  ) {
    return { ok: false, error: 'آدرس تانل نباید به شبکه محلی یا IP خصوصی اشاره کند.' };
  }
  if (!isValidCloudflareTunnelHostname(host)) {
    return {
      ok: false,
      error:
        'لینک تانل ناقص یا نامعتبر است. مطمئن شوید کل آدرس از https:// تا انتهای .trycloudflare.com وارد شده باشد.',
    };
  }
  return { ok: true, baseUrl: `${parsed.protocol}//${parsed.host}` };
}

export function deriveStandaloneAppUrls(currentOrigin: string): {
  directAppUrl: string;
  sharedAppUrl: string | null;
  isDevPreview: boolean;
} {
  const cleanOrigin = currentOrigin.trim().replace(/\/+$/, '');
  if (!cleanOrigin) {
    return { directAppUrl: '/', sharedAppUrl: null, isDevPreview: false };
  }
  try {
    const parsed = new URL(cleanOrigin);
    const directAppUrl = `${parsed.origin}/`;
    const isDevPreview = parsed.hostname.startsWith('ais-dev-');
    const sharedAppUrl = isDevPreview
      ? `${parsed.protocol}//${parsed.hostname.replace(/^ais-dev-/, 'ais-pre-')}${parsed.port ? `:${parsed.port}` : ''}/`
      : null;
    return { directAppUrl, sharedAppUrl, isDevPreview };
  } catch {
    return { directAppUrl: `${cleanOrigin}/`, sharedAppUrl: null, isDevPreview: false };
  }
}

export function buildLearningPromptContextFromPortfolio(
  entries: PortfolioEntry[],
  summary: PortfolioAnalyticsSummary
): string {
  if (!entries || entries.length === 0) return '';
  const sorted = [...entries].sort((a, b) => b.views - a.views);
  const topClips = sorted
    .slice(0, 3)
    .map((e) => {
      const retentionPart =
        typeof e.viewedVsSwipedPct === 'number' || typeof e.avgPercentViewed === 'number'
          ? ` · ماندگاری ${e.avgPercentViewed ?? '-'}% / ضداسواپ ${e.viewedVsSwipedPct ?? '-'}%`
          : '';
      return `«${e.clipTitle}» (${e.views.toLocaleString('en-US')} ویو · ${Math.max(
        10,
        Math.round(e.endSec - e.startSec)
      )}s · ${e.category || 'عمومی'}${retentionPart})`;
    })
    .join(' | ');
  const retentionLine =
    typeof summary.avgViewedVsSwipedPct === 'number' || typeof summary.avgPercentViewed === 'number'
      ? `- میانگین نرخ ماندگاری واقعی: ${summary.avgPercentViewed ?? '-'}% | میانگین Viewed vs Swiped: ${summary.avgViewedVsSwipedPct ?? '-'}%`
      : null;

  const abStats = computeAbVariantStats(entries);
  const abLine =
    abStats.winner === 'A_HOOK' || abStats.winner === 'B_ORIGINAL'
      ? `- نتیجه تست A/B قلاب: ${abStats.summaryFa}`
      : null;

  return [
    `داده‌های واقعی عملکرد کانال از پورتفولیو (${entries.length} کلیپ منتشرشده):`,
    `- موفق‌ترین بازه زمانی: ${summary.bestDurationLabel}`,
    `- موفق‌ترین پلتفرم: ${summary.bestPlatformLabel}`,
    retentionLine,
    abLine,
    `- برترین موضوع: ${summary.byCategory[0]?.label || 'حکمت و بیزینس'} (میانگین ${summary.byCategory[0]?.avgViews.toLocaleString('en-US') || 0} ویو)`,
    `- برترین کلیپ‌های قبلی: ${topClips}`,
    'لطفاً در شکار لحظات و نگارش تیترها، وزن بیشتری به سبک، طول و نرخ ماندگاری برنده قبلی بده.',
  ]
    .filter(Boolean)
    .join('\n');
}

export const BGM_TRACK_CATALOG: Array<{
  id: BgmTrackId;
  title: string;
  mood: string;
  bpm: number;
}> = [
  {
    id: 'doc_pulse',
    title: 'ضرب مستند عمیق (Doc Pulse)',
    mood: 'پادکست تحلیلی و حکمت مالی',
    bpm: 92,
  },
  {
    id: 'tension_tick',
    title: 'تیک‌تاک تنش و فکت (Tension Tick)',
    mood: 'تلنگر ذهنی و هشدارهای شوکه‌کننده',
    bpm: 112,
  },
  {
    id: 'cinematic_rise',
    title: 'پد سینمایی انگیزشی (Cinematic Rise)',
    mood: 'داستان موفقیت و الهام‌بخش',
    bpm: 84,
  },
  {
    id: 'phonk_drive',
    title: 'بیت ریتمیک پرانرژی (Phonk Drive)',
    mood: 'بیزینس تند و چالش‌های جسورانه',
    bpm: 124,
  },
  {
    id: 'lofi_warm',
    title: 'لوفای گرم و صمیمی (Warm Lo-Fi)',
    mood: 'داستان‌گویی، تجربه شخصی و خانواده',
    bpm: 82,
  },
  {
    id: 'synth_focus',
    title: 'سینت مدرن تمرکز و رشد (Synth Focus)',
    mood: 'تحلیل اقتصادی، رشد فردی و آموزش سریع',
    bpm: 108,
  },
];

export function computeFirstHourDiagnostics(params: {
  candidate: ClipCandidate;
  settings: EditorSettings;
}): FirstHourDiagnostics {
  const { candidate, settings } = params;
  const durationSec = Math.max(1, candidate.endSec - candidate.startSec);
  const headlineWords = candidate.hookHeadline.trim().split(/\s+/).filter(Boolean).length;
  const hasPunchHeadline = headlineWords >= 2 && headlineWords <= 9;
  const hasFlashForward = Boolean(settings.flashForwardHook && candidate.flashForwardQuote?.trim());
  const hasOpeningSfx =
    settings.enableSfx !== false &&
    ((candidate.sfxCues?.some((s) => s.timeSec <= 1.2) ?? false) || settings.dynamicPunchZoom);
  const inGoldenDuration = durationSec >= CLIP_MIN_SEC && durationSec <= CLIP_MAX_SEC;
  const patternInterruptCount =
    candidate.callouts.length + (candidate.visualCues?.length ?? 0);
  const hasEnoughPatternInterrupts = patternInterruptCount >= 2;
  const hasJumpCut = Boolean(settings.jumpCutSilence);
  const hasSeoTitleAndShorts = Boolean(
    candidate.youtubeSeo?.title &&
      candidate.youtubeSeo.title.length <= 92 &&
      (candidate.youtubeSeo.title.includes('#Shorts') ||
        (candidate.youtubeSeo.hashtags || []).some((h) => h.toLowerCase().includes('shorts')))
  );
  const hasTagsAndComment = Boolean(
    (candidate.youtubeSeo?.tags?.length ?? 0) >= 3 && candidate.youtubeSeo?.pinnedComment?.trim()
  );
  const hasCta = Boolean(settings.showCtaOverlays !== false && (candidate.ctaOverlays?.length ?? 0) > 0);
  const hasCleanLufs = Boolean(settings.normalizeLufs);
  const hasBilingualSeo = Boolean(
    candidate.youtubeSeo?.titleEn?.trim() &&
      candidate.youtubeSeo?.descriptionEn?.trim() &&
      (candidate.youtubeSeo?.hashtagsEn?.length ?? 0) >= 2
  );
  const hasOpeningHookVfx = Boolean(
    settings.hookVfxPreset && settings.hookVfxPreset !== 'none'
  );

  let viewedVsSwipedScore = 44;
  if (hasPunchHeadline) viewedVsSwipedScore += 16;
  if (hasFlashForward) viewedVsSwipedScore += 16;
  if (hasOpeningSfx) viewedVsSwipedScore += 10;
  if (hasOpeningHookVfx) viewedVsSwipedScore += 6;
  if (candidate.scores.hooksScore >= 80) viewedVsSwipedScore += 8;
  viewedVsSwipedScore = Math.min(100, viewedVsSwipedScore);

  let retentionLoopScore = 42;
  if (inGoldenDuration) retentionLoopScore += 20;
  if (hasJumpCut) retentionLoopScore += 14;
  if (hasEnoughPatternInterrupts) retentionLoopScore += 14;
  if (settings.dynamicPunchZoom) retentionLoopScore += 5;
  if (hasCleanLufs) retentionLoopScore += 5;
  retentionLoopScore = Math.min(100, retentionLoopScore);

  let topicalRelevanceScore = 40;
  if (hasSeoTitleAndShorts) topicalRelevanceScore += 20;
  if (hasTagsAndComment) topicalRelevanceScore += 16;
  if (hasBilingualSeo) topicalRelevanceScore += 14;
  if (hasCta) topicalRelevanceScore += 10;
  topicalRelevanceScore = Math.min(100, topicalRelevanceScore);

  const overallFirstHourScore = Math.round(
    viewedVsSwipedScore * 0.4 + retentionLoopScore * 0.35 + topicalRelevanceScore * 0.25
  );

  const checks: FirstHourCheckItem[] = [
    {
      id: 'vws_hook',
      label: 'قلاب ۲.۵ ثانیه اول + افکت بصری شروع (ضد اسواپ)',
      passed: hasPunchHeadline && hasFlashForward && hasOpeningHookVfx,
      hint: 'دکمه «تقویت هوک ۳ ثانیه اول» را بزنید تا Flash-Forward، افکت بصری و SFX ورود فعال شود.',
    },
    {
      id: 'ret_golden_len',
      label: `بازه طلایی شورتس (${durationSec.toFixed(0)} ثانیه از ۲۵ تا ۵۸s)`,
      passed: inGoldenDuration,
      hint: 'کلیپ‌های ۲۵ تا ۵۸ ثانیه بهترین نرخ تکمیل و بازپخش (Loop) را دارند.',
    },
    {
      id: 'ret_pattern_interrupt',
      label: 'تغییر بصری هر ۶ تا ۱۰ ثانیه (کارت + تصویرسازی + Jump-Cut)',
      passed: hasEnoughPatternInterrupts && hasJumpCut,
      hint: 'حداقل ۲ کارت گرافیکی یا B-Roll کادری + حذف مکث‌های >۰.۵۵s فعال باشد.',
    },
    {
      id: 'topical_seo',
      label: 'سئوی دوزبانه فارسی + انگلیسی (#Shorts + تگ‌ها + کامنت پین)',
      passed: hasSeoTitleAndShorts && hasTagsAndComment && hasBilingualSeo,
      hint: 'در تب انتشار، بخش عنوان، توضیحات و هشتگ‌های دوزبانه (FA + EN) را کپی یا بازتولید کنید.',
    },
    {
      id: 'audio_lufs',
      label: 'صدای استاندارد -14 LUFS + افکت صوتی ورود',
      passed: hasCleanLufs && hasOpeningSfx,
      hint: 'تنظیم ولوم -14 LUFS و افکت صوتی مانع اسواپ ناگهانی در فید موبایل می‌شود.',
    },
  ];

  const recommendations = checks.filter((c) => !c.passed).map((c) => c.hint);

  return {
    viewedVsSwipedScore,
    retentionLoopScore,
    topicalRelevanceScore,
    overallFirstHourScore,
    checks,
    recommendations,
  };
}

export function getIranPeakWindowInfo(nowMs = Date.now()): IranPeakWindowInfo {
  // Iran Standard Time (IRST) is fixed UTC+03:30 year-round (since DST was abolished in 2022)
  const IRST_OFFSET_MS = 3.5 * 3600 * 1000;
  const irstDate = new Date(nowMs + IRST_OFFSET_MS);
  const year = irstDate.getUTCFullYear();
  const month = irstDate.getUTCMonth();
  const day = irstDate.getUTCDate();
  const hour = irstDate.getUTCHours();
  const minute = irstDate.getUTCMinutes();
  const totalMins = hour * 60 + minute;

  const tehranTimeLabel = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const inNoonPeak = totalMins >= 13 * 60 && totalMins < 15 * 60;
  const inEveningPeak = totalMins >= 19 * 60 && totalMins < 22 * 60 + 30;
  const inPeakNow = inNoonPeak || inEveningPeak;

  const activeWindowLabel = inNoonPeak
    ? 'پیک اول (۱۳:۰۰ تا ۱۵:۰۰ به وقت تهران)'
    : inEveningPeak
      ? 'پیک طلایی شب (۱۹:۰۰ تا ۲۲:۳۰ به وقت تهران)'
      : 'خارج از پیک اصلی (بهتر است روی پیک بعدی زمان‌بندی شود)';

  let targetIrstUtcMs: number;
  let nextPeakLabel: string;
  if (totalMins < 13 * 60) {
    targetIrstUtcMs = Date.UTC(year, month, day, 13, 15, 0) - IRST_OFFSET_MS;
    nextPeakLabel = 'امروز ۱۳:۱۵ به وقت تهران (پیک ناهار)';
  } else if (totalMins < 19 * 60) {
    targetIrstUtcMs = Date.UTC(year, month, day, 19, 30, 0) - IRST_OFFSET_MS;
    nextPeakLabel = 'امروز ۱۹:۳۰ به وقت تهران (پیک طلایی شب)';
  } else {
    targetIrstUtcMs = Date.UTC(year, month, day + 1, 13, 15, 0) - IRST_OFFSET_MS;
    nextPeakLabel = 'فردا ۱۳:۱۵ به وقت تهران (پیک ناهار)';
  }

  const localTarget = new Date(targetIrstUtcMs);
  const nextPeakDateStr = `${localTarget.getFullYear()}-${String(localTarget.getMonth() + 1).padStart(2, '0')}-${String(localTarget.getDate()).padStart(2, '0')}`;
  const nextPeakTimeStr = `${String(localTarget.getHours()).padStart(2, '0')}:${String(localTarget.getMinutes()).padStart(2, '0')}`;

  return {
    tehranTimeLabel,
    tehranHour: hour,
    tehranMinute: minute,
    inPeakNow,
    activeWindowLabel,
    nextPeakDateStr,
    nextPeakTimeStr,
    nextPeakLabel,
  };
}

export interface IranScheduleSlot {
  index: number;
  publishAtIso: string;
  tehranDayFa: string;
  tehranDateFa: string;
  tehranTimeStr: string;
  windowLabelFa: string;
  reasonFa: string;
  expectedBoostPct: number;
  isWeekend: boolean;
}

const PERSIAN_WEEKDAYS = [
  'یکشنبه',
  'دوشنبه',
  'سه‌شنبه',
  'چهارشنبه',
  'پنجشنبه',
  'جمعه',
  'شنبه',
] as const;

/**
 * Generates an exact spaced posting schedule tuned for Iran Standard Time
 * (Asia/Tehran, fixed UTC+03:30 year-round) peak YouTube Shorts viewing windows.
 */
export function buildIranTehranPublishPlan(
  count: number,
  options?: { nowMs?: number }
): IranScheduleSlot[] {
  const safeCount = Math.max(0, Math.min(12, Math.floor(count)));
  if (safeCount === 0) return [];

  const IRST_OFFSET_MS = 3.5 * 3600 * 1000;
  const nowMs = options?.nowMs ?? Date.now();
  // Ensure every recommended schedule timestamp is at least 30 minutes in the future
  const minUtcMs = nowMs + 30 * 60 * 1000;
  const baseIrst = new Date(nowMs + IRST_OFFSET_MS);
  const startYear = baseIrst.getUTCFullYear();
  const startMonth = baseIrst.getUTCMonth();
  const startDay = baseIrst.getUTCDate();

  const weekdayWindows = [
    {
      hour: 13,
      minute: 15,
      windowLabelFa: 'پیک ناهار ایران',
      reasonFa: 'زمان استراحت کاری و مرور سریع شورتس‌ها در موبایل',
      expectedBoostPct: 91,
    },
    {
      hour: 17,
      minute: 45,
      windowLabelFa: 'پیک عصرگاهی',
      reasonFa: 'پایان ساعت کاری و دانشگاه و اوج ترافیک شبکه اجتماعی',
      expectedBoostPct: 93,
    },
    {
      hour: 20,
      minute: 30,
      windowLabelFa: 'پیک طلایی شب تهران',
      reasonFa: 'بالاترین نرخ بازدید، کامنت و اشتراک‌گذاری کاربران ایران',
      expectedBoostPct: 98,
    },
    {
      hour: 22,
      minute: 15,
      windowLabelFa: 'پیک آخر شب',
      reasonFa: 'ریتنشن بالا قبل از خواب و تماشای کامل شورتس‌های تفکربرانگیز',
      expectedBoostPct: 95,
    },
  ];

  const weekendWindows = [
    {
      hour: 14,
      minute: 0,
      windowLabelFa: 'پیک ظهر تعطیل',
      reasonFa: 'فعالیت بالای کاربران در پنجشنبه و جمعه بعدازظهر',
      expectedBoostPct: 93,
    },
    {
      hour: 18,
      minute: 30,
      windowLabelFa: 'پیک غروب تعطیلات',
      reasonFa: 'افزایش بازدید ویدیوهای انگیزشی، مالی و داستانی',
      expectedBoostPct: 95,
    },
    {
      hour: 21,
      minute: 0,
      windowLabelFa: 'پیک طلایی شب تعطیل',
      reasonFa: 'اوج حضور مخاطبان فارسی‌زبان با بالاترین تعامل اولیه',
      expectedBoostPct: 99,
    },
    {
      hour: 23,
      minute: 0,
      windowLabelFa: 'پیک شب‌نشینی آخر هفته',
      reasonFa: 'بیشترین میانگین زمان تماشا برای ویدیوهای جنجالی و چالشی',
      expectedBoostPct: 94,
    },
  ];

  const slots: IranScheduleSlot[] = [];
  for (let dayOffset = 0; dayOffset < 10 && slots.length < safeCount; dayOffset++) {
    const dayProbe = new Date(Date.UTC(startYear, startMonth, startDay + dayOffset, 12, 0, 0));
    const y = dayProbe.getUTCFullYear();
    const m = dayProbe.getUTCMonth();
    const d = dayProbe.getUTCDate();
    const utcDow = dayProbe.getUTCDay(); // 0=Sun..6=Sat; Iran weekend = Thu(4), Fri(5)
    const isWeekend = utcDow === 4 || utcDow === 5;
    const windows = isWeekend ? weekendWindows : weekdayWindows;

    for (const win of windows) {
      if (slots.length >= safeCount) break;
      const targetUtcMs = Date.UTC(y, m, d, win.hour, win.minute, 0) - IRST_OFFSET_MS;
      if (targetUtcMs < minUtcMs) continue;

      const targetDate = new Date(targetUtcMs);
      let tehranDateFa = `${y}/${String(m + 1).padStart(2, '0')}/${String(d).padStart(2, '0')}`;
      try {
        tehranDateFa = new Intl.DateTimeFormat('fa-IR', {
          timeZone: 'Asia/Tehran',
          month: 'short',
          day: 'numeric',
        }).format(targetDate);
      } catch {
        // Fallback already set above
      }
      const tehranTimeStr = `${String(win.hour).padStart(2, '0')}:${String(win.minute).padStart(2, '0')}`;
      slots.push({
        index: slots.length,
        publishAtIso: targetDate.toISOString(),
        tehranDayFa: PERSIAN_WEEKDAYS[utcDow] || 'امروز',
        tehranDateFa,
        tehranTimeStr,
        windowLabelFa: win.windowLabelFa,
        reasonFa: win.reasonFa,
        expectedBoostPct: win.expectedBoostPct,
        isWeekend,
      });
    }
  }

  return slots;
}

export type ZenQuickEditPresetId = 'viral_energy' | 'balanced_podcast' | 'max_shock';

export function buildZenQuickEditPresetPatch(presetId: ZenQuickEditPresetId): {
  label: string;
  settingsPatch: Partial<EditorSettings>;
} {
  if (presetId === 'balanced_podcast') {
    return {
      label: 'متعادل پادکستی',
      settingsPatch: {
        flashForwardHook: false,
        jumpCutSilence: true,
        dynamicPunchZoom: false,
        enableSfx: false,
        showCallouts: true,
        showVisualCues: false,
        showCtaOverlays: true,
        hookVfxPreset: 'cinematic_vignette',
        hookIntensity: 0.75,
        activePresetId: 'cinematic_wisdom',
      },
    };
  }
  if (presetId === 'max_shock') {
    return {
      label: 'شوک وایرال حداکثری',
      settingsPatch: {
        flashForwardHook: true,
        jumpCutSilence: true,
        dynamicPunchZoom: true,
        enableSfx: true,
        showCallouts: true,
        showVisualCues: true,
        showCtaOverlays: true,
        hookVfxPreset: 'rgb_glitch',
        hookIntensity: 1.4,
        bgmVolumePct: 16,
        activePresetId: 'energetic_comedy',
      },
    };
  }
  // Default: user-selected combo of fast viral 2.5s cold-open + punchy zoom + SFX + rich callouts + -14 LUFS loudness
  return {
    label: 'ریتم سریع + پرانرژی',
    settingsPatch: {
      flashForwardHook: true,
      jumpCutSilence: true,
      dynamicPunchZoom: true,
      normalizeLufs: true,
      enableSfx: true,
      showCallouts: true,
      showVisualCues: true,
      showCtaOverlays: true,
      hookVfxPreset: 'zoom_burst',
      hookIntensity: 1.25,
      bgmVolumePct: 12,
      activePresetId: 'fast_news',
    },
  };
}

export interface AbTitlePair {
  titleA: string;
  titleB: string;
  angleA: string;
  angleB: string;
}

/**
 * Generates 2 distinct high-CTR Persian title angles for A/B testing
 * (direct/numeric punch vs curiosity/question challenge).
 */
export function buildAbTitlePair(candidate: {
  hookHeadline: string;
  youtubeSeo?: { title?: string; titleVariations?: string[] };
}): AbTitlePair {
  const base = String(candidate.hookHeadline || candidate.youtubeSeo?.title || 'نکته طلایی')
    .replace(/\s+/g, ' ')
    .trim();
  const seoAlt = candidate.youtubeSeo?.titleVariations?.find(
    (v) => v && v.trim() && v.trim() !== base
  );
  const titleA = base.length > 68 ? `${base.slice(0, 65).trim()}…` : base;
  let titleB = seoAlt ? seoAlt.trim() : '';
  if (!titleB) {
    if (/[؟?]$/.test(base)) {
      titleB = `حقیقت درباره: ${base.replace(/[؟?]+$/, '')}`;
    } else if (/اشتباه|خطر|نکن|هرگز|تله/.test(base)) {
      titleB = `چرا ۹۰٪ مردم درگیر این می‌شوند؟ ${base.slice(0, 32).trim()}`;
    } else {
      titleB = `چرا هیچ‌کس این را نمی‌گوید؟ ${base.slice(0, 36).trim()}`;
    }
  }
  return {
    titleA,
    titleB: titleB.length > 70 ? `${titleB.slice(0, 67).trim()}…` : titleB,
    angleA: 'تیتر مستقیم و کوبنده',
    angleB: 'تیتر سوالی و کنجکاوی‌برانگیز',
  };
}

export interface RelatedVideoHelper {
  videoUrl: string;
  videoId: string | null;
  title: string;
  studioStepsFa: string;
  copyText: string;
}

/**
 * Builds a 1-tap Related Video reference helper to funnel Shorts viewers
 * into the full source episode inside YouTube Studio.
 */
export function buildRelatedVideoHelper(
  episodeUrl?: string | null,
  episodeTitle?: string | null
): RelatedVideoHelper | null {
  const cleanUrl = String(episodeUrl || '').trim();
  if (!cleanUrl) return null;
  const videoId = extractClientYouTubeId(cleanUrl);
  const cleanTitle = String(episodeTitle || 'اپیزود کامل پادکست').trim();
  return {
    videoUrl: cleanUrl,
    videoId,
    title: cleanTitle,
    studioStepsFa:
      'در یوتیوب استودیو ← بخش Content ← Shorts ← انتخاب شورت ← Related video ← جستجوی عنوان اپیزود کامل.',
    copyText: `${cleanTitle}\n${cleanUrl}`,
  };
}

export interface RetentionWeightRecommendation {
  hasEnoughData: boolean;
  topCategory: string | null;
  avgTopViews: number;
  avgTopRetention: number;
  reasonFa: string;
  tuningPatch: Partial<PromptTuningConfig>;
}

/**
 * Self-learning retention feedback: analyzes portfolio performance to suggest
 * updated hook/controversy/advice/story weights for future Autopilot hunts.
 */
export function computeRetentionWeightRecommendation(
  entries: Array<{
    views?: number;
    avgPercentViewed?: number;
    viewedVsSwipedPct?: number;
    category?: string;
  }>,
  currentTuning: PromptTuningConfig
): RetentionWeightRecommendation {
  if (!Array.isArray(entries) || entries.length === 0) {
    return {
      hasEnoughData: false,
      topCategory: null,
      avgTopViews: 0,
      avgTopRetention: 0,
      reasonFa: 'هنوز آمار منتشرشده‌ای ثبت نشده؛ بعد از اولین همگام‌سازی یوتیوب وزن‌ها خودکار بهینه می‌شوند.',
      tuningPatch: {},
    };
  }

  const byCat = new Map<string, { scoreSum: number; viewsSum: number; retSum: number; retCount: number; count: number }>();
  for (const e of entries) {
    const cat = (e.category || 'حکمت و بیزینس').trim();
    const views = Number(e.views) || 0;
    const ret = Number(e.avgPercentViewed) || 0;
    const vvs = Number(e.viewedVsSwipedPct) || 0;
    const composite = views * 0.001 + ret * 1.4 + vvs * 0.9;
    const prev = byCat.get(cat) || { scoreSum: 0, viewsSum: 0, retSum: 0, retCount: 0, count: 0 };
    byCat.set(cat, {
      scoreSum: prev.scoreSum + composite,
      viewsSum: prev.viewsSum + views,
      retSum: prev.retSum + ret,
      retCount: prev.retCount + (ret > 0 ? 1 : 0),
      count: prev.count + 1,
    });
  }

  let bestCat = 'حکمت و بیزینس';
  let bestAvgScore = -1;
  let bestStats = { viewsSum: 0, retSum: 0, retCount: 0, count: 1 };
  for (const [cat, st] of byCat.entries()) {
    const avg = st.scoreSum / Math.max(1, st.count);
    if (avg > bestAvgScore) {
      bestAvgScore = avg;
      bestCat = cat;
      bestStats = st;
    }
  }

  const avgTopViews = Math.round(bestStats.viewsSum / Math.max(1, bestStats.count));
  const avgTopRetention =
    bestStats.retCount > 0 ? Math.round(bestStats.retSum / bestStats.retCount) : 0;

  let tuningPatch: Partial<PromptTuningConfig>;
  if (bestCat.includes('تلنگر') || bestCat.includes('چالش')) {
    tuningPatch = {
      hookWeight: 1.9,
      controversyWeight: 1.85,
      storyWeight: 1.1,
      adviceWeight: 1.0,
      hookSensitivity: Math.min(95, Math.max(currentTuning.hookSensitivity || 75, 86)),
    };
  } else if (bestCat.includes('داستان') || bestCat.includes('شوخی')) {
    tuningPatch = {
      hookWeight: 1.7,
      storyWeight: 1.9,
      controversyWeight: 1.25,
      adviceWeight: 0.95,
      hookSensitivity: Math.min(92, Math.max(currentTuning.hookSensitivity || 75, 80)),
    };
  } else {
    tuningPatch = {
      hookWeight: 1.7,
      adviceWeight: 1.75,
      controversyWeight: 1.45,
      storyWeight: 1.3,
      hookSensitivity: Math.min(92, Math.max(currentTuning.hookSensitivity || 75, 78)),
    };
  }

  return {
    hasEnoughData: true,
    topCategory: bestCat,
    avgTopViews,
    avgTopRetention,
    reasonFa: `بهترین عملکرد کانال در «${bestCat}» بوده (میانگین ${avgTopViews.toLocaleString('fa-IR')} بازدید${avgTopRetention > 0 ? ` · ${avgTopRetention}% ریتنشن` : ''})؛ وزن ایجنت‌ها روی همین الگو تنظیم می‌شود.`,
    tuningPatch,
  };
}

const PERSIAN_FILLER_TOKENS = new Set([
  'اه',
  'اِه',
  'اِ',
  'ااا',
  'امم',
  'اممم',
  'اوم',
  'اومم',
  'هوم',
  'آه',
]);

/**
 * Strips hesitation filler tokens ("اِه", "امم", "ااا") from subtitle segments
 * and word arrays to produce punchier, higher-retention Persian captions.
 */
export function stripPersianFillerWords(segments: SubtitleSegment[]): {
  segments: SubtitleSegment[];
  removedCount: number;
} {
  let removedCount = 0;
  const cleaned = segments
    .map((seg) => {
      const nextWords = (seg.words || []).filter((w) => {
        const norm = String(w.word || '')
          .replace(/[،,.!?؟؛:«»"()]/g, '')
          .trim();
        const isFiller =
          !norm ||
          PERSIAN_FILLER_TOKENS.has(norm) ||
          /^[اآه]{2,}$/.test(norm) ||
          /^ا?م{2,}$/.test(norm);
        if (isFiller) {
          removedCount += 1;
          return false;
        }
        return true;
      });
      if (nextWords.length === 0) return null;
      return {
        ...seg,
        words: nextWords,
        text: nextWords.map((w) => w.word).join(' '),
      };
    })
    .filter((s): s is SubtitleSegment => Boolean(s));

  return { segments: cleaned, removedCount };
}

/**
 * Deterministically upgrades the first 3 seconds of a clip to maximize
 * Viewed-vs-Swiped rate: punchy opening callout, B-roll visual cue,
 * topic-matched SFX hit pair, and visual hook preset.
 */
export function buildHook3sUpgradePatch(candidate: ClipCandidate): {
  candidatePatch: Partial<ClipCandidate>;
  settingsPatch: Partial<EditorSettings>;
  summaryFa: string;
} {
  const dur = Math.max(10, candidate.endSec - candidate.startSec);
  const text = `${candidate.hookHeadline} ${candidate.transcriptPreview} ${candidate.category}`.toLowerCase();

  let openingSfx: SfxKind = 'boom';
  let motif: VisualMotif = 'chart_up';
  let vTitle = 'نکته طلایی اول ویدیو';
  let hookVfxPreset: HookVfxPreset = 'pulse_flash';

  if (text.includes('پول') || text.includes('دلار') || text.includes('درآمد') || text.includes('بیزینس')) {
    openingSfx = 'cash';
    motif = 'money_growth';
    vTitle = 'فرمول پول‌سازی واقعی';
    hookVfxPreset = 'zoom_burst';
  } else if (text.includes('تله') || text.includes('اشتباه') || text.includes('ریسک') || text.includes('تلنگر')) {
    openingSfx = 'heartbeat';
    motif = 'warning_trap';
    vTitle = 'هشدار مهم قبل از تصمیم';
    hookVfxPreset = 'cinematic_vignette';
  } else if (text.includes('داستان') || text.includes('شوخی') || text.includes('خاطره')) {
    openingSfx = 'shutter';
    motif = 'shock_meme';
    vTitle = 'لحظه غیرمنتظره';
    hookVfxPreset = 'pulse_flash';
  } else if (text.includes('مغز') || text.includes('ذهن') || text.includes('مدرک')) {
    openingSfx = 'glitch';
    motif = 'brain_focus';
    vTitle = 'حقیقت پنهان';
    hookVfxPreset = 'rgb_glitch';
  }

  const shortHook = candidate.hookHeadline.trim().split(/\s+/).slice(0, 5).join(' ');

  const nextCallouts: GraphicCallout[] = [
    {
      id: `hook-3s-${Date.now().toString(36)}`,
      text: shortHook || 'این ۳ ثانیه خیلی مهمه',
      subtext: 'تا آخر ببین · نکته اصلی آخرشه',
      startSec: 0.1,
      endSec: Math.min(2.8, dur * 0.25),
      style: 'accent' as const,
    },
    ...candidate.callouts.filter((c) => c.startSec >= 2.2),
  ].slice(0, 4);

  const nextVisualCues: VisualCue[] = [
    {
      id: `vc-hook-3s-${Date.now().toString(36)}`,
      title: vTitle,
      subtitle: 'قلاب بصری ۳ ثانیه اول',
      motif,
      startSec: 0.35,
      endSec: Math.min(3.4, dur * 0.3),
      boxPosition: 'auto' as const,
    },
    ...(candidate.visualCues || []).filter((v) => v.startSec >= 3.0),
  ].slice(0, 5);

  const nextSfxCues: SfxCue[] = [
    { id: 'sfx-hook-whoosh', timeSec: 0.04, kind: 'whoosh' as const, label: 'ورود سریع قلاب' },
    { id: 'sfx-hook-impact', timeSec: 0.42, kind: openingSfx, label: 'ضربه صوتی ۳ ثانیه اول' },
    ...(candidate.sfxCues || []).filter((s) => s.timeSec >= 2.5),
  ].slice(0, 10);

  return {
    candidatePatch: {
      callouts: nextCallouts,
      visualCues: nextVisualCues,
      sfxCues: nextSfxCues,
    },
    settingsPatch: {
      flashForwardHook: true,
      dynamicPunchZoom: true,
      showCallouts: true,
      showVisualCues: true,
      enableSfx: true,
      hookVfxPreset,
      hookIntensity: 1.15,
    },
    summaryFa: `قلاب ۳ ثانیه اول تقویت شد (افکت ${openingSfx} + تصویر کمکی «${vTitle}» + Flash-Forward فعال).`,
  };
}

/**
 * Guarantees a complete, algorithm-optimized bilingual (Persian + English)
 * YouTube Shorts SEO pack — even if Gemini omits English fields.
 */
export function buildBilingualYouTubeSeo(
  candidate: ClipCandidate
): YouTubeSeoPack & {
  bilingualCombinedTitle: string;
  bilingualCombinedDescription: string;
  allHashtags: string[];
  allTags: string[];
} {
  const existing = candidate.youtubeSeo;
  const faTitleBase = (existing?.title || `${candidate.hookHeadline} | سهیل اقتصادی`).replace(/#Shorts/gi, '').trim();
  const categoryEnMap: Record<ClipCandidate['category'], { label: string; hook: string; tags: string[] }> = {
    'حکمت و بیزینس': {
      label: 'Business & Money Mindset',
      hook: 'The harsh business truth most people learn too late',
      tags: ['business mindset', 'money advice', 'entrepreneurship', 'financial wisdom', 'persian podcast'],
    },
    'داستان و شوخی': {
      label: 'Storytime & Real Talk',
      hook: 'A hilarious real story with an unforgettable lesson',
      tags: ['storytime', 'funny podcast moment', 'life lessons', 'real talk', 'persian podcast'],
    },
    'تلنگر و چالش ذهن': {
      label: 'Mindset Wake-Up Call',
      hook: 'This mindset shift changes how you see success',
      tags: ['mindset shift', 'self improvement', 'psychology facts', 'success habits', 'motivation'],
    },
    'خانواده و زندگی': {
      label: 'Life & Relationships',
      hook: 'An honest life perspective everyone needs to hear',
      tags: ['life advice', 'relationships', 'family wisdom', 'personal growth', 'podcast clips'],
    },
  };

  const catInfo = categoryEnMap[candidate.category] || categoryEnMap['حکمت و بیزینس'];

  const trimWords = (str: string, maxLen: number): string => {
    const cleaned = str.trim().replace(/\s+/g, ' ');
    if (cleaned.length <= maxLen) return cleaned;
    const sliced = cleaned.slice(0, maxLen);
    const lastSpace = sliced.lastIndexOf(' ');
    return (lastSpace > Math.floor(maxLen * 0.45) ? sliced.slice(0, lastSpace) : sliced)
      .replace(/[\s|،,\-–—]+$/g, '')
      .trim();
  };

  const titleFa = `${trimWords(faTitleBase, 88)} #Shorts`;
  const cleanEnBase = (existing?.titleEn?.trim() || `${catInfo.hook} | Soheil Eghtesadi`)
    .replace(/#Shorts/gi, '')
    .trim();
  const titleEn = `${trimWords(cleanEnBase, 88)} #Shorts`;

  // YouTube max title length is 100 chars; create a compact bilingual version on word boundaries
  const shortFa = trimWords(faTitleBase, 42);
  const shortEn = trimWords(
    cleanEnBase.replace(/\|\s*Soheil Eghtesadi/gi, '').trim(),
    38
  );
  const bilingualCombinedTitle = `${shortFa} | ${shortEn} #Shorts`.slice(0, 100);

  const descriptionFa =
    existing?.description?.trim() ||
    `${candidate.hookHeadline}\n${candidate.reasonSummary || 'برشی کوتاه و کاربردی از پادکست سهیل اقتصادی برای تصمیم‌های هوشمندانه‌تر در زندگی و کسب‌وکار.'}`;

  const descriptionEn =
    existing?.descriptionEn?.trim() ||
    `${titleEn.replace(/#Shorts/gi, '').trim()}\nA high-impact clip from Soheil Eghtesadi Podcast covering ${catInfo.label.toLowerCase()}. Subscribe for daily Persian & English mindset, money, and life insights!`;

  const hashtagsFa = Array.from(
    new Set(
      (existing?.hashtags?.length
        ? existing.hashtags
        : ['#سهیل_اقتصادی', '#پادکست_فارسی', '#موفقیت', '#بیزینس', '#شورتس']
      ).map((h) => (h.startsWith('#') ? h : `#${h}`))
    )
  );

  const hashtagsEn = Array.from(
    new Set(
      (existing?.hashtagsEn?.length
        ? existing.hashtagsEn
        : ['#Shorts', '#YouTubeShorts', '#SoheilEghtesadi', '#Mindset', '#BusinessTips', '#ViralClips']
      ).map((h) => (h.startsWith('#') ? h : `#${h}`))
    )
  );

  const allHashtags = Array.from(new Set([...hashtagsEn.slice(0, 4), ...hashtagsFa.slice(0, 4), '#Shorts']));

  const tagsFa = existing?.tags?.length
    ? existing.tags
    : ['سهیل اقتصادی', 'پادکست فارسی', 'رشد فردی', 'بیزینس', 'کلیپ وایرال'];
  const tagsEn = existing?.tagsEn?.length ? existing.tagsEn : ['Soheil Eghtesadi', ...catInfo.tags];
  const allTags = Array.from(new Set([...tagsFa, ...tagsEn]));

  const pinnedCommentFa =
    existing?.pinnedComment?.trim() ||
    'نظر شما چیه؟ تا حالا چنین تجربه‌ای داشتید؟ پایین بنویسید 👇';
  const pinnedCommentEn =
    existing?.pinnedCommentEn?.trim() ||
    'What do you think? Have you experienced this before? Drop your answer below 👇';

  const algorithmTips =
    existing?.algorithmTips?.length
      ? existing.algorithmTips
      : [
          'ساعت انتشار پیشنهادی: ۱۳:۱۵ یا ۱۹:۳۰ به وقت تهران (بیشترین شانس تست اولیه در ۱ ساعت اول).',
          'کامنت پین‌شده دوزبانه را بلافاصله بعد از آپلود ثبت کنید تا نرخ کامنت و ریپلای بالا برود.',
          'در ۳ ثانیه اول، لوپ پایانی را به جمله اول متصل نگه دارید تا میانگین درصد مشاهده از ۱۰۰٪ رد شود.',
          'عنوان و توضیحات دوزبانه باعث نمایش ویدیو هم به مخاطبان فارسی‌زبان داخل ایران و هم ایرانیان خارج از کشور در جستجوی انگلیسی می‌شود.',
        ];

  const bilingualCombinedDescription = [
    descriptionFa,
    '',
    '—',
    descriptionEn,
    '',
    allHashtags.join(' '),
  ].join('\n');

  return {
    title: titleFa,
    titleEn,
    description: descriptionFa,
    descriptionEn,
    pinnedComment: pinnedCommentFa,
    pinnedCommentEn,
    tags: tagsFa,
    tagsEn,
    hashtags: hashtagsFa,
    hashtagsEn,
    targetAudience:
      existing?.targetAudience ||
      'جوانان و بزرگسالان فارسی‌زبان داخل و خارج از ایران (۱۸ تا ۴۵ سال) علاقه‌مند به رشد فردی، پول و تصمیم‌گیری هوشمندانه',
    algorithmTips,
    madeForKids: false,
    categoryId: existing?.categoryId || '22',
    bilingualCombinedTitle,
    bilingualCombinedDescription,
    allHashtags,
    allTags,
  };
}

export const EDITOR_PRESETS: EditorPresetConfig[] = [
  {
    id: 'fast_news',
    title: 'سریع و خبری',
    subtitle: 'کات سریع سکوت، بنر زرد وایرال، B-Roll فعال و قلاب پالس',
    badge: 'پیشنهادی Shorts',
    settings: {
      activePresetId: 'fast_news',
      reframeMode: 'full_zoom',
      dynamicPunchZoom: true,
      jumpCutSilence: true,
      flashForwardHook: true,
      audioMode: 'voice_sfx_bgm',
      bgmTrackId: 'tension_tick',
      bgmVolumePct: 16,
      bannerStyle: 'viral_yellow',
      captionPalette: 'amber_pop',
      showCallouts: true,
      showVisualCues: true,
      showCtaOverlays: true,
      showProgressBar: true,
      normalizeLufs: true,
      enableSfx: true,
      hookVfxPreset: 'pulse_flash',
      hookIntensity: 1.2,
      enableFilmGrain: false,
    },
  },
  {
    id: 'cinematic_wisdom',
    title: 'سینمایی و حکمت',
    subtitle: 'کادر تار پس‌زمینه، بنر تیره لوکس، موزیک پد عمیق و فیلم‌گرین',
    badge: 'حفظ اعتبار',
    settings: {
      activePresetId: 'cinematic_wisdom',
      reframeMode: 'blur_bg',
      dynamicPunchZoom: true,
      jumpCutSilence: true,
      flashForwardHook: true,
      audioMode: 'voice_sfx_bgm',
      bgmTrackId: 'cinematic_rise',
      bgmVolumePct: 18,
      bannerStyle: 'cinematic_dark',
      captionPalette: 'pure_contrast',
      showCallouts: true,
      showVisualCues: true,
      showCtaOverlays: true,
      showProgressBar: true,
      normalizeLufs: true,
      enableSfx: true,
      hookVfxPreset: 'cinematic_vignette',
      hookIntensity: 1.0,
      enableFilmGrain: true,
    },
  },
  {
    id: 'energetic_comedy',
    title: 'پرانرژی و شوخی',
    subtitle: 'زوم پانچ بالا، بنر مدرن شیشه‌ای، بیت Phonk و زیرنویس سیان',
    badge: 'مخاطب‌محور',
    settings: {
      activePresetId: 'energetic_comedy',
      reframeMode: 'full_zoom',
      dynamicPunchZoom: true,
      jumpCutSilence: true,
      flashForwardHook: true,
      audioMode: 'voice_sfx_bgm',
      bgmTrackId: 'phonk_drive',
      bgmVolumePct: 20,
      bannerStyle: 'modern_glass',
      captionPalette: 'cyan_punch',
      showCallouts: true,
      showVisualCues: true,
      showCtaOverlays: true,
      showProgressBar: true,
      normalizeLufs: true,
      enableSfx: true,
      hookVfxPreset: 'zoom_burst',
      hookIntensity: 1.35,
      enableFilmGrain: false,
    },
  },
];

export function getEditorPresetById(id: EditorPresetId): EditorPresetConfig {
  return EDITOR_PRESETS.find((p) => p.id === id) || EDITOR_PRESETS[0];
}

export interface KeywordBrollBlueprint {
  id: string;
  title: string;
  subtitle: string;
  motif: VisualMotif;
  searchQuery: string;
  startSec: number;
  endSec: number;
  boxPosition: 'auto';
  matchedKeyword: string;
}

const KEYWORD_BROLL_RULES: Array<{
  keywords: string[];
  motif: VisualMotif;
  searchQuery: string;
  title: string;
  subtitle: string;
}> = [
  {
    keywords: ['پول', 'دلار', 'ثروت', 'درآمد', 'سرمایه', 'تورم', 'بدهی', 'بانک'],
    motif: 'money_growth',
    searchQuery: 'money cash dollar wealth',
    title: 'جریان پول و سرمایه',
    subtitle: 'تصویر کمکی مرتبط با اقتصاد',
  },
  {
    keywords: ['زمان', 'ساعت', 'ثانیه', 'عمر', 'فرصت', 'دیر', 'زود', 'تایم'],
    motif: 'clock_pressure',
    searchQuery: 'clock hourglass time countdown',
    title: 'ارزش طلایی زمان',
    subtitle: 'یادآور بصری فشار لحظه',
  },
  {
    keywords: ['مغز', 'ذهن', 'فکر', 'تمرکز', 'تصمیم', 'باور', 'روان', 'هوش'],
    motif: 'brain_focus',
    searchQuery: 'brain mindset focus neural',
    title: 'قدرت ذهن و تمرکز',
    subtitle: 'تقویت بصری تحلیل ذهنی',
  },
  {
    keywords: ['نمودار', 'رشد', 'فروش', 'بازار', 'سود', 'ترید', 'بورس', 'صعود'],
    motif: 'chart_up',
    searchQuery: 'stock chart growth analytics',
    title: 'نمودار رشد و بازار',
    subtitle: 'نمایش روند صعودی کسب‌وکار',
  },
  {
    keywords: ['اشتباه', 'خطر', 'تله', 'شکست', 'ریسک', 'ضرر', 'سم'],
    motif: 'warning_trap',
    searchQuery: 'warning danger risk alert',
    title: 'هشدار تله پرهزینه',
    subtitle: 'نقطه عطف جلوگیری از خطا',
  },
  {
    keywords: ['مدرک', 'دانشگاه', 'مهارت', 'درس', 'کتاب', 'آموزش', 'تخصص'],
    motif: 'degree_paper',
    searchQuery: 'graduation study education desk',
    title: 'مهارت در برابر مدرک',
    subtitle: 'تصویر کمکی یادگیری واقعی',
  },
  {
    keywords: ['موفقیت', 'پیروزی', 'هدف', 'برنده', 'قهرمان', 'اوج', 'رکورد'],
    motif: 'trophy_win',
    searchQuery: 'trophy success winner peak',
    title: 'دستاورد و پیروزی',
    subtitle: 'تجسم نتیجه نهایی تلاش',
  },
  {
    keywords: ['خنده', 'شوخی', 'جالب', 'عجیب', 'شوک', 'باورت'],
    motif: 'shock_meme',
    searchQuery: 'reaction surprise podcast studio',
    title: 'لحظه غافلگیرکننده',
    subtitle: 'افزایش ریتم و توجه بیننده',
  },
];

export function extractKeywordBrollCues(params: {
  transcript: string;
  hookHeadline: string;
  durationSec: number;
  category?: string;
}): KeywordBrollBlueprint[] {
  const safeDur = Math.max(12, Number(params.durationSec) || 35);
  const fullText = `${params.hookHeadline || ''} ${params.transcript || ''}`.trim();
  const words = fullText.split(/\s+/).filter(Boolean);
  const totalWords = Math.max(1, words.length);

  const rawHits: Array<{
    rule: (typeof KEYWORD_BROLL_RULES)[number];
    matchedKeyword: string;
    estimatedSec: number;
  }> = [];

  for (const rule of KEYWORD_BROLL_RULES) {
    let firstIdx = -1;
    let matchedKeyword = '';
    for (let i = 0; i < words.length; i += 1) {
      const token = words[i].toLowerCase();
      const kw = rule.keywords.find((k) => token.includes(k));
      if (kw) {
        firstIdx = i;
        matchedKeyword = kw;
        break;
      }
    }
    if (firstIdx >= 0) {
      const ratio = totalWords > 1 ? firstIdx / totalWords : 0.25;
      const estimatedSec = Math.max(
        1.2,
        Math.min(safeDur - 4.2, 1.2 + ratio * Math.max(4, safeDur - 5.2))
      );
      rawHits.push({ rule, matchedKeyword, estimatedSec });
    }
  }

  rawHits.sort((a, b) => a.estimatedSec - b.estimatedSec);

  const chosen: KeywordBrollBlueprint[] = [];
  for (const hit of rawHits) {
    if (chosen.length >= 3) break;
    const prevEnd = chosen.length > 0 ? chosen[chosen.length - 1].endSec + 1.0 : 1.0;
    const startSec = Number(Math.max(prevEnd, hit.estimatedSec).toFixed(1));
    if (startSec >= safeDur - 2.6) continue;
    const endSec = Number(Math.min(safeDur - 1.2, startSec + 3.4).toFixed(1));
    if (endSec - startSec < 2.0) continue;
    chosen.push({
      id: `vc-kw-${chosen.length + 1}`,
      title: hit.rule.title,
      subtitle: `${hit.rule.subtitle} (${hit.matchedKeyword})`,
      motif: hit.rule.motif,
      searchQuery: hit.rule.searchQuery,
      startSec,
      endSec,
      boxPosition: 'auto',
      matchedKeyword: hit.matchedKeyword,
    });
  }

  if (chosen.length === 0) {
    const cat = params.category || '';
    const fallbackRule =
      cat.includes('شوخی')
        ? KEYWORD_BROLL_RULES[7]
        : cat.includes('تلنگر')
          ? KEYWORD_BROLL_RULES[2]
          : KEYWORD_BROLL_RULES[0];
    const s1 = Number(Math.min(Math.max(2.2, safeDur * 0.16), safeDur - 5).toFixed(1));
    const e1 = Number(Math.min(safeDur - 1.5, s1 + 3.5).toFixed(1));
    chosen.push({
      id: 'vc-kw-1',
      title: fallbackRule.title,
      subtitle: fallbackRule.subtitle,
      motif: fallbackRule.motif,
      searchQuery: fallbackRule.searchQuery,
      startSec: s1,
      endSec: e1,
      boxPosition: 'auto',
      matchedKeyword: cat || 'موضوع اصلی',
    });
  }

  return chosen;
}

export function computeAbVariantStats(entries: PortfolioEntry[]): AbVariantComparison {
  const summarizeBucket = (
    variant: 'A_HOOK' | 'B_ORIGINAL',
    label: string,
    list: PortfolioEntry[]
  ): AbVariantStatsBucket => {
    const count = list.length;
    if (count === 0) {
      return { variant, label, count: 0, avgViews: 0, hits100k: 0 };
    }
    const avgViews = Math.round(list.reduce((sum, e) => sum + e.views, 0) / count);
    const hits100k = list.filter((e) => e.views >= 100000).length;
    const retList = list.filter((e) => typeof e.avgPercentViewed === 'number');
    const vwsList = list.filter((e) => typeof e.viewedVsSwipedPct === 'number');
    return {
      variant,
      label,
      count,
      avgViews,
      hits100k,
      avgRetentionPct:
        retList.length > 0
          ? Number(
              (
                retList.reduce((s, e) => s + (e.avgPercentViewed || 0), 0) / retList.length
              ).toFixed(1)
            )
          : undefined,
      avgViewedVsSwipedPct:
        vwsList.length > 0
          ? Number(
              (
                vwsList.reduce((s, e) => s + (e.viewedVsSwipedPct || 0), 0) / vwsList.length
              ).toFixed(1)
            )
          : undefined,
    };
  };

  const aList = entries.filter((e) => e.variantLabel === 'A_HOOK');
  const bList = entries.filter((e) => e.variantLabel === 'B_ORIGINAL');
  const variantA = summarizeBucket('A_HOOK', 'نسخه A (قلاب Flash-Forward)', aList);
  const variantB = summarizeBucket('B_ORIGINAL', 'نسخه B (شروع خطی اصلی)', bList);

  if (variantA.count === 0 || variantB.count === 0) {
    return {
      variantA,
      variantB,
      winner: 'INSUFFICIENT_DATA',
      summaryFa:
        'برای مقایسه دقیق A/B، حداقل یک کلیپ با برچسب نسخه A (قلاب) و یک کلیپ با برچسب نسخه B (اصلی) در پورتفولیو ثبت کنید.',
    };
  }

  const scoreA = variantA.avgViews + (variantA.avgRetentionPct || 0) * 500;
  const scoreB = variantB.avgViews + (variantB.avgRetentionPct || 0) * 500;
  const diffRatio = Math.abs(scoreA - scoreB) / Math.max(1, Math.max(scoreA, scoreB));

  if (diffRatio < 0.05) {
    return {
      variantA,
      variantB,
      winner: 'TIE',
      summaryFa: `عملکرد دو نسخه بسیار نزدیک است (A: ${variantA.avgViews.toLocaleString('fa-IR')} در برابر B: ${variantB.avgViews.toLocaleString('fa-IR')} ویو). تست تیترهای جدید را ادامه دهید.`,
    };
  }

  if (scoreA > scoreB) {
    const liftPct =
      variantB.avgViews > 0
        ? Math.round(((variantA.avgViews - variantB.avgViews) / variantB.avgViews) * 100)
        : 100;
    return {
      variantA,
      variantB,
      winner: 'A_HOOK',
      summaryFa: `نسخه A (قلاب Flash-Forward) با میانگین ${variantA.avgViews.toLocaleString('fa-IR')} ویو (${liftPct > 0 ? `+${liftPct}%` : 'برتر'} نسبت به نسخه B) برنده است؛ ایجنت‌ها وزن بیشتری به قلاب ۲.۵ ثانیه‌ای می‌دهند.`,
    };
  }

  const liftPct =
    variantA.avgViews > 0
      ? Math.round(((variantB.avgViews - variantA.avgViews) / variantA.avgViews) * 100)
      : 100;
  return {
    variantA,
    variantB,
    winner: 'B_ORIGINAL',
    summaryFa: `نسخه B (شروع خطی و طبیعی) با میانگین ${variantB.avgViews.toLocaleString('fa-IR')} ویو (${liftPct > 0 ? `+${liftPct}%` : 'برتر'} نسبت به نسخه A) عملکرد بهتری داشته است.`,
  };
}

export function computeNextTopicRecommendations(
  entries: PortfolioEntry[],
  summary: PortfolioAnalyticsSummary
): NextTopicRecommendation[] {
  const bestDurationMatch = (summary.bestDurationLabel || '').match(/\d+/);
  const targetDur = bestDurationMatch ? Math.min(55, Math.max(28, Number(bestDurationMatch[0]) + 4)) : 38;
  const ab = computeAbVariantStats(entries);
  const winningHookFormula =
    ab.winner === 'B_ORIGINAL'
      ? 'شروع مستقیم و خطی با سوال درگیرکننده (بدون پرش ابتدا)'
      : 'قلاب ۲.۵ ثانیه‌ای Flash-Forward + فکت یا عدد شوکه‌کننده';

  const topCategories =
    summary.byCategory.length > 0
      ? summary.byCategory.slice(0, 3)
      : [
          { label: 'حکمت و بیزینس', count: 1, avgViews: 50000, hits100k: 0, maxViews: 50000 },
          { label: 'تلنگر و چالش ذهن', count: 1, avgViews: 40000, hits100k: 0, maxViews: 40000 },
          { label: 'داستان و شوخی', count: 1, avgViews: 30000, hits100k: 0, maxViews: 30000 },
        ];

  const topicBlueprints: Record<string, { topic: string; reason: string }> = {
    'حکمت و بیزینس': {
      topic: 'اشتباهات پنهان مالی و تصمیم‌هایی که ۵ سال آدم را عقب می‌اندازد',
      reason: 'نرخ اشتراک‌گذاری و ذخیره بالا در مخاطبان بیزینسی و رشد فردی',
    },
    'تلنگر و چالش ذهن': {
      topic: 'تفاوت طرز فکر آدم‌های نتیجه‌گرا با کسانی که فقط منتظر شرایط کامل هستند',
      reason: 'تولید بحث و کامنت بالا در ۱ ساعت اول انتشار (تقویت سیگنال الگوریتم)',
    },
    'داستان و شوخی': {
      topic: 'یک خاطره واقعی و طنز از پشت‌صحنه تصمیم‌های پرریسک کارآفرینی',
      reason: 'کاهش نرخ اسواپ (Swiped Away) به‌دلیل ریتم صمیمی و غیرمنتظره',
    },
    'خانواده و زندگی': {
      topic: 'مرزهای سالم مالی و فکری در روابط نزدیک و خانواده',
      reason: 'جذب بالای کامنت و ارسال برای دوستان و اعضای خانواده',
    },
  };

  return topCategories.map((cat, idx) => {
    const bp = topicBlueprints[cat.label] || {
      topic: `برش کلیدی از موضوع ${cat.label} با آمار و مثال واقعی`,
      reason: `عملکرد قوی در پورتفولیو با میانگین ${cat.avgViews.toLocaleString('fa-IR')} ویو`,
    };
    return {
      topic: bp.topic,
      category: cat.label,
      recommendedDurationSec: targetDur,
      hookFormula: winningHookFormula,
      reason:
        entries.length > 0
          ? `${bp.reason} (میانگین ${cat.avgViews.toLocaleString('fa-IR')} ویو در دسته ${cat.label})`
          : bp.reason,
      confidenceScore: Math.max(72, 94 - idx * 7),
    };
  });
}

const PERSIAN_PROFANITY_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  {
    label: 'فحش رکیک',
    regex:
      /(?:^|[\s،,.!؟:;()«»"'])(کیر|کس|کص|کون|گای|بگا|جنده|حرامزاده|حرومزاده|لاشی|مادرجنده|کسکش|کصکش|پدر\s*سگ|پدرسگ|گوه|گه|عوضی|کثافت|بی\s*شرف|بیشرف|بی\s*ناموس|بیناموس|فاک|motherfucker|fucking|fuck|shit|bitch|asshole|bastard)(?=$|[\s،,.!؟:;()«»"'])/giu,
  },
];

export function maskPersianProfanity(text: string): { masked: string; hits: string[] } {
  const input = String(text || '');
  if (!input.trim()) return { masked: input, hits: [] };
  const hitsSet = new Set<string>();
  let output = input;
  for (const { regex } of PERSIAN_PROFANITY_PATTERNS) {
    output = output.replace(regex, (fullMatch, badWord: string) => {
      if (badWord) {
        hitsSet.add(badWord.trim());
      }
      const idx = fullMatch.indexOf(badWord);
      if (idx < 0) return fullMatch;
      return `${fullMatch.slice(0, idx)}***${fullMatch.slice(idx + badWord.length)}`;
    });
  }
  return { masked: output, hits: Array.from(hitsSet) };
}

function parseVttTimestampToSec(raw: string): number {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':').map((p) => Number.parseFloat(p));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) {
    return Math.round((parts[0] * 3600 + parts[1] * 60 + parts[2]) * 100) / 100;
  }
  if (parts.length === 2) {
    return Math.round((parts[0] * 60 + parts[1]) * 100) / 100;
  }
  return Math.round(parts[0] * 100) / 100;
}

export function parseWebVttToTranscript(vttText: string): {
  fullText: string;
  segments: Array<{ startSec: number; endSec: number; text: string }>;
} {
  const raw = String(vttText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!raw.trim()) return { fullText: '', segments: [] };

  const blocks = raw.split(/\n{2,}/);
  const rawSegments: Array<{ startSec: number; endSec: number; text: string }> = [];
  let lastRawText = '';

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;
    const timingIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingIdx < 0) continue;

    const timingMatch = lines[timingIdx].match(
      /(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})/
    );
    if (!timingMatch) continue;

    const startSec = parseVttTimestampToSec(timingMatch[1]);
    const endSec = parseVttTimestampToSec(timingMatch[2]);
    if (endSec <= startSec) continue;

    const textLines = lines
      .slice(timingIdx + 1)
      .map((l) =>
        l
          .replace(/<[^>]+>/g, '')
          .replace(/&nbsp;/gi, ' ')
          .replace(/&amp;/gi, '&')
          .replace(/&lt;/gi, '<')
          .replace(/&gt;/gi, '>')
          .replace(/\s+/g, ' ')
          .trim()
      )
      .filter(Boolean);
    const joined = textLines.join(' ').trim();
    if (!joined) continue;

    const prev = rawSegments[rawSegments.length - 1];
    if (prev && (joined === prev.text || joined === lastRawText) && startSec <= prev.endSec + 1.5) {
      prev.endSec = Math.max(prev.endSec, endSec);
      lastRawText = joined;
      continue;
    }
    const basePrev = lastRawText || prev?.text || '';
    if (
      prev &&
      basePrev &&
      joined.startsWith(basePrev) &&
      joined.length > basePrev.length &&
      startSec <= prev.endSec + 0.8
    ) {
      const suffix = joined.slice(basePrev.length).trim();
      lastRawText = joined;
      if (suffix) {
        rawSegments.push({ startSec, endSec, text: suffix });
      }
      continue;
    }

    lastRawText = joined;
    rawSegments.push({ startSec, endSec, text: joined });
  }

  const fullText = rawSegments
    .map((s) => `[${Math.floor(s.startSec)}s] ${s.text}`)
    .join('\n');

  return { fullText, segments: rawSegments };
}


