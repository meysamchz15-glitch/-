import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AGENT_ROSTER,
  BGM_TRACK_CATALOG,
  buildAbTitlePair,
  buildBilingualYouTubeSeo,
  buildEditableCoverSvg,
  buildHook3sUpgradePatch,
  buildIranTehranPublishPlan,
  buildLearningPromptContextFromPortfolio,
  buildPortfolioMetrics,
  buildProCtaStickerSchedule,
  buildRelatedVideoHelper,
  buildSubtitlesFromTranscript,
  buildTimelineSegments,
  buildYtdlnisIntentUrl,
  buildZenQuickEditPresetPatch,
  clampClipRange,
  computeAbVariantStats,
  computeCalloutSafeBox,
  computeCalloutSfxSchedule,
  computeCtaOverlayBox,
  computeFirstHourDiagnostics,
  computeMobileQueueSliceWindows,
  computeNextTopicRecommendations,
  computePortfolioAnalytics,
  computeRetentionWeightRecommendation,
  computeSpeakerCropOffsetX,
  computeVisualCueBox,
  computeZoomKeyframes,
  deriveDefaultEditorCues,
  deriveStandaloneAppUrls,
  detectDuplicateWindow,
  detectEmeraldSlateTransitionFromLogs,
  EDITOR_PRESETS,
  evaluateBrandSafety,
  evaluateMultiAgentConsensus,
  extractClientYouTubeId,
  extractKeywordBrollCues,
  formatScheduledPublishIso,
  formatTimecode,
  generatePairingCode,
  getEditorPresetById,
  getIranPeakWindowInfo,
  isDisallowedIpAddress,
  isValidCloudflareTunnelHostname,
  maskPersianProfanity,
  normalizeAndExtractBridgeTunnelUrl,
  parseCropDetectBox,
  stripPersianFillerWords,
  parseSafeExternalVideoUrl,
  parseWebVttToTranscript,
  rebaseCandidateToRecordedClip,
  resolveClipMediaSource,
  SHARED_CONSENSUS_SKILLS,
  SHORTS_SAFE_ZONE,
  validateBridgeTunnelUrl,
} from './clipMath';

test('formatTimecode formats mm:ss and hh:mm:ss cleanly', () => {
  assert.equal(formatTimecode(65), '01:05');
  assert.equal(formatTimecode(12.4), '00:12.4');
  assert.equal(formatTimecode(3661), '01:01:01');
});

test('clampClipRange flags clips shorter than 25s or longer than 58s', () => {
  const shortRes = clampClipRange(10, 22, 600);
  assert.equal(shortRes.durationSec, 12);
  assert.ok(shortRes.durationAlert?.includes('۲۵'));

  const goldenRes = clampClipRange(120, 165, 600);
  assert.equal(goldenRes.durationSec, 45);
  assert.equal(goldenRes.durationAlert, null);

  const longRes = clampClipRange(10, 80, 600);
  assert.equal(longRes.durationSec, 70);
  assert.ok(longRes.durationAlert?.includes('۵۸'));
});

test('evaluateBrandSafety passes all viral candidates without Bad PR rejection', () => {
  const highViews = evaluateBrandSafety(
    {
      viralPotential: 96,
      brandSafety: 38,
      verdict: 'REJECT',
      rejectionReason: 'legacy reject',
      hooksScore: 95,
      adviceScore: 10,
      storyScore: 40,
      cleanControversyScore: 20,
    },
    'کلیپ پرانرژی با قلاب قوی'
  );
  assert.equal(highViews.verdict, 'PASS');
  assert.equal(highViews.brandSafety, 100);
  assert.equal(highViews.rejectionReason, undefined);
  assert.equal(highViews.viralPotential, 96);
});

test('buildTimelineSegments compresses silences >0.55s to 0.15s and prepends flash-forward hook', () => {
  const result = buildTimelineSegments({
    clipStartSec: 100,
    clipEndSec: 140,
    silences: [
      { startSec: 110, endSec: 112.15, durationSec: 2.15 }, // >= 0.55s -> removes 2.0s
      { startSec: 125, endSec: 125.3, durationSec: 0.3 }, // < 0.55s -> kept untouched
    ],
    jumpCutSilence: true,
    flashForwardHook: true,
    flashForwardStartSec: 132,
    flashForwardEndSec: 134.5,
  });

  assert.equal(result.flashForwardDurationSec, 2.5);
  assert.equal(result.removedSilenceSec, 2);
  // 2.5s flash-forward + (40s - 2s) main = 40.5s
  assert.equal(result.totalOutputSec, 40.5);
  assert.equal(result.segments[0].isFlashForward, true);
});

test('computeZoomKeyframes alternates 1.00x and 1.10x every ~4.5s when enabled', () => {
  const frames = computeZoomKeyframes(10, true);
  assert.equal(frames.length, 3);
  assert.equal(frames[0].scale, 1.0);
  assert.equal(frames[1].scale, 1.1);
  assert.equal(frames[2].scale, 1.0);

  const staticFrames = computeZoomKeyframes(10, false);
  assert.equal(staticFrames.length, 1);
  assert.equal(staticFrames[0].scale, 1.0);
});

test('detectDuplicateWindow catches >=45% timestamp overlap on same episode', () => {
  const history = [
    {
      id: 'h1',
      episodeId: 'ep-1',
      episodeTitle: 'اپیزود اول',
      startSec: 120,
      endSec: 160,
      hookHeadline: 'تست اول',
      status: 'published' as const,
      updatedAt: '2026-12-01',
    },
  ];
  assert.ok(detectDuplicateWindow('ep-1', 125, 155, history));
  assert.equal(detectDuplicateWindow('ep-1', 200, 245, history), null);
  assert.equal(detectDuplicateWindow('ep-2', 125, 155, history), null);
});

test('buildSubtitlesFromTranscript creates word-timed chunks aligned to flash-forward', () => {
  const subs = buildSubtitlesFromTranscript(
    'تو الان توی حالت تست هستی و باید مراقب انتخابت باشی رفیق',
    16,
    'تو الان در حالت تست هستی!',
    2.5
  );
  assert.ok(subs.length >= 3);
  assert.equal(subs[0].startSec, 0.08);
  assert.ok(subs[0].words.length >= 4);
});

test('buildPortfolioMetrics and computePortfolioAnalytics aggregate duration & platform winners', () => {
  const entries = [
    {
      id: '1',
      episodeId: 'e1',
      episodeTitle: 'EP 1',
      clipTitle: 'Clip 1',
      startSec: 10,
      endSec: 50,
      platform: 'YouTube Shorts' as const,
      publishedUrl: 'https://youtube.com/shorts/1',
      views: 145000,
      milestone: '100K+' as const,
      category: 'حکمت و بیزینس',
      createdAt: '2026-12-01',
    },
    {
      id: '2',
      episodeId: 'e2',
      episodeTitle: 'EP 2',
      clipTitle: 'Clip 2',
      startSec: 20,
      endSec: 52,
      platform: 'Instagram Reels' as const,
      publishedUrl: 'https://instagram.com/reel/2',
      views: 62000,
      milestone: '50K+' as const,
      category: 'داستان و شوخی',
      createdAt: '2026-12-02',
    },
  ];
  const metrics = buildPortfolioMetrics(entries);
  assert.equal(metrics.totalClips, 2);
  assert.equal(metrics.hits100k, 1);
  assert.equal(metrics.totalViews, 207000);
  assert.ok(metrics.readiness > 30);

  const analytics = computePortfolioAnalytics(entries);
  assert.equal(analytics.bestPlatformLabel, 'YouTube Shorts');
  assert.equal(analytics.bestDurationLabel, '۳۶ تا ۴۶ ثانیه (طلایی متعادل)');
  assert.equal(analytics.byCategory[0].label, 'حکمت و بیزینس');
});

test('extractClientYouTubeId parses watch, shorts, live, and youtu.be URLs safely', () => {
  assert.equal(extractClientYouTubeId('https://www.youtube.com/watch?v=kG1Bn1-QCLY'), 'kG1Bn1-QCLY');
  assert.equal(extractClientYouTubeId('https://youtu.be/Z0d5JeDXw0k'), 'Z0d5JeDXw0k');
  assert.equal(extractClientYouTubeId('https://www.youtube.com/shorts/WMVWww_opeA'), 'WMVWww_opeA');
  assert.equal(extractClientYouTubeId('https://evil.example.com/watch?v=kG1Bn1-QCLY'), null);
});

test('buildEditableCoverSvg generates grouped Figma-ready SVG layers', () => {
  const svg = buildEditableCoverSvg({
    template: 'shock_amber',
    headline: 'تو الان در حالت تِست هستی!',
    subBadge: 'قانون ۹۰ ثانیه سهیل اقتصادی',
    handle: '@soheil_eghtesadi',
    accentColor: '#F59E0B',
    bgTopColor: '#1E293B',
    bgBottomColor: '#090B10',
    headlineSize: 64,
    headlineOffsetY: 0,
    badgeOffsetY: 0,
    showPortraitFrame: true,
  });
  assert.ok(svg.includes('<g id="layer-background">'));
  assert.ok(svg.includes('<g id="layer-headline">'));
  assert.ok(svg.includes('<g id="layer-portrait-cutout">'));
  assert.ok(svg.includes('تو الان در حالت'));
  assert.ok(svg.includes('تِست هستی!'));
});

test('rebaseCandidateToRecordedClip maps episode timestamps to standalone recorded clip 0..duration', () => {
  const rebased = rebaseCandidateToRecordedClip(
    {
      id: 'cand-1',
      episodeId: 'ep-1',
      episodeTitle: 'EP 1',
      hookHeadline: 'تست ضبط',
      category: 'حکمت و بیزینس',
      startSec: 1200,
      endSec: 1238,
      flashForwardStartSec: 1225,
      flashForwardEndSec: 1227.5,
      flashForwardQuote: 'نکته اوج',
      scores: {
        viralPotential: 92,
        brandSafety: 95,
        verdict: 'PASS',
        hooksScore: 90,
        adviceScore: 92,
        storyScore: 88,
        cleanControversyScore: 85,
      },
      transcriptPreview: 'متن تست',
      reasonSummary: 'دلیل تست',
      callouts: [],
      status: 'candidate',
    },
    37.6
  );
  assert.equal(rebased.startSec, 0);
  assert.equal(rebased.endSec, 37.6);
  assert.equal(rebased.flashForwardStartSec, 25);
  assert.equal(rebased.flashForwardEndSec, 27.5);
});

test('isDisallowedIpAddress and parseSafeExternalVideoUrl reject private/loopback hosts and normalize cloud links', () => {
  assert.equal(isDisallowedIpAddress('127.0.0.1'), true);
  assert.equal(isDisallowedIpAddress('10.0.1.5'), true);
  assert.equal(isDisallowedIpAddress('192.168.1.10'), true);
  assert.equal(isDisallowedIpAddress('169.254.169.254'), true);
  assert.equal(isDisallowedIpAddress('::1'), true);
  assert.equal(isDisallowedIpAddress('8.8.8.8'), false);

  assert.equal(parseSafeExternalVideoUrl('http://127.0.0.1:3000/a.mp4').ok, false);
  assert.equal(parseSafeExternalVideoUrl('http://localhost/video.mp4').ok, false);
  assert.equal(parseSafeExternalVideoUrl('file:///etc/passwd').ok, false);

  const gdrive = parseSafeExternalVideoUrl(
    'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing'
  );
  assert.equal(gdrive.ok, true);
  if (gdrive.ok) {
    assert.equal(
      gdrive.url.toString(),
      'https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOp'
    );
  }
});

test('computeCalloutSafeBox keeps graphic overlays clear of YouTube Shorts right rail and bottom UI', () => {
  const box0 = computeCalloutSafeBox(0);
  const box1 = computeCalloutSafeBox(1);
  assert.ok(box0.x >= SHORTS_SAFE_ZONE.safeLeftX);
  assert.ok(box0.x + box0.width < SHORTS_SAFE_ZONE.rightRailMinX);
  assert.ok(box0.y > SHORTS_SAFE_ZONE.topUiMaxY);
  assert.ok(box1.y + box1.height < SHORTS_SAFE_ZONE.bottomUiMinY);
});

test('formatScheduledPublishIso enforces future UTC ISO-8601 scheduling >= 5 minutes ahead', () => {
  const baseNow = new Date(2026, 11, 20, 14, 0, 0).getTime();
  const past = formatScheduledPublishIso('2026-12-20', '14:02', baseNow);
  assert.equal(past.ok, false);

  const valid = formatScheduledPublishIso('2026-12-20', '15:30', baseNow);
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.ok(valid.isoUtc.endsWith('Z'));
    assert.equal(
      new Date(valid.isoUtc).getTime(),
      new Date(2026, 11, 20, 15, 30, 0).getTime()
    );
  }
});

test('resolveClipMediaSource prefers clip-specific recorded source before fallback episode file', () => {
  const map = { 'clip-2': { sourceId: 'src-rec-2' } };
  assert.equal(resolveClipMediaSource('clip-2', map, 'src-ep'), 'src-rec-2');
  assert.equal(resolveClipMediaSource('clip-1', map, 'src-ep'), 'src-ep');
  assert.equal(resolveClipMediaSource('clip-1', map, undefined), null);
});

test('parseCropDetectBox recovers exact 16:9 player rectangle from vertical phone screen recording', () => {
  const fakeStderr = `
    [Parsed_cropdetect_0] x1:0 x2:719 y1:258 y2:662 w:720 h:404 x:0 y:258 crop=720:404:0:258
    [Parsed_cropdetect_0] x1:0 x2:719 y1:258 y2:662 w:720 h:404 x:0 y:258 crop=720:404:0:258
  `;
  const box = parseCropDetectBox(fakeStderr, 720, 1280, 180);
  assert.deepEqual(box, { w: 720, h: 404, x: 0, y: 438 });
});

test('detectEmeraldSlateTransitionFromLogs locates transition timestamp after #00E572 sync flash', () => {
  const logs = [
    'pts_time:1.9',
    'lavfi.signalstats.YAVG=15',
    'lavfi.signalstats.UAVG=130',
    'lavfi.signalstats.VAVG=130',
    'pts_time:2.0',
    'lavfi.signalstats.YAVG=144',
    'lavfi.signalstats.UAVG=113',
    'lavfi.signalstats.VAVG=37',
    'pts_time:2.5',
    'lavfi.signalstats.YAVG=144',
    'lavfi.signalstats.UAVG=113',
    'lavfi.signalstats.VAVG=37',
    'pts_time:2.6',
    'lavfi.signalstats.YAVG=126',
    'lavfi.signalstats.UAVG=129',
    'lavfi.signalstats.VAVG=127',
  ].join('\n');
  assert.equal(detectEmeraldSlateTransitionFromLogs(logs), 2.6);
});

test('computeMobileQueueSliceWindows maps queued playback cues relative to sync offset', () => {
  const slices = computeMobileQueueSliceWindows(
    [
      {
        clipId: 'c1',
        clipTitle: 'شورتس ۱',
        recStartSec: 0,
        recEndSec: 32,
        originalStartSec: 100,
        originalEndSec: 132,
      },
      {
        clipId: 'c2',
        clipTitle: 'شورتس ۲',
        recStartSec: 33.2,
        recEndSec: 68.5,
        originalStartSec: 400,
        originalEndSec: 435.3,
      },
    ],
    2.6,
    75
  );
  assert.equal(slices.length, 2);
  assert.equal(slices[0].fileStartSec, 2.6);
  assert.equal(slices[0].fileDurationSec, 32);
  assert.equal(slices[1].fileStartSec, 35.8);
  assert.equal(slices[1].fileDurationSec, 35.3);
});

test('AGENT_ROSTER has 5 agents with 10+ specialist skills each and 7 shared consensus skills', () => {
  assert.equal(AGENT_ROSTER.length, 5);
  assert.ok(AGENT_ROSTER.every((a) => (a.id as string) !== 'brand_police'));
  for (const agent of AGENT_ROSTER) {
    assert.ok(agent.specialistSkills.length >= 10, `${agent.id} should have >= 10 specialist skills`);
    assert.ok(agent.sharedSkillIds.length >= 4);
  }
  assert.equal(SHARED_CONSENSUS_SKILLS.length, 7);
  for (const skill of SHARED_CONSENSUS_SKILLS) {
    assert.ok(skill.participants.length >= 3);
  }
});

test('evaluateMultiAgentConsensus reaches CONSENSUS_PASS on strong clip and CONSENSUS_VETO only on duplicate window', () => {
  const cleanClip = {
    id: 'c-clean',
    episodeId: 'ep-x',
    episodeTitle: 'EP X',
    hookHeadline: 'تو الان در حالت تست هستی',
    category: 'تلنگر و چالش ذهن' as const,
    startSec: 10,
    endSec: 46,
    flashForwardStartSec: 28,
    flashForwardEndSec: 30.5,
    flashForwardQuote: 'کسی که ۹۰ ثانیه صبر کنه برنده‌ست!',
    scores: {
      viralPotential: 92,
      brandSafety: 95,
      verdict: 'PASS' as const,
      hooksScore: 94,
      adviceScore: 90,
      storyScore: 86,
      cleanControversyScore: 82,
    },
    transcriptPreview: 'متن تست کامل درباره قانون ۹۰ ثانیه',
    reasonSummary: 'قلاب قدرتمند و برند ایمن',
    callouts: [
      { id: 'co1', text: 'قانون ۹۰ ثانیه', startSec: 5, endSec: 7.5, style: 'accent' as const },
    ],
    youtubeSeo: {
      title: 'قانون ۹۰ ثانیه سهیل اقتصادی #Shorts',
      pinnedComment: 'نظرت چیه؟',
      tags: ['سهیل اقتصادی', 'بیزینس'],
    },
    status: 'candidate' as const,
  };

  const passReport = evaluateMultiAgentConsensus({
    candidate: cleanClip,
    clippedHistory: [],
  });
  assert.equal(passReport.overallVerdict, 'CONSENSUS_PASS');
  assert.equal(passReport.sharedSkills.length, 7);
  assert.equal(passReport.consensusRatePct, 100);

  const dupReport = evaluateMultiAgentConsensus({
    candidate: cleanClip,
    clippedHistory: [
      {
        id: 'hist-dup',
        episodeId: 'ep-x',
        episodeTitle: 'EP X',
        startSec: 12,
        endSec: 44,
        hookHeadline: 'کلیپ تکراری',
        status: 'published',
        updatedAt: '2026-12-01',
      },
    ],
  });
  assert.equal(dupReport.overallVerdict, 'CONSENSUS_VETO');

  const lowLegacyBrandReport = evaluateMultiAgentConsensus({
    candidate: {
      ...cleanClip,
      scores: {
        ...cleanClip.scores,
        brandSafety: 20,
        verdict: 'REJECT',
      },
    },
    clippedHistory: [],
  });
  assert.equal(lowLegacyBrandReport.overallVerdict, 'CONSENSUS_PASS');
});

test('computeSpeakerCropOffsetX shifts horizontal crop box cleanly within frame bounds', () => {
  const left = computeSpeakerCropOffsetX(0.15, 1920, 1080);
  const center = computeSpeakerCropOffsetX(0.5, 1920, 1080);
  const right = computeSpeakerCropOffsetX(0.85, 1920, 1080);
  assert.equal(left.xOffset, 0);
  assert.ok(center.xOffset > left.xOffset);
  assert.ok(right.xOffset > center.xOffset);
  assert.ok(right.xOffset + right.cropW <= 1920);
});

test('computeCalloutSfxSchedule schedules whoosh/boom/pop only when enabled', () => {
  const off = computeCalloutSfxSchedule({
    callouts: [{ id: '1', text: '7 PhD', startSec: 6, endSec: 8, style: 'accent' }],
    totalOutputSec: 30,
    flashForwardDurationSec: 2.5,
    dynamicPunchZoom: true,
    enableSfx: false,
  });
  assert.equal(off.length, 0);

  const on = computeCalloutSfxSchedule({
    callouts: [{ id: '1', text: '7 PhD', startSec: 6, endSec: 8, style: 'accent' }],
    totalOutputSec: 30,
    flashForwardDurationSec: 2.5,
    dynamicPunchZoom: true,
    enableSfx: true,
  });
  assert.ok(on.some((e) => e.kind === 'whoosh'));
  assert.ok(on.some((e) => e.kind === 'boom'));
  assert.ok(on.some((e) => e.kind === 'pop' && e.timeSec === 6));
});

test('buildLearningPromptContextFromPortfolio summarizes top winning clips for Strategist agent', () => {
  const entries = [
    {
      id: 'p1',
      episodeId: 'e1',
      episodeTitle: 'EP 1',
      clipTitle: 'راز ۷ مدرک دکتری',
      startSec: 10,
      endSec: 48,
      platform: 'YouTube Shorts' as const,
      publishedUrl: 'https://youtube.com/shorts/abc',
      views: 150000,
      milestone: '100K+' as const,
      category: 'حکمت و بیزینس',
      createdAt: '2026-12-01',
    },
  ];
  const summary = computePortfolioAnalytics(entries);
  const promptCtx = buildLearningPromptContextFromPortfolio(entries, summary);
  assert.ok(promptCtx.includes('راز ۷ مدرک دکتری'));
  assert.ok(promptCtx.includes('150,000'));
});

test('buildYtdlnisIntentUrl builds exact --download-sections Android intent for arbitrary ranges', () => {
  const res = buildYtdlnisIntentUrl('https://www.youtube.com/watch?v=kG1Bn1-QCLY', 125, 178);
  assert.equal(res.startLabel, '02:05');
  assert.equal(res.endLabel, '02:58');
  assert.ok(res.cliArgs.includes('--download-sections "*02:05-02:58"'));
  assert.ok(res.intentUrl.startsWith('intent://download#Intent;scheme=ytdlnis;package=com.deniscerri.ytdl;'));
});

test('computeVisualCueBox & computeCtaOverlayBox place elements opposite speaker inside Shorts Safe Zone', () => {
  const speakerLeftBox = computeVisualCueBox(0.25, 0, 'auto');
  assert.equal(speakerLeftBox.side, 'right');
  assert.ok(speakerLeftBox.x + speakerLeftBox.width < SHORTS_SAFE_ZONE.rightRailMinX);
  assert.ok(speakerLeftBox.y > SHORTS_SAFE_ZONE.topUiMaxY);

  const speakerRightBox = computeVisualCueBox(0.75, 0, 'auto');
  assert.equal(speakerRightBox.side, 'left');
  assert.equal(speakerRightBox.x, SHORTS_SAFE_ZONE.safeLeftX);

  const ctaBox = computeCtaOverlayBox(0);
  assert.ok(ctaBox.x >= SHORTS_SAFE_ZONE.safeLeftX);
  assert.ok(ctaBox.x + ctaBox.width < SHORTS_SAFE_ZONE.rightRailMinX);
  assert.ok(ctaBox.y + ctaBox.height <= 1140);
});

test('deriveDefaultEditorCues generates transformative visual, CTA, and extended SFX cues', () => {
  const cues = deriveDefaultEditorCues({
    transcript: 'برای رسیدن به ۱۰۰ هزار دلار باید صبر کنی',
    hookHeadline: 'راز صد هزار دلار',
    category: 'حکمت و بیزینس',
    durationSec: 36,
  });
  assert.ok(cues.visualCues.length >= 1);
  assert.equal(cues.visualCues[0].motif, 'money_growth');
  assert.ok(cues.ctaOverlays.length >= 1);
  assert.ok(cues.sfxCues.some((s) => s.kind === 'ding'));

  const sched = computeCalloutSfxSchedule({
    callouts: [],
    visualCues: cues.visualCues,
    ctaOverlays: cues.ctaOverlays,
    sfxCues: [{ id: 's1', timeSec: 12, kind: 'riser', label: 'تنش' }, { id: 's2', timeSec: 20, kind: 'boing', label: 'شوخی' }],
    totalOutputSec: 36,
    flashForwardDurationSec: 2.5,
    dynamicPunchZoom: true,
    enableSfx: true,
  });
  assert.ok(sched.some((e) => e.kind === 'ding'));
  assert.ok(sched.some((e) => e.kind === 'riser'));
  assert.ok(sched.some((e) => e.kind === 'boing'));
});

test('validateBridgeTunnelUrl & generatePairingCode enforce HTTPS non-private URLs and 6-char codes', () => {
  const code = generatePairingCode();
  assert.equal(code.length, 6);
  assert.match(code, /^[A-Z2-9]{6}$/);
  assert.equal(isValidCloudflareTunnelHostname('phone-name.trycloudflare.com'), true);
  assert.equal(isValidCloudflareTunnelHostname('example.com'), false);
  assert.equal(isValidCloudflareTunnelHostname('phone-name.trycloudflare.com.evil.example'), false);

  assert.equal(validateBridgeTunnelUrl('https://soheil-phone.trycloudflare.com/').ok, true);
  assert.equal(validateBridgeTunnelUrl('http://soheil-phone.trycloudflare.com').ok, false);
  assert.equal(validateBridgeTunnelUrl('https://example.com').ok, false);
  assert.equal(validateBridgeTunnelUrl('https://evil.trycloudflare.com.evil.example').ok, false);
  assert.equal(validateBridgeTunnelUrl('https://127.0.0.1:8080').ok, false);
  assert.equal(validateBridgeTunnelUrl('https://192.168.1.50').ok, false);
  assert.equal(validateBridgeTunnelUrl('https://tracker-ports-').ok, false);
});

test('normalizeAndExtractBridgeTunnelUrl repairs wrapped Termux snippets and rejects truncated fragments', () => {
  const wrapped = normalizeAndExtractBridgeTunnelUrl(
    '==================================================\nTUNNEL LINK: https://tracker-port\ns-lime-entrance.trycl\noudflare.com\n=================================================='
  );
  assert.equal(wrapped.ok, true);
  if (wrapped.ok) {
    assert.equal(wrapped.baseUrl, 'https://tracker-ports-lime-entrance.trycloudflare.com');
    assert.equal(wrapped.extractedFromNoise, true);
  }

  const withZeroWidth = normalizeAndExtractBridgeTunnelUrl(
    '\u200FPaired automatically with Studio: https://assignment-r\nocks-acceptance-tries.trycloudf\nlare.com\u200B'
  );
  assert.equal(withZeroWidth.ok, true);
  if (withZeroWidth.ok) {
    assert.equal(withZeroWidth.baseUrl, 'https://assignment-rocks-acceptance-tries.trycloudflare.com');
  }

  const truncated1 = normalizeAndExtractBridgeTunnelUrl('https://tracker-ports-');
  assert.equal(truncated1.ok, false);
  if (!truncated1.ok) assert.ok(truncated1.error.includes('ناقص'));

  const truncated2 = normalizeAndExtractBridgeTunnelUrl('https://assignment-roc');
  assert.equal(truncated2.ok, false);

  const truncated3 = normalizeAndExtractBridgeTunnelUrl('ance.trycloudflare.com');
  assert.equal(truncated3.ok, false);
  if (!truncated3.ok) assert.ok(truncated3.error.includes('ناقص'));

  const truncated4 = normalizeAndExtractBridgeTunnelUrl('lime-entrance.tryclou');
  assert.equal(truncated4.ok, false);

  assert.equal(normalizeAndExtractBridgeTunnelUrl('https://127.0.0.1:8787').ok, false);
});

test('deriveStandaloneAppUrls derives ais-pre shared URL from ais-dev origin', () => {
  const devUrls = deriveStandaloneAppUrls(
    'https://ais-dev-abc123.europe-west2.run.app'
  );
  assert.equal(devUrls.isDevPreview, true);
  assert.equal(devUrls.directAppUrl, 'https://ais-dev-abc123.europe-west2.run.app/');
  assert.equal(devUrls.sharedAppUrl, 'https://ais-pre-abc123.europe-west2.run.app/');

  const preUrls = deriveStandaloneAppUrls(
    'https://ais-pre-abc123.europe-west2.run.app'
  );
  assert.equal(preUrls.isDevPreview, false);
  assert.equal(preUrls.directAppUrl, 'https://ais-pre-abc123.europe-west2.run.app/');
  assert.equal(preUrls.sharedAppUrl, null);
});

test('computeFirstHourDiagnostics scores Viewed vs Swiped Away, Retention Loop, and Topical Relevance accurately', () => {
  const strongDiag = computeFirstHourDiagnostics({
    candidate: {
      id: 'd1',
      episodeId: 'ep-1',
      episodeTitle: 'EP 1',
      hookHeadline: 'تو الان در حالت تست هستی',
      category: 'تلنگر و چالش ذهن',
      startSec: 10,
      endSec: 48,
      flashForwardStartSec: 32,
      flashForwardEndSec: 34.5,
      flashForwardQuote: 'نکته اوج',
      scores: {
        viralPotential: 92,
        brandSafety: 95,
        verdict: 'PASS',
        hooksScore: 90,
        adviceScore: 88,
        storyScore: 84,
        cleanControversyScore: 80,
      },
      transcriptPreview: 'متن کامل',
      reasonSummary: 'دلیل',
      callouts: [{ id: 'co1', text: 'نکته اول', startSec: 5, endSec: 7, style: 'accent' }],
      visualCues: [{ id: 'vc1', title: 'رشد', motif: 'money_growth', startSec: 12, endSec: 15 }],
      ctaOverlays: [{ id: 'cta1', kind: 'subscribe', label: 'سابسکرایب کن', startSec: 30, endSec: 34 }],
      sfxCues: [{ id: 's1', timeSec: 0.1, kind: 'whoosh' }],
      youtubeSeo: {
        title: 'راز تست ۹۰ ثانیه سهیل اقتصادی #Shorts',
        titleEn: 'The 90-Second Rule That Changes Everything | Soheil Eghtesadi #Shorts',
        description: 'توضیح کوتاه فارسی درباره قانون ۹۰ ثانیه',
        descriptionEn: 'Short English explanation about the 90-second self-control rule.',
        pinnedComment: 'به نظرت درسته؟',
        tags: ['سهیل اقتصادی', 'بیزینس', 'شورتس'],
        hashtags: ['#سهیل_اقتصادی', '#Shorts'],
        hashtagsEn: ['#Shorts', '#Mindset', '#SelfImprovement'],
      },
      status: 'candidate',
    },
    settings: {
      reframeMode: 'blur_bg',
      dynamicPunchZoom: true,
      jumpCutSilence: true,
      flashForwardHook: true,
      audioMode: 'voice_sfx_bgm',
      bgmTrackId: 'doc_pulse',
      bannerStyle: 'cinematic_dark',
      captionPalette: 'amber_pop',
      watermarkHandle: '@soheil_eghtesadi',
      showCallouts: true,
      showProgressBar: true,
      normalizeLufs: true,
      exportAbVariant: false,
      enableSfx: true,
      showCtaOverlays: true,
      hookVfxPreset: 'pulse_flash',
    },
  });

  assert.ok(strongDiag.viewedVsSwipedScore >= 90);
  assert.ok(strongDiag.retentionLoopScore >= 90);
  assert.ok(strongDiag.topicalRelevanceScore >= 90);
  assert.equal(strongDiag.recommendations.length, 0);
  assert.equal(BGM_TRACK_CATALOG.length, 6);
});

test('buildHook3sUpgradePatch upgrades opening 3s hook, visual cue, SFX, and VFX preset', () => {
  const res = buildHook3sUpgradePatch({
    id: 'c-hook',
    episodeId: 'ep-1',
    episodeTitle: 'EP 1',
    hookHeadline: 'راز بزرگ درآمد دلاری و پول واقعی',
    category: 'حکمت و بیزینس',
    startSec: 10,
    endSec: 46,
    flashForwardStartSec: 18,
    flashForwardEndSec: 20.5,
    flashForwardQuote: 'پول واقعی از ارزش میاد',
    scores: {
      viralPotential: 88,
      brandSafety: 100,
      verdict: 'PASS',
      hooksScore: 88,
      adviceScore: 85,
      storyScore: 70,
      cleanControversyScore: 72,
    },
    transcriptPreview: 'درآمد دلاری برای همه ممکن نیست مگر مهارت واقعی بسازی',
    reasonSummary: 'هوک قوی مالی',
    callouts: [],
    status: 'candidate',
  });
  assert.equal(res.settingsPatch.flashForwardHook, true);
  assert.equal(res.settingsPatch.hookVfxPreset, 'zoom_burst');
  assert.ok((res.candidatePatch.callouts || []).length >= 1);
  assert.ok((res.candidatePatch.visualCues || []).length >= 1);
  assert.ok((res.candidatePatch.sfxCues || []).some((s) => s.kind === 'cash'));
});

test('buildBilingualYouTubeSeo returns combined FA/EN title, description, tags, and hashtags under 100 chars', () => {
  const seo = buildBilingualYouTubeSeo({
    id: 'c-seo',
    episodeId: 'ep-1',
    episodeTitle: 'EP 1',
    hookHeadline: 'چرا بیشتر آدم‌ها در تله مدرک دانشگاهی می‌افتند',
    category: 'تلنگر و چالش ذهن',
    startSec: 0,
    endSec: 38,
    flashForwardStartSec: 5,
    flashForwardEndSec: 7.5,
    flashForwardQuote: 'مدرک تنهایی کافی نیست',
    scores: {
      viralPotential: 86,
      brandSafety: 100,
      verdict: 'PASS',
      hooksScore: 84,
      adviceScore: 82,
      storyScore: 75,
      cleanControversyScore: 80,
    },
    transcriptPreview: 'مدرک خوبه ولی بدون مهارت به درد بازار نمی‌خوره',
    reasonSummary: 'بحث داغ بین جوانان',
    callouts: [],
    status: 'candidate',
  });
  assert.ok(seo.bilingualCombinedTitle.length <= 100);
  assert.ok(seo.bilingualCombinedTitle.includes('#Shorts'));
  assert.ok(!seo.bilingualCombinedTitle.includes('سهیل اقت '));
  assert.ok(seo.titleEn && seo.titleEn.includes('Shorts'));
  assert.ok(seo.descriptionEn && seo.descriptionEn.length > 20);
  assert.ok(seo.bilingualCombinedDescription.includes('—'));
  assert.ok((seo.hashtagsEn || []).includes('#Shorts'));
  assert.ok(seo.allTags.length >= 6);
  assert.ok(seo.pinnedCommentEn && seo.pinnedCommentEn.length > 10);
});

test('getIranPeakWindowInfo detects Tehran peak windows and next peak timestamp', () => {
  // 16:30 UTC == 20:00 IRST (Evening Peak 19:00-22:30)
  const eveningPeak = getIranPeakWindowInfo(Date.UTC(2026, 11, 15, 16, 30, 0));
  assert.equal(eveningPeak.inPeakNow, true);
  assert.equal(eveningPeak.tehranHour, 20);

  // 07:00 UTC == 10:30 IRST (Off-peak, next peak 13:15 IRST same day)
  const morningOff = getIranPeakWindowInfo(Date.UTC(2026, 11, 15, 7, 0, 0));
  assert.equal(morningOff.inPeakNow, false);
  assert.ok(morningOff.nextPeakLabel.includes('۱۳:۱۵'));
});

test('buildIranTehranPublishPlan spaces slots in future Tehran peak windows and handles presets', () => {
  // 2026-12-30 06:00 UTC == 09:30 IRST Wednesday (weekday)
  const nowMs = Date.UTC(2026, 11, 30, 6, 0, 0);
  const plan = buildIranTehranPublishPlan(5, { nowMs });
  assert.equal(plan.length, 5);
  assert.equal(plan[0].tehranTimeStr, '13:15');
  assert.equal(plan[2].tehranTimeStr, '20:30');
  assert.ok(Date.parse(plan[0].publishAtIso) > nowMs);
  for (let i = 1; i < plan.length; i++) {
    assert.ok(
      Date.parse(plan[i].publishAtIso) > Date.parse(plan[i - 1].publishAtIso),
      'Tehran schedule slots must be strictly increasing'
    );
  }
  const preset = buildZenQuickEditPresetPatch('viral_energy');
  assert.equal(preset.settingsPatch.flashForwardHook, true);
  assert.equal(preset.settingsPatch.dynamicPunchZoom, true);
  assert.equal(preset.settingsPatch.enableSfx, true);
  assert.equal(preset.settingsPatch.normalizeLufs, true);
});

test('all 5 viral retention helpers (A/B title, related video, retention learning, filler trim) work accurately', () => {
  const pair = buildAbTitlePair({ hookHeadline: 'این اشتباه پولتو می‌سوزونه' });
  assert.ok(pair.titleA.length > 5 && pair.titleB.length > 5);
  assert.notEqual(pair.titleA, pair.titleB);

  const rel = buildRelatedVideoHelper('https://www.youtube.com/watch?v=abc123XYZ89', 'اپیزود ۶۷');
  assert.ok(rel && rel.videoId === 'abc123XYZ89');
  assert.ok(rel && rel.copyText.includes('abc123XYZ89'));
  assert.equal(buildRelatedVideoHelper(''), null);

  const rec = computeRetentionWeightRecommendation(
    [
      { category: 'تلنگر و چالش ذهن', views: 150000, avgPercentViewed: 98, viewedVsSwipedPct: 78 },
      { category: 'حکمت و بیزینس', views: 12000, avgPercentViewed: 62, viewedVsSwipedPct: 54 },
    ],
    {
      hookWeight: 1.4,
      adviceWeight: 1.0,
      storyWeight: 1.1,
      controversyWeight: 1.2,
      viralControversyThreshold: 65,
      hookSensitivity: 72,
      customInstructions: '',
      targetClipCount: 5,
    }
  );
  assert.equal(rec.hasEnoughData, true);
  assert.equal(rec.topCategory, 'تلنگر و چالش ذهن');
  assert.ok((rec.tuningPatch.controversyWeight ?? 0) >= 1.8);

  const trimmed = stripPersianFillerWords([
    {
      id: 's1',
      startSec: 0,
      endSec: 3,
      text: 'اِه امروز امم راز پول را می‌گویم',
      words: [
        { word: 'اِه', startSec: 0, endSec: 0.4 },
        { word: 'امروز', startSec: 0.4, endSec: 1.0 },
        { word: 'امم', startSec: 1.0, endSec: 1.4 },
        { word: 'راز', startSec: 1.4, endSec: 1.9 },
        { word: 'پول', startSec: 1.9, endSec: 2.5 },
        { word: 'را', startSec: 2.5, endSec: 2.7 },
        { word: 'می‌گویم', startSec: 2.7, endSec: 3.0 },
      ],
    },
  ]);
  assert.equal(trimmed.removedCount, 2);
  assert.equal(trimmed.segments[0].text, 'امروز راز پول را می‌گویم');
});

test('portfolio retention fields aggregate into analytics and learning prompt context', () => {
  const entries = [
    {
      id: 'ret-1',
      episodeId: 'e1',
      episodeTitle: 'EP 1',
      clipTitle: 'کلیپ با ماندگاری بالا',
      startSec: 10,
      endSec: 46,
      platform: 'YouTube Shorts' as const,
      publishedUrl: 'https://youtube.com/shorts/r1',
      views: 190000,
      viewedVsSwipedPct: 79.4,
      avgPercentViewed: 108.5,
      milestone: '100K+' as const,
      category: 'حکمت و بیزینس',
      createdAt: '2026-12-10',
    },
  ];
  const summary = computePortfolioAnalytics(entries);
  assert.equal(summary.avgViewedVsSwipedPct, 79.4);
  assert.equal(summary.avgPercentViewed, 108.5);
  const ctx = buildLearningPromptContextFromPortfolio(entries, summary);
  assert.ok(ctx.includes('79.4%'));
  assert.ok(ctx.includes('108.5%'));
});

test('EDITOR_PRESETS provides 3 distinct editorial profiles accessible by ID', () => {
  assert.equal(EDITOR_PRESETS.length, 3);
  const fast = getEditorPresetById('fast_news');
  const cine = getEditorPresetById('cinematic_wisdom');
  const comedy = getEditorPresetById('energetic_comedy');
  assert.equal(fast.settings.bannerStyle, 'viral_yellow');
  assert.equal(cine.settings.reframeMode, 'blur_bg');
  assert.equal(comedy.settings.bgmTrackId, 'phonk_drive');
});

test('extractKeywordBrollCues aligns up to 3 non-overlapping B-Roll cues to spoken keywords', () => {
  const cues = extractKeywordBrollCues({
    hookHeadline: 'چرا پول زیاد بدون مدیریت زمان خطر دارد',
    transcript: 'اولین مشکل پول و درآمد است. بعد باید زمان و ساعت را کنترل کنی تا دچار اشتباه و شکست نشوی.',
    durationSec: 40,
    category: 'حکمت و بیزینس',
  });
  assert.ok(cues.length >= 2 && cues.length <= 3);
  assert.equal(cues[0].motif, 'money_growth');
  assert.ok(cues[1].startSec > cues[0].endSec);
  assert.ok(cues.every((c) => c.endSec <= 40 && c.searchQuery.length > 3));

  const fallback = extractKeywordBrollCues({
    hookHeadline: 'حرف مهم',
    transcript: 'متن کوتاه بدون کلیدواژه خاص',
    durationSec: 25,
    category: 'داستان و شوخی',
  });
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].motif, 'shock_meme');
});

test('computeAbVariantStats & computeNextTopicRecommendations score A vs B and feed learning prompt', () => {
  const entries = [
    {
      id: 'ab-1',
      episodeId: 'e1',
      episodeTitle: 'EP 1',
      clipTitle: 'کلیپ با قلاب قوی',
      startSec: 0,
      endSec: 36,
      platform: 'YouTube Shorts' as const,
      publishedUrl: 'https://youtube.com/shorts/a1',
      views: 145000,
      avgPercentViewed: 109,
      viewedVsSwipedPct: 81,
      variantLabel: 'A_HOOK' as const,
      milestone: '100K+' as const,
      category: 'حکمت و بیزینس',
      createdAt: '2026-12-12',
    },
    {
      id: 'ab-2',
      episodeId: 'e1',
      episodeTitle: 'EP 1',
      clipTitle: 'کلیپ بدون قلاب',
      startSec: 0,
      endSec: 38,
      platform: 'YouTube Shorts' as const,
      publishedUrl: 'https://youtube.com/shorts/b1',
      views: 42000,
      avgPercentViewed: 82,
      viewedVsSwipedPct: 62,
      variantLabel: 'B_ORIGINAL' as const,
      milestone: '10K+' as const,
      category: 'تلنگر و چالش ذهن',
      createdAt: '2026-12-12',
    },
  ];
  const ab = computeAbVariantStats(entries);
  assert.equal(ab.winner, 'A_HOOK');
  assert.equal(ab.variantA.avgViews, 145000);
  assert.equal(ab.variantB.avgViews, 42000);

  const summary = computePortfolioAnalytics(entries);
  const recs = computeNextTopicRecommendations(entries, summary);
  assert.ok(recs.length >= 2);
  assert.ok(recs[0].topic.length > 10);
  assert.ok(recs[0].hookFormula.includes('Flash-Forward'));

  const ctx = buildLearningPromptContextFromPortfolio(entries, summary);
  assert.ok(ctx.includes('تست A/B قلاب'));
  assert.ok(ctx.includes('نسخه A'));
});

test('maskPersianProfanity masks Persian, English, and consecutive profanity without touching clean words', () => {
  const clean = maskPersianProfanity('درآمد دلاری با مهارت واقعی و کسب‌وکار سالم ساخته می‌شود.');
  assert.equal(clean.hits.length, 0);
  assert.equal(clean.masked, 'درآمد دلاری با مهارت واقعی و کسب‌وکار سالم ساخته می‌شود.');

  const dirty = maskPersianProfanity('این fuck shit و بیشرف گوه کاملا اشتباه است!');
  assert.ok(dirty.hits.length >= 4);
  assert.equal(dirty.masked.includes('fuck'), false);
  assert.equal(dirty.masked.includes('shit'), false);
  assert.equal(dirty.masked.includes('بیشرف'), false);
  assert.equal(dirty.masked.includes('گوه'), false);
  assert.ok(dirty.masked.includes('***'));
});

test('parseWebVttToTranscript parses timestamps, strips HTML tags, deduplicates rolling cues, and handles empty input', () => {
  assert.deepEqual(parseWebVttToTranscript(''), { fullText: '', segments: [] });

  const sampleVtt = [
    'WEBVTT',
    'Kind: captions',
    'Language: fa',
    '',
    '00:00:01.000 --> 00:00:03.200 align:start position:0%',
    '<c>سلام</c> به همه',
    '',
    '00:00:03.200 --> 00:00:05.500',
    'سلام به همه دوستان عزیز',
    '',
    '00:00:05.600 --> 00:00:07.800',
    'سلام به همه دوستان عزیز',
    '',
    '00:00:08.000 --> 00:00:11.000',
    'راز پول واقعی &amp; مهارت است',
  ].join('\n');

  const parsed = parseWebVttToTranscript(sampleVtt);
  assert.equal(parsed.segments.length, 3);
  assert.equal(parsed.segments[0].text, 'سلام به همه');
  assert.equal(parsed.segments[0].startSec, 1);
  assert.equal(parsed.segments[1].text, 'دوستان عزیز');
  assert.equal(parsed.segments[2].text, 'راز پول واقعی & مهارت است');
  assert.ok(parsed.fullText.includes('[1s] سلام به همه'));
  assert.ok(parsed.fullText.includes('[8s] راز پول واقعی & مهارت است'));
});

test('buildProCtaStickerSchedule schedules all 6 engagement stickers cleanly after 3s hook without overlapping', () => {
  const schedule = buildProCtaStickerSchedule({
    durationSec: 46,
    callouts: [{ id: 'co1', text: 'آمار مهم', startSec: 12, endSec: 14, style: 'accent' }],
    visualCues: [{ id: 'vc1', title: 'نمودار', motif: 'chart_up', startSec: 20, endSec: 22 }],
    pinnedQuestion: 'نظرت چیه؟',
  });
  assert.equal(schedule.length, 6);
  const kinds = schedule.map((c) => c.kind);
  assert.deepEqual(kinds, ['like', 'pinned_comment', 'comment', 'share', 'subscribe', 'bell']);
  assert.ok(schedule[0].startSec >= 3.5);
  assert.ok(schedule[1].label.includes('کامنت پین‌شده'));
  for (let i = 1; i < schedule.length; i++) {
    assert.ok(schedule[i].startSec >= schedule[i - 1].endSec, 'Stickers must not overlap');
  }
  const box = computeCtaOverlayBox(0);
  assert.ok(box.x >= SHORTS_SAFE_ZONE.safeLeftX);
  assert.ok(box.x + box.width < SHORTS_SAFE_ZONE.rightRailMinX);
});




