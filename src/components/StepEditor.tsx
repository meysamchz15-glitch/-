import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  Captions,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Focus,
  Film,
  Image as ImageIcon,
  Layers,
  MonitorPlay,
  Music,
  Pause,
  Play,
  Plus,
  Scissors,
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Wand2,
  Zap,
} from 'lucide-react';
import type {
  BannerStyle,
  CaptionMotionStyle,
  CaptionPalette,
  ClipCandidate,
  CtaKind,
  CtaOverlayCue,
  EditorSettings,
  GraphicCallout,
  LibraryMediaCategory,
  MediaSourceInfo,
  SfxCue,
  StockLibraryItem,
  SubtitleSegment,
  VisualCue,
  VisualMotif,
} from '../shared/types';
import {
  buildProCtaStickerSchedule,
  buildTimelineSegments,
  computeFirstHourDiagnostics,
  CTA_STICKER_LABELS,
  deriveDefaultEditorCues,
  EDITOR_PRESETS,
  formatTimecode,
} from '../utils/clipMath';
import { VerticalPreviewCanvas } from './VerticalPreviewCanvas';
import { HookAndAudioLab } from './HookAndAudioLab';
import {
  DEFAULT_TRANSFORMATIVE_CONFIG,
  applyTransformativeConfigToSettings,
  evaluateTransformativeReadiness,
} from '../utils/transformativeShield';

interface StepEditorProps {
  candidate: ClipCandidate | null;
  mediaSource: MediaSourceInfo | null;
  youtubeVideoId?: string | null;
  settings: EditorSettings;
  onChangeSettings: (patch: Partial<EditorSettings>) => void;
  onUpdateCandidate: (patch: Partial<ClipCandidate>) => void;
  subtitles: SubtitleSegment[];
  onChangeSubtitles: (subs: SubtitleSegment[]) => void;
  extractingSubs: boolean;
  subsError: string | null;
  onExtractSubtitlesWithGemini: () => void;
  onAutoFrameSubject?: () => Promise<{
    focusX: number;
    speakerSide: string;
    reasoning: string;
  } | null>;
  autoFraming?: boolean;
  onAiEnhanceEdit?: () => Promise<void>;
  aiEnhancing?: boolean;
  aiEnhanceNote?: string | null;
  aiEnhanceError?: string | null;
  onAutoKeywordBroll?: () => Promise<void>;
  autoBrollLoading?: boolean;
  pausePreviewForHeavyWork?: boolean;
  onOpenRecorder?: () => void;
  onProceedToExport: () => void;
  onBackToHunt: () => void;
}

export const StepEditor: React.FC<StepEditorProps> = ({
  candidate,
  mediaSource,
  youtubeVideoId,
  settings,
  onChangeSettings,
  onUpdateCandidate,
  subtitles,
  onChangeSubtitles,
  extractingSubs,
  subsError,
  onExtractSubtitlesWithGemini,
  onAutoFrameSubject,
  autoFraming = false,
  onAiEnhanceEdit,
  aiEnhancing = false,
  aiEnhanceNote = null,
  aiEnhanceError = null,
  onAutoKeywordBroll,
  autoBrollLoading = false,
  pausePreviewForHeavyWork = false,
  onOpenRecorder,
  onProceedToExport,
  onBackToHunt,
}) => {
  const [seekRequestSec, setSeekRequestSec] = useState<number | null>(null);
  const [newCalloutText, setNewCalloutText] = useState('');
  const [newCalloutSubtext, setNewCalloutSubtext] = useState('');
  const [newVisualTitle, setNewVisualTitle] = useState('');
  const [newVisualMotif, setNewVisualMotif] = useState<VisualMotif>('money_growth');
  const [newCtaKind, setNewCtaKind] = useState<CtaKind>('subscribe');
  const [autoFrameNote, setAutoFrameNote] = useState<string | null>(null);

  // Copyright-free BGM preview player
  const audioPreviewRef = useRef<HTMLAudioElement | null>(null);
  const [playingAudioId, setPlayingAudioId] = useState<string | null>(null);

  // Copyright-free Stock Media Library state
  const [libCategory, setLibCategory] = useState<LibraryMediaCategory>('image');
  const [libQuery, setLibQuery] = useState('پول و اقتصاد');
  const [libItems, setLibItems] = useState<StockLibraryItem[]>([]);
  const [libLoading, setLibLoading] = useState(false);
  const [libSearched, setLibSearched] = useState(false);
  const [libError, setLibError] = useState<string | null>(null);
  const [libNotice, setLibNotice] = useState<string | null>(null);
  const [cachingItemId, setCachingItemId] = useState<string | null>(null);
  const [firstHourOptimizedMsg, setFirstHourOptimizedMsg] = useState<string | null>(null);
  const [showShieldPro, setShowShieldPro] = useState(false);

  const shieldConfig = settings.transformativeEdit ?? DEFAULT_TRANSFORMATIVE_CONFIG;
  const shieldReadiness = useMemo(
    () =>
      evaluateTransformativeReadiness({
        config: shieldConfig,
        hasSubtitles: subtitles.length > 0,
        hasBroll: Boolean(candidate?.visualCues?.some((v) => Boolean(v.mediaUrl))),
        sourceChannelLabel: settings.watermarkHandle,
      }),
    [shieldConfig, subtitles.length, candidate?.visualCues, settings.watermarkHandle]
  );

  const updateShieldConfig = (patch: Partial<typeof shieldConfig>) => {
    const nextCfg = { ...shieldConfig, ...patch };
    const nextSettings = applyTransformativeConfigToSettings(settings, nextCfg);
    onChangeSettings(nextSettings);
  };

  useEffect(() => {
    return () => {
      if (audioPreviewRef.current) {
        audioPreviewRef.current.pause();
        audioPreviewRef.current = null;
      }
    };
  }, []);

  const toggleAudioPreview = (id: string, url: string) => {
    if (playingAudioId === id && audioPreviewRef.current) {
      audioPreviewRef.current.pause();
      audioPreviewRef.current = null;
      setPlayingAudioId(null);
      return;
    }
    if (audioPreviewRef.current) {
      audioPreviewRef.current.pause();
      audioPreviewRef.current = null;
    }
    const audio = new Audio(url);
    audio.onended = () => setPlayingAudioId(null);
    audio.onerror = () => setPlayingAudioId(null);
    audioPreviewRef.current = audio;
    setPlayingAudioId(id);
    void audio.play().catch(() => setPlayingAudioId(null));
  };

  const searchLibrary = async (categoryOverride?: LibraryMediaCategory, queryOverride?: string) => {
    const targetCategory = categoryOverride ?? libCategory;
    const targetQuery = (queryOverride ?? libQuery).trim() || 'business';
    setLibLoading(true);
    setLibSearched(true);
    setLibError(null);
    setLibNotice(null);
    try {
      const res = await fetch(
        `/api/library/search?category=${encodeURIComponent(targetCategory)}&q=${encodeURIComponent(targetQuery)}`
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'جستجو در کتابخانه بدون کپی‌رایت ناموفق بود.');
      }
      setLibItems(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      setLibError(err instanceof Error ? err.message : 'خطا در اتصال به کتابخانه مدیا.');
    } finally {
      setLibLoading(false);
    }
  };

  const timelineStats = useMemo(() => {
    if (!candidate) {
      return { totalOutputSec: 35, removedSilenceSec: 0, flashForwardDurationSec: 0 };
    }
    return buildTimelineSegments({
      clipStartSec: candidate.startSec,
      clipEndSec: candidate.endSec,
      silences: mediaSource?.silences ?? [],
      jumpCutSilence: settings.jumpCutSilence,
      flashForwardHook: settings.flashForwardHook,
      flashForwardStartSec: candidate.flashForwardStartSec,
      flashForwardEndSec: candidate.flashForwardEndSec,
    });
  }, [candidate, mediaSource?.silences, settings.jumpCutSilence, settings.flashForwardHook]);

  const firstHourDiag = useMemo(() => {
    if (!candidate) return null;
    return computeFirstHourDiagnostics({ candidate, settings });
  }, [candidate, settings]);

  if (!candidate) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#131720] p-12 text-center space-y-4">
        <p className="text-base font-bold text-slate-200">
          هنوز کلیپی برای تدوین انتخاب نشده است
        </p>
        <p className="text-xs text-slate-400">
          از بخش «شکار اپیزود» یکی از لحظات طلایی را انتخاب کنید تا وارد تدوینگر ۹:۱۶ شوید.
        </p>
        <button
          type="button"
          onClick={onBackToHunt}
          className="min-h-[44px] rounded-lg bg-amber-500 px-5 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 transition-colors"
        >
          بازگشت به شکار اپیزود
        </button>
      </div>
    );
  }

  const updateSubtitleRow = (id: string, patch: Partial<SubtitleSegment>) => {
    const updated = subtitles.map((seg) => {
      if (seg.id !== id) return seg;
      const nextText = patch.text ?? seg.text;
      const nextStart = patch.startSec ?? seg.startSec;
      const nextEnd = Math.max(nextStart + 0.3, patch.endSec ?? seg.endSec);
      const wordsRaw = nextText.trim().split(/\s+/).filter(Boolean);
      const span = Math.max(0.3, nextEnd - nextStart) / Math.max(1, wordsRaw.length);
      const words = wordsRaw.map((word, idx) => ({
        word,
        startSec: Number((nextStart + idx * span).toFixed(2)),
        endSec: Number((nextStart + (idx + 1) * span).toFixed(2)),
      }));
      return {
        ...seg,
        ...patch,
        startSec: Number(nextStart.toFixed(2)),
        endSec: Number(nextEnd.toFixed(2)),
        text: nextText,
        words,
      };
    });
    onChangeSubtitles(updated);
  };

  const addCallout = () => {
    if (!newCalloutText.trim()) return;
    const item: GraphicCallout = {
      id: `co-${Date.now()}`,
      text: newCalloutText.trim(),
      subtext: newCalloutSubtext.trim() || undefined,
      startSec: 4.5,
      endSec: 7.0,
      style: 'accent',
    };
    onUpdateCandidate({ callouts: [...candidate.callouts, item] });
    setNewCalloutText('');
    setNewCalloutSubtext('');
  };

  const removeCallout = (id: string) => {
    onUpdateCandidate({
      callouts: candidate.callouts.filter((c) => c.id !== id),
    });
  };

  const addVisualCue = () => {
    if (!newVisualTitle.trim()) return;
    const item: VisualCue = {
      id: `vc-${Date.now()}`,
      title: newVisualTitle.trim(),
      subtitle: 'تصویرسازی هوشمند',
      motif: newVisualMotif,
      startSec: 6.5,
      endSec: 10.5,
      boxPosition: 'auto',
    };
    onUpdateCandidate({ visualCues: [...(candidate.visualCues || []), item] });
    setNewVisualTitle('');
  };

  const removeVisualCue = (id: string) => {
    onUpdateCandidate({
      visualCues: (candidate.visualCues || []).filter((v) => v.id !== id),
    });
  };

  const addCtaCue = () => {
    const startSec = Math.max(4, Number((timelineStats.totalOutputSec - 6).toFixed(1)));
    const item: CtaOverlayCue = {
      id: `cta-${Date.now()}`,
      kind: newCtaKind,
      label: CTA_STICKER_LABELS[newCtaKind],
      startSec,
      endSec: Number(Math.min(timelineStats.totalOutputSec - 0.4, startSec + 3.2).toFixed(1)),
    };
    onUpdateCandidate({ ctaOverlays: [...(candidate.ctaOverlays || []), item] });
  };

  const handleApplyProStickersAndFx = () => {
    const scheduled = buildProCtaStickerSchedule({
      durationSec: timelineStats.totalOutputSec,
      callouts: candidate.callouts,
      visualCues: candidate.visualCues,
      pinnedQuestion: candidate.youtubeSeo?.pinnedComment,
    });
    onChangeSettings({
      showCtaOverlays: true,
      dynamicPunchZoom: true,
      enableSfx: true,
      showProgressBar: true,
      normalizeLufs: true,
    });
    onUpdateCandidate({ ctaOverlays: scheduled });
    setFirstHourOptimizedMsg(
      `${scheduled.length} استیکر تعاملی (لایک، کامنت پین‌شده، نظر، ارسال، سابسکرایب، زنگوله) بدون همپوشانی + زوم و افکت صوتی فعال شد.`
    );
    setTimeout(() => setFirstHourOptimizedMsg(null), 4000);
  };

  const removeCtaCue = (id: string) => {
    onUpdateCandidate({
      ctaOverlays: (candidate.ctaOverlays || []).filter((c) => c.id !== id),
    });
  };

  const handleOptimizeFirstHour = () => {
    onChangeSettings({
      flashForwardHook: true,
      jumpCutSilence: true,
      dynamicPunchZoom: true,
      normalizeLufs: true,
      enableSfx: true,
      showCallouts: true,
      showProgressBar: true,
      showVisualCues: true,
      showCtaOverlays: true,
      hookVfxPreset:
        settings.hookVfxPreset && settings.hookVfxPreset !== 'none'
          ? settings.hookVfxPreset
          : 'pulse_flash',
    });
    const derived = deriveDefaultEditorCues({
      transcript: candidate.transcriptPreview,
      hookHeadline: candidate.hookHeadline,
      category: candidate.category,
      durationSec: timelineStats.totalOutputSec,
      callouts: candidate.callouts,
    });
    const nextPatch: Partial<ClipCandidate> = {};
    if ((candidate.visualCues?.length ?? 0) === 0) {
      nextPatch.visualCues = derived.visualCues;
    }
    if ((candidate.ctaOverlays?.length ?? 0) === 0) {
      nextPatch.ctaOverlays = derived.ctaOverlays;
    }
    if ((candidate.sfxCues?.length ?? 0) === 0) {
      nextPatch.sfxCues = derived.sfxCues;
    }
    if (Object.keys(nextPatch).length > 0) {
      onUpdateCandidate(nextPatch);
    }
    setFirstHourOptimizedMsg('تمام تنظیمات ضداسواپ، ریتم Loop، ولوم -14 LUFS و CTA فعال شد.');
    setTimeout(() => setFirstHourOptimizedMsg(null), 3500);
  };

  const handleAttachLibraryItem = async (item: StockLibraryItem) => {
    if (item.provider === 'studio_dsp' && item.category === 'bgm') {
      const trackId = item.id.replace('studio-bgm-', '') as NonNullable<EditorSettings['bgmTrackId']>;
      onChangeSettings({
        audioMode: 'voice_sfx_bgm',
        bgmTrackId: trackId,
        customBgmAssetId: undefined,
        customBgmTitle: undefined,
      });
      setLibNotice(`بیت استودیویی «${item.title}» روی حالت موزیک فعال شد.`);
      return;
    }

    setCachingItemId(item.id);
    setLibError(null);
    setLibNotice(null);
    try {
      const res = await fetch('/api/library/cache', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item }),
      });
      const data = await res.json();
      const cachedId = data.assetId || data.asset?.cachedAssetId;
      const cachedUrl = data.localUrl || data.asset?.cachedLocalUrl;
      const cachedCat = (data.mediaType || data.asset?.category || item.category) as LibraryMediaCategory;
      if (!res.ok || !cachedId || !cachedUrl) {
        throw new Error(data.error || 'کش سروری فایل کتابخانه انجام نشد.');
      }
      const asset = {
        cachedAssetId: cachedId as string,
        cachedLocalUrl: cachedUrl as string,
        category: cachedCat,
      };

      if (asset.category === 'image' || asset.category === 'video') {
        const cue: VisualCue = {
          id: `vc-lib-${Date.now()}`,
          title: item.title.slice(0, 32),
          subtitle: item.license || 'بدون کپی‌رایت',
          motif: 'money_growth',
          startSec: Math.min(4.5, Math.max(2.5, timelineStats.totalOutputSec * 0.15)),
          endSec: Math.min(timelineStats.totalOutputSec - 1, 10.5),
          boxPosition: 'auto',
          mediaUrl: asset.cachedLocalUrl,
          mediaType: asset.category,
          libraryAssetId: asset.cachedAssetId,
          licenseNote: item.license,
        };
        onChangeSettings({ showVisualCues: true });
        onUpdateCandidate({ visualCues: [...(candidate.visualCues || []), cue] });
        setLibNotice(`فایل «${item.title}» روی سرور بهینه شد و در کادر ۹:۱۶ قرار گرفت.`);
      } else if (asset.category === 'sfx') {
        const cue: SfxCue = {
          id: `sfx-lib-${Date.now()}`,
          timeSec: Math.min(4.0, Math.max(1.0, timelineStats.totalOutputSec * 0.12)),
          kind: 'pop',
          label: item.title.slice(0, 28),
          customAssetId: asset.cachedAssetId,
          customAudioUrl: asset.cachedLocalUrl,
        };
        onChangeSettings({ enableSfx: true });
        onUpdateCandidate({ sfxCues: [...(candidate.sfxCues || []), cue] });
        setLibNotice(`افکت صوتی «${item.title}» به میکس FFmpeg کلیپ اضافه شد.`);
      } else if (asset.category === 'bgm') {
        onChangeSettings({
          audioMode: 'voice_sfx_bgm',
          customBgmAssetId: asset.cachedAssetId,
          customBgmTitle: item.title,
        });
        setLibNotice(`موزیک «${item.title}» به‌عنوان بیت داکینگ روی صدای سهیل تنظیم شد.`);
      }
    } catch (err) {
      setLibError(err instanceof Error ? err.message : 'افزودن فایل از کتابخانه ناموفق بود.');
    } finally {
      setCachingItemId(null);
    }
  };

  return (
    <div className="space-y-6 studio-enter">
      {/* Header Strip */}
      <div className="flex flex-col gap-3 border-b border-white/[0.08] pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-100">
            تدوینگر ۹:۱۶، زیرنویس کینتیک و ساند دیزاین
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="text-slate-200 font-semibold">{candidate.hookHeadline}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-num">
              مدت نهایی تایم‌لاین: {timelineStats.totalOutputSec.toFixed(1)} ثانیه
            </span>
            {timelineStats.removedSilenceSec > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono-num text-emerald-400">
                  {timelineStats.removedSilenceSec.toFixed(1)} ثانیه سکوت حذف شد
                </span>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onProceedToExport}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#F5A623] px-5 py-2 text-sm font-black text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
        >
          <span>رفتن به رندر MP4 و بسته انتشار</span>
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {!mediaSource && youtubeVideoId && onOpenRecorder && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1 text-right">
            <div className="text-xs sm:text-sm font-extrabold text-amber-200">
              فایل خام MP4 ندارید؟ همین بازه را خودکار از پخش‌کننده ضبط کنید
            </div>
            <p className="text-[11px] text-amber-100/80 leading-relaxed">
              پخش‌کننده دقیقاً روی ثانیه شروع می‌رود، تصویر و صدای سهیل را تا ثانیه پایان ضبط و برای خروجی نهایی ۹:۱۶ آماده می‌کند.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenRecorder}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-[#F5A623] px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
          >
            <MonitorPlay className="h-4 w-4" aria-hidden="true" />
            <span>ضبط خودکار همین بازه از پخش‌کننده</span>
          </button>
        </div>
      )}

      {/* Main Split Workbench */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Controls & Timeline Column */}
        <div className="lg:col-span-7 space-y-6">
          <HookAndAudioLab
            candidate={candidate}
            settings={settings}
            onChangeSettings={onChangeSettings}
            onUpdateCandidate={onUpdateCandidate}
            onNotice={(msg) => setFirstHourOptimizedMsg(msg)}
            playingBgmId={playingAudioId}
            onPreviewBgm={toggleAudioPreview}
          />

          {/* Golden First-Hour & Retention Pre-Flight Diagnostics */}
          {firstHourDiag && (
            <section
              data-testid="first-hour-diagnostics-panel"
              className="studio-card p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className="h-5 w-5 text-emerald-400 shrink-0" aria-hidden="true" />
                  <div>
                    <h2 className="text-sm sm:text-base font-bold text-slate-100">
                      ممیزی ساعت طلایی اول، ضداسواپ و ماندگاری ({firstHourDiag.overallFirstHourScore}/100)
                    </h2>
                    <p className="text-[11px] text-slate-400">
                      پیش‌بینی رفتار الگوریتم شورتس بر پایه Viewed vs Swiped، ریتم Loop و سیگنال سئو
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  data-testid="optimize-first-hour-btn"
                  onClick={handleOptimizeFirstHour}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-3 py-1.5 text-xs font-extrabold text-emerald-300 hover:bg-emerald-500/25 transition-colors"
                >
                  <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>بهینه‌سازی خودکار ساعت اول</span>
                </button>
              </div>

              {firstHourOptimizedMsg && (
                <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-300">
                  {firstHourOptimizedMsg}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {[
                  {
                    label: 'Viewed vs Swiped',
                    score: firstHourDiag.viewedVsSwipedScore,
                    barClass: 'bg-amber-400',
                    textClass: 'text-amber-300',
                  },
                  {
                    label: 'Retention & Loop',
                    score: firstHourDiag.retentionLoopScore,
                    barClass: 'bg-emerald-400',
                    textClass: 'text-emerald-300',
                  },
                  {
                    label: 'Topical Relevance',
                    score: firstHourDiag.topicalRelevanceScore,
                    barClass: 'bg-sky-400',
                    textClass: 'text-sky-300',
                  },
                ].map((m) => (
                  <div key={m.label} className="studio-inset p-3 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span dir="ltr" className="font-mono-num text-slate-300">
                        {m.label}
                      </span>
                      <span className={`font-mono-num font-bold ${m.textClass}`}>
                        {m.score}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${m.barClass}`}
                        style={{ width: `${m.score}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-1.5">
                {firstHourDiag.checks.map((chk) => (
                  <div
                    key={chk.id}
                    className="flex items-start gap-2 rounded-lg border border-white/[0.06] bg-[#090C12] px-3 py-2 text-xs"
                  >
                    {chk.passed ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                    )}
                    <div className="min-w-0">
                      <div className={chk.passed ? 'text-slate-200 font-semibold' : 'text-amber-200 font-bold'}>
                        {chk.label}
                      </div>
                      {!chk.passed && (
                        <div className="text-[11px] text-slate-400 mt-0.5">{chk.hint}</div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Collapsible Copyright & Reused-Content Shield Pro Accordion */}
          <section className="studio-card-3d p-4 sm:p-5 space-y-3">
            <button
              type="button"
              data-testid="toggle-shield-pro-btn"
              onClick={() => setShowShieldPro((v) => !v)}
              className="flex w-full min-h-[44px] items-center justify-between gap-2 text-right"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <ShieldCheck
                  className={`h-5 w-5 shrink-0 ${
                    shieldConfig.enabled ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-100 truncate">
                    سپر ضدکپی‌رایت و محتوای تکراری (Shield Pro)
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">
                    {shieldConfig.enabled
                      ? `فعال · ${shieldReadiness.levelLabelFa}`
                      : 'خاموش — برای تدوین اصیل و کاهش ریسک باز کنید'}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`rounded-md px-2 py-0.5 text-xs font-mono-num font-black ${
                    shieldReadiness.level === 'strong'
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35'
                      : 'bg-amber-500/15 text-amber-300 border border-amber-500/35'
                  }`}
                >
                  {shieldReadiness.scorePct}%
                </span>
                {showShieldPro ? (
                  <ChevronUp className="h-4 w-4 text-slate-400" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
                )}
              </div>
            </button>

            {showShieldPro && (
              <div className="space-y-3 border-t border-white/[0.08] pt-3">
                <label className="flex items-center justify-between gap-3 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2.5 cursor-pointer">
                  <span className="text-xs font-bold text-amber-200">
                    فعال‌سازی تدوین تحول‌آفرین FFmpeg روی خروجی
                  </span>
                  <input
                    type="checkbox"
                    data-testid="editor-shield-enable-checkbox"
                    checked={shieldConfig.enabled}
                    onChange={(e) =>
                      updateShieldConfig({
                        enabled: e.target.checked,
                        sourceAttributionLabel:
                          shieldConfig.sourceAttributionLabel || settings.watermarkHandle || '',
                      })
                    }
                    className="h-4 w-4 accent-amber-500"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    {
                      key: 'antiRepeatMotion' as const,
                      label: 'حرکت پیوسته نامحسوس کادر (ضدفریم تکراری)',
                      checked: shieldConfig.antiRepeatMotion !== false,
                    },
                    {
                      key: 'audioMicroShift' as const,
                      label: 'میکرو-شیفت فرکانس صدا (-14 LUFS)',
                      checked: shieldConfig.audioMicroShift !== false,
                    },
                    {
                      key: 'autoColorGrade' as const,
                      label: 'گرید رنگ سینمایی متمایز',
                      checked: shieldConfig.autoColorGrade,
                    },
                    {
                      key: 'subtleFilmTexture' as const,
                      label: 'وینیت و تکسچر ظریف فیلم',
                      checked: shieldConfig.subtleFilmTexture,
                    },
                  ].map((item) => (
                    <label
                      key={item.key}
                      className="flex items-center gap-2 rounded-lg border border-white/[0.07] bg-[#0B0D12] px-3 py-2 text-[11px] font-semibold text-slate-200 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={item.checked}
                        disabled={!shieldConfig.enabled}
                        onChange={(e) => updateShieldConfig({ [item.key]: e.target.checked })}
                        className="h-3.5 w-3.5 accent-emerald-400 shrink-0"
                      />
                      <span>{item.label}</span>
                    </label>
                  ))}
                </div>

                <p className="text-[10px] text-slate-400 leading-relaxed">
                  {shieldReadiness.policyDisclaimerFa}
                </p>
              </div>
            )}
          </section>

          {/* 3 One-Tap Editorial Presets */}
          <section
            data-testid="editorial-presets-section"
            className="studio-card p-4 sm:p-5 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Zap className="h-4 w-4 text-amber-400" aria-hidden="true" />
                <h2 className="text-sm sm:text-base font-bold text-slate-100">
                  پروفایل‌های آماده تدوین یک‌ضرب (مخصوص سرعت موبایل)
                </h2>
              </div>
              {settings.activePresetId && (
                <span className="rounded-md border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                  پروفایل فعال
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {EDITOR_PRESETS.map((preset) => {
                const active = settings.activePresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`editorial-preset-${preset.id}`}
                    onClick={() => onChangeSettings(preset.settings)}
                    className={`text-right rounded-xl border p-3.5 transition-all ${
                      active
                        ? 'border-amber-400 bg-amber-500/15 shadow-lg shadow-amber-500/10'
                        : 'border-white/[0.08] bg-[#0B0D12] hover:border-amber-400/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-slate-100">
                        {preset.title}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          active
                            ? 'bg-amber-400 text-slate-950'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {preset.badge}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                      {preset.subtitle}
                    </p>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Smart Reframe, Jump-Cuts & Hook Banner Controls */}
          <section className="studio-card p-5 space-y-5">
            <div className="flex items-center gap-2">
              <Scissors className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <h2 className="text-base font-bold text-slate-100">
                موتور کادربندی ۹:۱۶ و ریتم تدوین پادکست
              </h2>
            </div>

            {/* Hook Headline Editable Input */}
            <div className="space-y-1.5">
              <label
                htmlFor="hook-headline-input"
                className="block text-xs font-medium text-slate-300"
              >
                تیتر بنر قلاب بالای ویدیو (منطقه امن ۱۵٪ بالایی)
              </label>
              <input
                id="hook-headline-input"
                type="text"
                value={candidate.hookHeadline}
                onChange={(e) => onUpdateCandidate({ hookHeadline: e.target.value })}
                className="min-h-[44px] w-full rounded-lg border border-slate-700 bg-[#0B0D12] px-3.5 py-2 text-sm font-bold text-slate-100 focus:border-amber-400 focus:outline-none"
              />
            </div>

            {/* Reframe & Banner Styles */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <span className="block text-xs font-medium text-slate-300">
                  حالت تبدیل کادر ۱۶:۹ به ۹:۱۶
                </span>
                <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-800 bg-[#0B0D12] p-1">
                  {[
                    { id: 'blur_bg', label: 'پس‌زمینه بلور' },
                    { id: 'full_zoom', label: 'زوم تمام‌صفحه' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        onChangeSettings({
                          reframeMode: opt.id as EditorSettings['reframeMode'],
                        })
                      }
                      className={`min-h-[38px] rounded-md px-2 text-xs font-semibold transition-colors ${
                        settings.reframeMode === opt.id
                          ? 'bg-slate-800 text-amber-300'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <span className="block text-xs font-medium text-slate-300">
                  استایل بنر قلاب بالایی
                </span>
                <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-800 bg-[#0B0D12] p-1">
                  {(
                    [
                      { id: 'cinematic_dark', label: 'تیره سینمایی' },
                      { id: 'viral_yellow', label: 'زرد وایرال' },
                      { id: 'modern_glass', label: 'شیشه‌ای مدرن' },
                    ] as Array<{ id: BannerStyle; label: string }>
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => onChangeSettings({ bannerStyle: st.id })}
                      className={`min-h-[38px] rounded-md px-1.5 text-[11px] font-semibold transition-colors ${
                        settings.bannerStyle === st.id
                          ? 'bg-slate-800 text-amber-300'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Smart Speaker Auto-Frame X Focus */}
            <div className="rounded-lg border border-slate-800/80 bg-[#0B0D12] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Focus className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  <span className="text-xs font-bold text-slate-200">
                    فوکوس هوشمند روی چهره گوینده (محور افقی:{' '}
                    <span className="font-mono-num text-amber-300">
                      {Math.round((settings.subjectFocusX ?? 0.5) * 100)}٪
                    </span>
                    )
                  </span>
                </div>

                {onAutoFrameSubject && (
                  <button
                    type="button"
                    data-testid="auto-frame-btn"
                    disabled={autoFraming || !mediaSource || Boolean(mediaSource.isTermuxRemote)}
                    title={
                      !mediaSource
                        ? 'ابتدا فایل MP4 یا نمونه استودیو را بارگذاری کنید'
                        : mediaSource.isTermuxRemote
                          ? 'ابتدا برش این کلیپ را از Termux دریافت کنید تا روی سرور قابل تحلیل باشد'
                          : 'تشخیص خودکار جایگاه گوینده با Gemini Vision'
                    }
                    onClick={async () => {
                      const res = await onAutoFrameSubject();
                      if (res) {
                        setAutoFrameNote(res.reasoning);
                      }
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-amber-500/45 bg-amber-500/10 px-3 py-1 text-xs font-bold text-amber-300 hover:bg-amber-500/20 disabled:opacity-45 transition-colors"
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{autoFraming ? 'در حال تشخیص چهره...' : 'فوکوس خودکار (Auto-Frame)'}</span>
                  </button>
                )}
              </div>

              <input
                type="range"
                min={0.15}
                max={0.85}
                step={0.02}
                value={settings.subjectFocusX ?? 0.5}
                aria-label="موقعیت افقی گوینده در کادر ۹:۱۶"
                onChange={(e) =>
                  onChangeSettings({ subjectFocusX: Number(e.target.value) })
                }
                className="w-full accent-amber-500"
              />
              <div className="flex justify-between text-[10px] text-slate-500">
                <span>چپ کادر (۱۵٪)</span>
                <span>مرکز (۵۰٪)</span>
                <span>راست کادر (۸۵٪)</span>
              </div>
              {autoFrameNote && (
                <p data-testid="auto-frame-reasoning" className="text-[11px] text-emerald-400">
                  {autoFrameNote}
                </p>
              )}
            </div>

            {/* Retention Toggles */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 border-t border-slate-800/70 pt-4">
              <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#0B0D12] px-3.5 py-2.5 cursor-pointer">
                <span className="text-xs font-medium text-slate-200">
                  زوم ضربتی متناوب (1.00x ← 1.10x هر ۴.۵ ثانیه)
                </span>
                <input
                  type="checkbox"
                  checked={settings.dynamicPunchZoom}
                  onChange={(e) =>
                    onChangeSettings({ dynamicPunchZoom: e.target.checked })
                  }
                  className="h-4 w-4 accent-amber-500"
                />
              </label>

              <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#0B0D12] px-3.5 py-2.5 cursor-pointer">
                <span className="text-xs font-medium text-slate-200">
                  پرش خودکار مکث‌های طولانی (Jump-Cut &gt;0.55s)
                </span>
                <input
                  type="checkbox"
                  checked={settings.jumpCutSilence}
                  onChange={(e) =>
                    onChangeSettings({ jumpCutSilence: e.target.checked })
                  }
                  className="h-4 w-4 accent-amber-500"
                />
              </label>

              <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#0B0D12] px-3.5 py-2.5 cursor-pointer">
                <span className="text-xs font-medium text-slate-200">
                  پیش‌نمایش اوج ۲.۵ ثانیه‌ای در ابتدا (Flash-Forward Hook)
                </span>
                <input
                  type="checkbox"
                  checked={settings.flashForwardHook}
                  onChange={(e) =>
                    onChangeSettings({ flashForwardHook: e.target.checked })
                  }
                  className="h-4 w-4 accent-amber-500"
                />
              </label>

              <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#0B0D12] px-3.5 py-2.5 cursor-pointer">
                <span className="text-xs font-medium text-slate-200">
                  نمایش نوار پیشرفت و کارت‌های گرافیکی کات‌اوت
                </span>
                <input
                  type="checkbox"
                  checked={settings.showCallouts && settings.showProgressBar}
                  onChange={(e) =>
                    onChangeSettings({
                      showCallouts: e.target.checked,
                      showProgressBar: e.target.checked,
                    })
                  }
                  className="h-4 w-4 accent-amber-500"
                />
              </label>

              <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#0B0D12] px-3.5 py-2.5 cursor-pointer sm:col-span-2">
                <span className="text-xs font-medium text-slate-200 flex items-center gap-2">
                  <Smartphone className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>حالت کم‌مصرف رم موبایل (پخش تک‌لایه‌ای سبک — مناسب گوشی‌های ۲GB مثل سامسونگ A10)</span>
                </span>
                <input
                  type="checkbox"
                  data-testid="toggle-low-ram-checkbox"
                  checked={Boolean(settings.lowRamMobileMode)}
                  onChange={(e) =>
                    onChangeSettings({ lowRamMobileMode: e.target.checked })
                  }
                  className="h-4 w-4 accent-amber-500"
                />
              </label>
            </div>
          </section>

          {/* Two-Mode Sound Design & 4 Copyright-Free BGM Stems */}
          <section className="studio-card p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Music className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <h2 className="text-base font-bold text-slate-100">
                ساند دیزاین دومود، ۶ بیت بدون کپی‌رایت و تراز صدا (-14 LUFS)
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => onChangeSettings({ audioMode: 'clean_voice_sfx' })}
                className={`text-right rounded-lg border p-3.5 transition-colors ${
                  settings.audioMode === 'clean_voice_sfx'
                    ? 'border-amber-500 bg-amber-500/10'
                    : 'border-white/[0.08] bg-[#090C12] hover:border-white/[0.16]'
                }`}
              >
                <div className="text-xs font-bold text-slate-100">
                  حالت ۱: صدای خالص سهیل + SFX (مناسب ساند ترندینگ)
                </div>
                <p className="mt-1 text-[11px] text-slate-400 leading-relaxed">
                  بدون موزیک پس‌زمینه تا در اینستاگرام/شورتس، صدای ترند بومی روی آن بگذارید و بوست الگوریتم بگیرید.
                </p>
              </button>

              <button
                type="button"
                onClick={() => onChangeSettings({ audioMode: 'voice_sfx_bgm' })}
                className={`text-right rounded-lg border p-3.5 transition-colors ${
                  settings.audioMode === 'voice_sfx_bgm'
                    ? 'border-amber-500 bg-amber-500/10'
                    : 'border-white/[0.08] bg-[#090C12] hover:border-white/[0.16]'
                }`}
              >
                <div className="text-xs font-bold text-slate-100">
                  حالت ۲: صدای سهیل + SFX + بیت استودیویی (-14dB داکینگ)
                </div>
                <p className="mt-1 text-[11px] text-slate-400 leading-relaxed">
                  بیت بدون کپی‌رایت سنتزشده در سرور که زیر صدای سهیل داک می‌شود (۱۰۰٪ امن برای مانیتایز).
                </p>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 pt-1">
              <div className="space-y-1.5">
                <label
                  htmlFor="watermark-input"
                  className="block text-xs font-medium text-slate-300"
                >
                  واترمارک فن‌پیج (پایین صفحه)
                </label>
                <input
                  id="watermark-input"
                  type="text"
                  dir="ltr"
                  value={settings.watermarkHandle}
                  onChange={(e) =>
                    onChangeSettings({ watermarkHandle: e.target.value })
                  }
                  placeholder="@soheil_eghtesadi"
                  className="min-h-[42px] w-full rounded-lg border border-slate-700 bg-[#0B0D12] px-3 py-1.5 text-xs font-mono-num text-slate-100 focus:border-amber-400 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-slate-300">
                  رنگ هایلایت کلمه فعال زیرنویس
                </span>
                <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-800 bg-[#0B0D12] p-1">
                  {(
                    [
                      { id: 'amber_pop', label: 'طلایی' },
                      { id: 'cyan_punch', label: 'فیروزه‌ای' },
                      { id: 'pure_contrast', label: 'سفید خالص' },
                    ] as Array<{ id: CaptionPalette; label: string }>
                  ).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => onChangeSettings({ captionPalette: p.id })}
                      className={`min-h-[34px] rounded text-xs font-semibold transition-colors ${
                        settings.captionPalette === p.id
                          ? 'bg-slate-800 text-amber-300'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <span className="block text-xs font-medium text-slate-300">
                  استایل حرکت زیرنویس کینتیک (پیش‌نمایش زنده + رندر FFmpeg)
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 rounded-lg border border-slate-800 bg-[#0B0D12] p-1">
                  {(
                    [
                      { id: 'word_pop', label: 'پاپ کلمه‌ای' },
                      { id: 'gold_box', label: 'باکس طلایی' },
                      { id: 'kinetic_bold', label: 'کینتیک درشت' },
                      { id: 'classic', label: 'کلاسیک ساده' },
                    ] as Array<{ id: CaptionMotionStyle; label: string }>
                  ).map((st) => {
                    const active = (settings.captionMotionStyle || 'word_pop') === st.id;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        data-testid={`caption-motion-${st.id}`}
                        onClick={() => onChangeSettings({ captionMotionStyle: st.id })}
                        className={`min-h-[38px] rounded text-xs font-bold transition-colors ${
                          active
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-400/50'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {st.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#0B0D12] px-3.5 py-2.5 cursor-pointer">
              <span className="text-xs font-medium text-slate-200">
                افکت‌های صوتی گذار و تاکید (Whoosh / Pop / Boom SFX)
              </span>
              <input
                type="checkbox"
                data-testid="toggle-sfx-checkbox"
                checked={settings.enableSfx !== false}
                onChange={(e) => onChangeSettings({ enableSfx: e.target.checked })}
                className="h-4 w-4 accent-amber-500"
              />
            </label>
          </section>

          {/* 2s Graphic Callout Cards */}
          <section className="rounded-xl border border-slate-800 bg-[#131720] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <h2 className="text-base font-bold text-slate-100">
                کارت‌های گرافیکی ۲ ثانیه‌ای (مثال‌ها و عددهای کلیدی)
              </h2>
            </div>

            <div className="space-y-2">
              {candidate.callouts.map((co) => (
                <div
                  key={co.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#0B0D12] px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-100">{co.text}</div>
                    <div className="text-[11px] text-slate-400 font-mono-num">
                      {co.startSec.toFixed(1)}s تا {co.endSec.toFixed(1)}s
                      {co.subtext ? ` · ${co.subtext}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeCallout(co.id)}
                    aria-label={`حذف کارت ${co.text}`}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded text-slate-400 hover:text-rose-400"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
              <input
                type="text"
                value={newCalloutText}
                onChange={(e) => setNewCalloutText(e.target.value)}
                placeholder="مثلاً: ۷ مدرک PhD"
                aria-label="متن کارت گرافیکی جدید"
                className="sm:col-span-5 min-h-[40px] rounded-lg border border-slate-700 bg-[#0B0D12] px-3 text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
              />
              <input
                type="text"
                value={newCalloutSubtext}
                onChange={(e) => setNewCalloutSubtext(e.target.value)}
                placeholder="توضیح کوتاه (اختیاری)"
                aria-label="زیرمتن کارت گرافیکی جدید"
                className="sm:col-span-4 min-h-[40px] rounded-lg border border-slate-700 bg-[#0B0D12] px-3 text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={addCallout}
                className="sm:col-span-3 inline-flex min-h-[40px] items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs font-semibold text-slate-100 hover:bg-slate-700"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>افزودن کارت</span>
              </button>
            </div>
          </section>

          {/* AI 2-Master Shorts Edit Director: Transformative Visuals + CTA + Extended SFX */}
          <section className="rounded-xl border border-slate-800 bg-[#131720] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-amber-400" aria-hidden="true" />
                <div>
                  <h2 className="text-base font-bold text-slate-100">
                    کارگردانی هوشمند ۲ استاد ادیت (تصویرسازی + CTA + ساند)
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    تزریق تصویرسازی بدون تداخل با چهره سهیل و افکت‌های ترنسفورمتیو استاندارد مانیتایز یوتیوب
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onAutoKeywordBroll && (
                  <button
                    type="button"
                    data-testid="auto-keyword-broll-btn"
                    disabled={autoBrollLoading || aiEnhancing}
                    onClick={() => void onAutoKeywordBroll()}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-sky-400/50 bg-sky-500/15 px-3 py-1.5 text-xs font-extrabold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50 transition-colors"
                  >
                    <Film className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {autoBrollLoading
                        ? 'در حال تطبیق B-Roll با متن...'
                        : 'تولید خودکار B-Roll روی کلمات کلیدی'}
                    </span>
                  </button>
                )}

                {onAiEnhanceEdit && (
                  <button
                    type="button"
                    data-testid="ai-enhance-edit-btn"
                    disabled={aiEnhancing || autoBrollLoading}
                    onClick={() => void onAiEnhanceEdit()}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors"
                  >
                    <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{aiEnhancing ? 'در حال کارگردانی...' : 'چیدمان خودکار ۲ استاد ادیت'}</span>
                  </button>
                )}
              </div>
            </div>

            {aiEnhanceNote && (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                {aiEnhanceNote}
              </div>
            )}
            {aiEnhanceError && (
              <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
                {aiEnhanceError}
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#0B0D12] px-3.5 py-2.5 cursor-pointer">
                <span className="text-xs font-medium text-slate-200">
                  نمایش کارت‌های تصویرسازی در کادر (Picture-in-Box)
                </span>
                <input
                  type="checkbox"
                  checked={settings.showVisualCues !== false}
                  onChange={(e) => onChangeSettings({ showVisualCues: e.target.checked })}
                  className="h-4 w-4 accent-amber-500"
                />
              </label>

              <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#0B0D12] px-3.5 py-2.5 cursor-pointer">
                <span className="text-xs font-medium text-slate-200">
                  نمایش بج تعاملی ساعت اول (Like / Subscribe CTA)
                </span>
                <input
                  type="checkbox"
                  checked={settings.showCtaOverlays !== false}
                  onChange={(e) => onChangeSettings({ showCtaOverlays: e.target.checked })}
                  className="h-4 w-4 accent-amber-500"
                />
              </label>
            </div>

            {/* Visual Cues Manager */}
            <div className="space-y-2 border-t border-slate-800/70 pt-3">
              <div className="text-xs font-bold text-slate-200">
                تصویرسازی‌ها و ویدیوهای کمکی B-Roll داخل کادر ({(candidate.visualCues || []).length})
              </div>
              <div className="space-y-1.5">
                {(candidate.visualCues || []).map((vc) => (
                  <div
                    key={vc.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#0B0D12] px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {vc.mediaUrl && vc.mediaType !== 'video' && (
                        <img
                          src={vc.mediaUrl}
                          alt={vc.title}
                          referrerPolicy="no-referrer"
                          className="h-8 w-8 rounded object-cover border border-slate-700 shrink-0"
                        />
                      )}
                      {vc.mediaUrl && vc.mediaType === 'video' && (
                        <div className="h-8 w-8 rounded border border-sky-500/40 bg-sky-500/15 flex items-center justify-center shrink-0">
                          <Film className="h-4 w-4 text-sky-300" aria-hidden="true" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-amber-300">{vc.title}</span>
                          {vc.mediaUrl && (
                            <span className="rounded bg-emerald-500/15 border border-emerald-500/35 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                              {vc.mediaType === 'video' ? 'ویدیوی کمکی متصل' : 'تصویر کمکی متصل'}
                            </span>
                          )}
                        </div>
                        <div className="font-mono-num text-[11px] text-slate-400">
                          {vc.startSec.toFixed(1)}s تا {vc.endSec.toFixed(1)}s
                          {vc.subtitle ? ` · ${vc.subtitle}` : ''}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeVisualCue(vc.id)}
                      aria-label={`حذف تصویرسازی ${vc.title}`}
                      className="text-slate-400 hover:text-rose-400 p-1 shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                <input
                  type="text"
                  value={newVisualTitle}
                  onChange={(e) => setNewVisualTitle(e.target.value)}
                  placeholder="عنوان تصویرسازی (مثلاً: اهرم ارزش بازار)"
                  aria-label="عنوان تصویرسازی جدید"
                  className="sm:col-span-5 min-h-[38px] rounded-lg border border-slate-700 bg-[#0B0D12] px-3 text-xs text-slate-100"
                />
                <select
                  value={newVisualMotif}
                  onChange={(e) => setNewVisualMotif(e.target.value as VisualMotif)}
                  aria-label="نماد تصویرسازی"
                  className="sm:col-span-4 min-h-[38px] rounded-lg border border-slate-700 bg-[#0B0D12] px-2.5 text-xs text-slate-100"
                >
                  <option value="money_growth">سکه و رشد مالی</option>
                  <option value="chart_up">نمودار صعودی</option>
                  <option value="brain_focus">ذهن و تمرکز</option>
                  <option value="clock_pressure">فشار زمان ۹۰ ثانیه</option>
                  <option value="degree_paper">مدرک در برابر مهارت</option>
                  <option value="trophy_win">پیروزی و دستاورد</option>
                  <option value="warning_trap">هشدار تله ذهنی</option>
                  <option value="shock_meme">شوک و نکته ناب</option>
                </select>
                <button
                  type="button"
                  onClick={addVisualCue}
                  className="sm:col-span-3 min-h-[38px] inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs font-semibold text-slate-100 hover:bg-slate-700"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>افزودن تصویر</span>
                </button>
              </div>
            </div>

            {/* CTA & Extended SFX Quick Bar */}
            <div className="grid grid-cols-1 gap-3 border-t border-slate-800/70 pt-3">
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                    <Bell className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                    <span>استیکرهای تعاملی ایمن ({(candidate.ctaOverlays || []).length} / 6)</span>
                  </div>
                  <button
                    type="button"
                    data-testid="auto-schedule-6-stickers-btn"
                    onClick={handleApplyProStickersAndFx}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-amber-400/55 bg-amber-500/15 px-3 text-[11px] font-extrabold text-amber-200 hover:bg-amber-500/25 transition-colors"
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>چیدمان خودکار ۶ استیکر + زوم و افکت</span>
                  </button>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  زمان‌بندی هوشمند داخل ناحیه امن یوتیوب شورتس (بدون همپوشانی با زیرنویس، کال‌اوت و دکمه‌های سمت راست).
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {(candidate.ctaOverlays || []).map((cta) => (
                    <div
                      key={cta.id}
                      data-testid={`cta-sticker-row-${cta.kind}`}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#0B0D12] px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0">
                        <div className="text-slate-200 font-semibold truncate">{cta.label}</div>
                        <div className="text-[10px] font-mono-num text-slate-400">
                          {formatTimecode(cta.startSec)} تا {formatTimecode(cta.endSec)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeCtaCue(cta.id)}
                        aria-label={`حذف CTA ${cta.label}`}
                        className="text-slate-400 hover:text-rose-400 p-1 shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex gap-1.5">
                  <select
                    value={newCtaKind}
                    onChange={(e) => setNewCtaKind(e.target.value as CtaKind)}
                    aria-label="نوع استیکر CTA"
                    className="min-h-[36px] flex-1 rounded-lg border border-slate-700 bg-[#0B0D12] px-2 text-xs text-slate-100"
                  >
                    <option value="like">لایک</option>
                    <option value="pinned_comment">شرکت در کامنت پین‌شده</option>
                    <option value="comment">کامنت و نظرسنجی</option>
                    <option value="share">ارسال برای دوستان و آشنایان</option>
                    <option value="subscribe">سابسکرایب (دنبال کردن)</option>
                    <option value="bell">فعال کردن زنگوله روی «همه»</option>
                  </select>
                  <button
                    type="button"
                    onClick={addCtaCue}
                    className="min-h-[36px] rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs font-semibold text-slate-100 hover:bg-slate-700"
                  >
                    افزودن
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Copyright-Free Stock Media Library (CC0 / Wikimedia / Server-Cached B-Roll, SFX & BGM) */}
          <section
            data-testid="stock-media-library-section"
            className="studio-card p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ImageIcon className="h-4 w-4 text-amber-400" aria-hidden="true" />
                <div>
                  <h2 className="text-base font-bold text-slate-100">
                    کتابخانه مدیای بدون کپی‌رایت (تصویر، ویدیو B-Roll، افکت و موزیک)
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    جستجو در منابع رایگان CC0 و Wikimedia — بهینه‌سازی و کش در سرور بدون فشار به رم موبایل
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 rounded-lg border border-white/[0.08] bg-[#090C12] p-1">
              {(
                [
                  { id: 'image', label: 'تصویر B-Roll' },
                  { id: 'video', label: 'ویدیو B-Roll' },
                  { id: 'sfx', label: 'افکت SFX' },
                  { id: 'bgm', label: 'موزیک BGM' },
                ] as Array<{ id: LibraryMediaCategory; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setLibCategory(tab.id);
                    void searchLibrary(tab.id, libQuery);
                  }}
                  className={`min-h-[36px] rounded-md px-2 text-xs font-bold transition-colors ${
                    libCategory === tab.id
                      ? 'bg-[#172030] text-amber-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={libQuery}
                onChange={(e) => setLibQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void searchLibrary();
                  }
                }}
                placeholder="جستجو: پول، تایمر، مغز، اقتصاد، موفقیت..."
                aria-label="جستجو در کتابخانه بدون کپی‌رایت"
                className="min-h-[40px] flex-1 rounded-lg border border-white/[0.1] bg-[#090C12] px-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
              />
              <button
                type="button"
                data-testid="library-search-btn"
                disabled={libLoading}
                onClick={() => void searchLibrary()}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-[#F5A623] px-4 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50 shrink-0"
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{libLoading ? 'در حال جستجو...' : 'جستجوی رایگان'}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {['پول و اقتصاد', 'تنش و تایمر', 'مغز و تمرکز', 'موفقیت'].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => {
                    setLibQuery(chip);
                    void searchLibrary(libCategory, chip);
                  }}
                  className="rounded-md border border-white/[0.08] bg-[#090C12] px-2.5 py-1 text-[11px] font-semibold text-slate-300 hover:border-amber-400/50 hover:text-amber-300 transition-colors"
                >
                  {chip}
                </button>
              ))}
            </div>

            {libNotice && (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                {libNotice}
              </div>
            )}
            {libError && (
              <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
                {libError}
              </div>
            )}

            {libSearched && !libLoading && !libError && libItems.length === 0 && (
              <div className="rounded-lg border border-white/[0.08] bg-[#090C12] px-3 py-3 text-xs text-slate-400">
                نتیجه‌ای یافت نشد — کلیدواژه انگلیسی یا یکی از دکمه‌های پیشنهادی بالا را امتحان کنید.
              </div>
            )}

            {libItems.length > 0 && (
              <div
                data-testid="library-results-grid"
                className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 max-h-[300px] overflow-y-auto pl-1"
              >
                {libItems.map((item) => {
                  const isPlaying = playingAudioId === `lib-${item.id}`;
                  const isAudio = item.category === 'sfx' || item.category === 'bgm';
                  return (
                    <div
                      key={item.id}
                      className="studio-inset p-2.5 flex items-center gap-2.5 justify-between"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        {item.thumbUrl && !isAudio ? (
                          <img
                            src={item.thumbUrl}
                            alt={item.title}
                            referrerPolicy="no-referrer"
                            className="h-12 w-12 shrink-0 rounded-md object-cover border border-white/[0.1] bg-black"
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => toggleAudioPreview(`lib-${item.id}`, item.previewUrl)}
                            aria-label={`پخش نمونه ${item.title}`}
                            className="h-10 w-10 shrink-0 rounded-lg border border-white/[0.1] bg-[#0E131D] flex items-center justify-center text-amber-300 hover:bg-amber-500/15"
                          >
                            {isPlaying ? (
                              <Pause className="h-4 w-4" aria-hidden="true" />
                            ) : (
                              <Play className="h-4 w-4" aria-hidden="true" />
                            )}
                          </button>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-slate-100 truncate">
                            {item.title}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate">
                            {item.license} · {item.provider}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={cachingItemId === item.id}
                        onClick={() => void handleAttachLibraryItem(item)}
                        className="min-h-[34px] shrink-0 rounded-md border border-amber-500/45 bg-amber-500/12 px-2.5 text-[11px] font-bold text-amber-300 hover:bg-amber-500/22 disabled:opacity-50"
                      >
                        {cachingItemId === item.id ? 'کش...' : 'استفاده در کلیپ'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Interactive Kinetic Persian Subtitle Editor */}
          <section className="studio-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Captions className="h-4 w-4 text-amber-400" aria-hidden="true" />
                <h2 className="text-base font-bold text-slate-100">
                  ویرایشگر زیرنویس کینتیک هم‌زمان با صدای واقعی
                </h2>
              </div>

              <button
                type="button"
                onClick={onExtractSubtitlesWithGemini}
                disabled={extractingSubs || !mediaSource || Boolean(mediaSource.isTermuxRemote)}
                title={
                  mediaSource?.isTermuxRemote
                    ? 'ابتدا برش این کلیپ را از Termux دریافت کنید تا استخراج زیرنویس دقیق فعال شود'
                    : undefined
                }
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3.5 py-1.5 text-xs font-bold text-amber-300 hover:bg-amber-500/20 disabled:opacity-45 transition-colors"
              >
                <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {extractingSubs
                    ? 'در حال استخراج تایم‌کد صوتی...'
                    : 'استخراج تایم‌کد کلمه‌ای از صدا با جیمینای'}
                </span>
              </button>
            </div>

            {subsError && (
              <div
                role="alert"
                className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200"
              >
                {subsError}
              </div>
            )}

            <div className="max-h-[340px] space-y-2 overflow-y-auto pl-1">
              {subtitles.map((seg, idx) => (
                <div
                  key={seg.id}
                  data-testid={`subtitle-row-${idx}`}
                  className="flex flex-col gap-2 rounded-lg border border-slate-800 bg-[#0B0D12] p-3 sm:flex-row sm:items-center"
                >
                  <button
                    type="button"
                    onClick={() => setSeekRequestSec(seg.startSec)}
                    title="پرش پیش‌نمایش به این زمان"
                    className="min-h-[36px] shrink-0 rounded bg-slate-900 px-2.5 py-1 text-xs font-mono-num text-amber-300 hover:bg-slate-800"
                  >
                    {formatTimecode(seg.startSec)} – {formatTimecode(seg.endSec)}
                  </button>

                  <input
                    type="text"
                    value={seg.text}
                    aria-label={`متن زیرنویس شماره ${idx + 1}`}
                    onChange={(e) =>
                      updateSubtitleRow(seg.id, { text: e.target.value })
                    }
                    className="min-h-[38px] flex-1 rounded border border-slate-800 bg-[#131720] px-2.5 py-1 text-xs font-semibold text-slate-100 focus:border-amber-400 focus:outline-none"
                  />

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        updateSubtitleRow(seg.id, {
                          startSec: Math.max(0, seg.startSec - 0.2),
                          endSec: Math.max(0.4, seg.endSec - 0.2),
                        })
                      }
                      aria-label="جلو آوردن زمان زیرنویس 0.2 ثانیه"
                      className="min-h-[34px] rounded border border-slate-700 px-2 text-[11px] font-mono-num text-slate-300 hover:bg-slate-800"
                    >
                      -0.2s
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateSubtitleRow(seg.id, {
                          startSec: seg.startSec + 0.2,
                          endSec: seg.endSec + 0.2,
                        })
                      }
                      aria-label="عقب بردن زمان زیرنویس 0.2 ثانیه"
                      className="min-h-[34px] rounded border border-slate-700 px-2 text-[11px] font-mono-num text-slate-300 hover:bg-slate-800"
                    >
                      +0.2s
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateSubtitleRow(seg.id, { isEmphasis: !seg.isEmphasis })
                      }
                      aria-label="تغییر تاکید کلمه"
                      className={`min-h-[34px] rounded px-2 text-[11px] font-semibold ${
                        seg.isEmphasis
                          ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                          : 'border border-slate-700 text-slate-400'
                      }`}
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Sticky 9:16 Live Preview Column */}
        <div className="lg:col-span-5 lg:sticky lg:top-20 space-y-4">
          <VerticalPreviewCanvas
            candidate={candidate}
            mediaSource={mediaSource}
            youtubeVideoId={youtubeVideoId}
            settings={settings}
            subtitles={subtitles}
            seekRequestSec={seekRequestSec}
            onSeekHandled={() => setSeekRequestSec(null)}
            totalDurationSec={timelineStats.totalOutputSec}
            pauseForHeavyWork={pausePreviewForHeavyWork}
          />
        </div>
      </div>
    </div>
  );
};
