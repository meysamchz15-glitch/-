import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellRing,
  Brain,
  Clock,
  Coins,
  Eye,
  EyeOff,
  GraduationCap,
  MessageCircle,
  Pause,
  Pin,
  Play,
  RotateCcw,
  Share2,
  Sparkles,
  ThumbsUp,
  TrendingUp,
  Trophy,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import type {
  ClipCandidate,
  CtaKind,
  EditorSettings,
  MediaSourceInfo,
  SubtitleSegment,
  VisualMotif,
} from '../shared/types';
import {
  BGM_TRACK_CATALOG,
  computeVisualCueBox,
  computeZoomKeyframes,
  formatTimecode,
} from '../utils/clipMath';
import { playPreviewSfx } from '../utils/sfxPreview';
import brollSampleImg from '../assets/images/studio_broll_finance_1797389139476.jpg';

interface VerticalPreviewCanvasProps {
  candidate: ClipCandidate;
  mediaSource: MediaSourceInfo | null;
  youtubeVideoId?: string | null;
  settings: EditorSettings;
  subtitles: SubtitleSegment[];
  seekRequestSec: number | null;
  onSeekHandled: () => void;
  totalDurationSec: number;
  pauseForHeavyWork?: boolean;
}

function renderVisualMotifIcon(motif: VisualMotif) {
  const cls = 'h-6 w-6 text-amber-300 shrink-0';
  switch (motif) {
    case 'money_growth':
      return <Coins className={cls} aria-hidden="true" />;
    case 'brain_focus':
      return <Brain className={cls} aria-hidden="true" />;
    case 'warning_trap':
      return <AlertTriangle className="h-6 w-6 text-rose-400 shrink-0" aria-hidden="true" />;
    case 'clock_pressure':
      return <Clock className={cls} aria-hidden="true" />;
    case 'trophy_win':
      return <Trophy className={cls} aria-hidden="true" />;
    case 'degree_paper':
      return <GraduationCap className={cls} aria-hidden="true" />;
    case 'shock_meme':
      return <Sparkles className={cls} aria-hidden="true" />;
    default:
      return <TrendingUp className={cls} aria-hidden="true" />;
  }
}

function getCtaStickerStyle(kind: CtaKind): {
  border: string;
  bg: string;
  badge: string;
  text: string;
  tag?: string;
} {
  switch (kind) {
    case 'like':
      return {
        border: 'border-amber-400',
        bg: 'bg-[#0C101A]/95',
        badge: 'bg-amber-400 text-slate-950',
        text: 'text-amber-50',
      };
    case 'comment':
      return {
        border: 'border-sky-400',
        bg: 'bg-[#0C101A]/95',
        badge: 'bg-sky-400 text-slate-950',
        text: 'text-sky-50',
      };
    case 'share':
      return {
        border: 'border-emerald-400',
        bg: 'bg-[#0C101A]/95',
        badge: 'bg-emerald-400 text-slate-950',
        text: 'text-emerald-50',
      };
    case 'bell':
      return {
        border: 'border-yellow-400',
        bg: 'bg-[#0C101A]/95',
        badge: 'bg-yellow-400 text-slate-950',
        text: 'text-yellow-50',
        tag: 'همه',
      };
    case 'pinned_comment':
      return {
        border: 'border-purple-400',
        bg: 'bg-[#0C101A]/95',
        badge: 'bg-purple-500 text-white',
        text: 'text-purple-50',
      };
    default:
      return {
        border: 'border-rose-500',
        bg: 'bg-[#0C101A]/95',
        badge: 'bg-rose-500 text-white',
        text: 'text-white',
      };
  }
}

function renderCtaIcon(kind: CtaKind) {
  const cls = 'h-3.5 w-3.5 shrink-0';
  switch (kind) {
    case 'like':
      return <ThumbsUp className={cls} aria-hidden="true" />;
    case 'comment':
      return <MessageCircle className={cls} aria-hidden="true" />;
    case 'share':
      return <Share2 className={cls} aria-hidden="true" />;
    case 'bell':
      return <BellRing className={cls} aria-hidden="true" />;
    case 'pinned_comment':
      return <Pin className={cls} aria-hidden="true" />;
    default:
      return <Play className={`${cls} fill-current`} aria-hidden="true" />;
  }
}

export const VerticalPreviewCanvas: React.FC<VerticalPreviewCanvasProps> = ({
  candidate,
  mediaSource,
  youtubeVideoId,
  settings,
  subtitles,
  seekRequestSec,
  onSeekHandled,
  totalDurationSec,
  pauseForHeavyWork = false,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const bgVideoRef = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [relTime, setRelTime] = useState(0);
  const [hookLoopMode, setHookLoopMode] = useState(false);
  const [showSafeZone, setShowSafeZone] = useState(true);
  const firedCueKeysRef = useRef<Set<string>>(new Set());

  const safeDuration = Math.max(4, totalDurationSec);
  const useSingleStreamLowRam = Boolean(settings.lowRamMobileMode);

  // Pause preview playback cleanly during heavy server uploads/renders on low-RAM phones
  useEffect(() => {
    if (pauseForHeavyWork && playing) {
      setPlaying(false);
      videoRef.current?.pause();
      bgVideoRef.current?.pause();
    }
  }, [pauseForHeavyWork, playing]);

  // Sync external seek requests (e.g. clicking a subtitle line)
  useEffect(() => {
    if (seekRequestSec === null) return;
    const clamped = Math.max(0, Math.min(safeDuration, seekRequestSec));
    setRelTime(clamped);
    firedCueKeysRef.current.clear();
    if (videoRef.current && mediaSource) {
      const targetSrcTime = Math.min(
        candidate.endSec,
        candidate.startSec + clamped
      );
      videoRef.current.currentTime = targetSrcTime;
      if (bgVideoRef.current) {
        bgVideoRef.current.currentTime = targetSrcTime;
      }
    }
    onSeekHandled();
  }, [
    seekRequestSec,
    safeDuration,
    mediaSource,
    candidate.startSec,
    candidate.endSec,
    onSeekHandled,
  ]);

  // Playback loop: driven by <video> timeupdate/raf if mediaSource exists, else requestAnimationFrame timer
  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    let prevTs = performance.now();
    const hookLoopCap = Math.min(5, safeDuration);

    const tick = (now: number) => {
      const dt = (now - prevTs) / 1000;
      prevTs = now;

      if (videoRef.current && mediaSource) {
        const vTime = videoRef.current.currentTime;
        const rTime = Math.max(0, vTime - candidate.startSec);
        const reachedEnd = hookLoopMode
          ? rTime >= hookLoopCap || vTime >= candidate.endSec || videoRef.current.ended
          : vTime >= candidate.endSec || videoRef.current.ended;
        if (reachedEnd) {
          videoRef.current.currentTime = candidate.startSec;
          if (bgVideoRef.current) bgVideoRef.current.currentTime = candidate.startSec;
          setRelTime(0);
          firedCueKeysRef.current.clear();
        } else {
          setRelTime(rTime);
        }
      } else {
        setRelTime((prev) => {
          const next = prev + dt;
          const cap = hookLoopMode ? hookLoopCap : safeDuration;
          if (next >= cap) {
            firedCueKeysRef.current.clear();
            return 0;
          }
          return next;
        });
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, hookLoopMode, mediaSource, candidate.startSec, candidate.endSec, safeDuration]);

  // Trigger live Web Audio SFX stingers for hook, callouts, visualCues, ctaOverlays, and custom sfxCues
  useEffect(() => {
    if (!playing || muted || settings.enableSfx === false) return;

    const tryFire = (key: string, targetSec: number, kind: Parameters<typeof playPreviewSfx>[0]) => {
      if (Math.abs(relTime - targetSec) < 0.14 && !firedCueKeysRef.current.has(key)) {
        firedCueKeysRef.current.add(key);
        playPreviewSfx(kind);
        return true;
      }
      return false;
    };

    if (tryFire('hook-start', 0.05, 'whoosh')) return;

    if (settings.showCallouts) {
      for (const co of candidate.callouts) {
        if (tryFire(`co-${co.id}`, co.startSec, 'pop')) return;
      }
    }
    if (settings.showVisualCues !== false && candidate.visualCues) {
      for (const vc of candidate.visualCues) {
        if (tryFire(`vc-${vc.id}`, vc.startSec, 'ding')) return;
      }
    }
    if (settings.showCtaOverlays !== false && candidate.ctaOverlays) {
      for (const cta of candidate.ctaOverlays) {
        if (tryFire(`cta-${cta.id}`, cta.startSec, 'pop')) return;
      }
    }
    if (candidate.sfxCues) {
      for (const sfx of candidate.sfxCues) {
        if (tryFire(`sfx-${sfx.id}`, sfx.timeSec, sfx.kind)) return;
      }
    }
  }, [
    playing,
    muted,
    relTime,
    settings.showCallouts,
    settings.showVisualCues,
    settings.showCtaOverlays,
    settings.enableSfx,
    candidate.callouts,
    candidate.visualCues,
    candidate.ctaOverlays,
    candidate.sfxCues,
  ]);

  const togglePlay = () => {
    const next = !playing;
    if (!next) {
      setHookLoopMode(false);
    } else if (hookLoopMode) {
      setHookLoopMode(false);
    }
    setPlaying(next);
    if (videoRef.current && mediaSource) {
      if (next) {
        if (
          videoRef.current.currentTime < candidate.startSec ||
          videoRef.current.currentTime >= candidate.endSec
        ) {
          videoRef.current.currentTime = candidate.startSec;
          if (bgVideoRef.current) bgVideoRef.current.currentTime = candidate.startSec;
        }
        void videoRef.current.play().catch(() => {});
        if (bgVideoRef.current && !useSingleStreamLowRam) {
          void bgVideoRef.current.play().catch(() => {});
        }
      } else {
        videoRef.current.pause();
        bgVideoRef.current?.pause();
      }
    }
  };

  const toggleHook5sTest = () => {
    if (hookLoopMode && playing) {
      setHookLoopMode(false);
      setPlaying(false);
      videoRef.current?.pause();
      bgVideoRef.current?.pause();
      return;
    }
    setHookLoopMode(true);
    setRelTime(0);
    firedCueKeysRef.current.clear();
    if (videoRef.current && mediaSource) {
      videoRef.current.currentTime = candidate.startSec;
      if (bgVideoRef.current) bgVideoRef.current.currentTime = candidate.startSec;
      void videoRef.current.play().catch(() => {});
      if (bgVideoRef.current && !useSingleStreamLowRam) {
        void bgVideoRef.current.play().catch(() => {});
      }
    }
    setPlaying(true);
  };

  const resetPlayhead = () => {
    setHookLoopMode(false);
    setPlaying(false);
    setRelTime(0);
    firedCueKeysRef.current.clear();
    if (videoRef.current && mediaSource) {
      videoRef.current.pause();
      videoRef.current.currentTime = candidate.startSec;
    }
    if (bgVideoRef.current && mediaSource) {
      bgVideoRef.current.pause();
      bgVideoRef.current.currentTime = candidate.startSec;
    }
  };

  const zoomKeyframes = useMemo(
    () => computeZoomKeyframes(safeDuration, settings.dynamicPunchZoom),
    [safeDuration, settings.dynamicPunchZoom]
  );

  const currentZoom =
    zoomKeyframes.find((k) => relTime >= k.startSec && relTime < k.endSec)?.scale ?? 1.0;

  const activeSubtitle = subtitles.find(
    (s) => relTime >= s.startSec && relTime <= s.endSec
  );

  const activeCallout = settings.showCallouts
    ? candidate.callouts.find((c) => relTime >= c.startSec && relTime <= c.endSec)
    : undefined;

  const activeVisualCue =
    settings.showVisualCues !== false && candidate.visualCues
      ? candidate.visualCues.find((v) => relTime >= v.startSec && relTime <= v.endSec)
      : undefined;

  const visualBoxPlacement = useMemo(() => {
    if (!activeVisualCue) return null;
    return computeVisualCueBox(
      settings.subjectFocusX ?? 0.5,
      0,
      activeVisualCue.boxPosition || 'auto'
    );
  }, [activeVisualCue, settings.subjectFocusX]);

  const activeCtaCue =
    settings.showCtaOverlays !== false && candidate.ctaOverlays
      ? candidate.ctaOverlays.find((c) => relTime >= c.startSec && relTime <= c.endSec)
      : undefined;

  const isFlashForwardWindow = settings.flashForwardHook && relTime <= 2.5;

  const bannerClasses =
    settings.bannerStyle === 'viral_yellow'
      ? 'bg-yellow-400 text-zinc-950 border-zinc-950'
      : settings.bannerStyle === 'modern_glass'
        ? 'bg-slate-900/75 text-slate-50 border-white/25 backdrop-blur-md'
        : 'bg-[#111622] text-slate-50 border-amber-500';

  const highlightTextClass =
    settings.captionPalette === 'cyan_punch'
      ? 'text-[#04101C] bg-sky-400 shadow-[0_6px_18px_rgba(56,189,248,0.58)] ring-2 ring-sky-200/75'
      : settings.captionPalette === 'pure_contrast'
        ? 'text-zinc-950 bg-white shadow-[0_6px_18px_rgba(255,255,255,0.48)] ring-2 ring-amber-400'
        : 'text-zinc-950 bg-gradient-to-b from-yellow-300 to-amber-400 shadow-[0_6px_20px_rgba(250,204,21,0.55)] ring-2 ring-black/80';

  const highlightUnderlineColor =
    settings.captionPalette === 'cyan_punch'
      ? 'text-sky-300 drop-shadow-[0_0_12px_rgba(56,189,248,0.65)]'
      : settings.captionPalette === 'pure_contrast'
        ? 'text-yellow-300 underline decoration-amber-400 decoration-2 underline-offset-4'
        : 'text-yellow-300 drop-shadow-[0_0_12px_rgba(250,204,21,0.65)]';

  const progressPct = Math.min(100, Math.max(0, (relTime / safeDuration) * 100));

  const activeBgmLabel = useMemo(() => {
    if (settings.audioMode !== 'voice_sfx_bgm') return null;
    if (settings.customBgmTitle) return settings.customBgmTitle;
    const found = BGM_TRACK_CATALOG.find((t) => t.id === (settings.bgmTrackId || 'doc_pulse'));
    return found ? found.title : 'بیت مستند (-14dB داکینگ)';
  }, [settings.audioMode, settings.bgmTrackId, settings.customBgmTitle]);

  return (
    <div className="studio-card p-4 space-y-4">
      <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
        <span className="font-bold text-slate-200">
          پیش‌نمایش زنده ۹:۱۶ (۱۰۸۰×۱۹۲۰)
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSafeZone((s) => !s)}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold transition-colors ${
              showSafeZone
                ? 'border-amber-500/45 bg-amber-500/10 text-amber-300'
                : 'border-white/[0.1] bg-[#090C12] text-slate-400'
            }`}
          >
            {showSafeZone ? (
              <Eye className="h-3 w-3" aria-hidden="true" />
            ) : (
              <EyeOff className="h-3 w-3" aria-hidden="true" />
            )}
            <span>ناحیه امن شورتس</span>
          </button>
          <span className="font-mono-num">
            {formatTimecode(relTime)} / {formatTimecode(safeDuration)}
          </span>
        </div>
      </div>

      {/* 9:16 Vertical Viewport */}
      <div className="mx-auto w-full max-w-[320px]">
        <div
          data-testid="vertical-preview-frame"
          className="relative aspect-[9/16] w-full overflow-hidden rounded-2xl border border-white/[0.12] bg-[#06080C] shadow-2xl select-none"
        >
          {/* Background Layer */}
          {mediaSource ? (
            <>
              {settings.reframeMode === 'blur_bg' &&
                (useSingleStreamLowRam ? (
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 bg-[radial-gradient(circle_at_50%_42%,rgba(245,158,11,0.16),rgba(15,23,42,0.92)_62%,#07090d_100%)]"
                  />
                ) : (
                  <video
                    ref={bgVideoRef}
                    src={mediaSource.streamUrl}
                    muted
                    playsInline
                    aria-hidden="true"
                    className="absolute inset-0 h-full w-full object-cover scale-110 blur-xl opacity-65"
                  />
                ))}
              <div
                className="absolute inset-0 flex items-center justify-center transition-transform duration-300 ease-out"
                style={{ transform: `scale(${currentZoom})` }}
              >
                <video
                  ref={videoRef}
                  src={mediaSource.streamUrl}
                  muted={muted}
                  playsInline
                  style={{
                    objectPosition: `${Math.round((settings.subjectFocusX ?? 0.5) * 100)}% 50%`,
                  }}
                  className={
                    settings.reframeMode === 'full_zoom'
                      ? 'h-full w-full object-cover'
                      : 'w-full aspect-video object-cover shadow-2xl'
                  }
                />
              </div>
            </>
          ) : youtubeVideoId ? (
            <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-b from-[#171C28] via-[#10131C] to-[#080A0F]">
              <iframe
                data-testid="vertical-youtube-preview"
                title={candidate.hookHeadline}
                src={`https://www.youtube.com/embed/${youtubeVideoId}?start=${Math.max(
                  0,
                  Math.floor(candidate.startSec)
                )}&rel=0`}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                className={
                  settings.reframeMode === 'full_zoom'
                    ? 'h-full w-full border-0'
                    : 'w-full aspect-video border-0 shadow-2xl'
                }
              />
            </div>
          ) : (
            <div
              className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-b from-[#171C28] via-[#10131C] to-[#080A0F] p-6 text-center transition-transform duration-300"
              style={{ transform: `scale(${currentZoom})` }}
            >
              <div className="h-24 w-24 rounded-full border-2 border-amber-500/40 bg-amber-500/10 flex items-center justify-center mb-3">
                <span className="text-lg font-black text-amber-300">سهیل</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                پیش‌نمایش کادر ۱۶:۹ در قاب ۹:۱۶
                <br />
                برای پخش صدای واقعی ویدیو، اپیزود یوتیوب یا فایل MP4 را انتخاب کنید
              </p>
            </div>
          )}

          {/* Live 3-Second Hook VFX Preview Overlay */}
          {settings.hookVfxPreset === 'cinematic_vignette' && (
            <div
              aria-hidden="true"
              className="absolute inset-0 z-[5] pointer-events-none bg-[radial-gradient(circle_at_center,transparent_46%,rgba(0,0,0,0.68)_100%)]"
            />
          )}
          {settings.hookVfxPreset === 'pulse_flash' && relTime < 0.65 && (
            <div
              aria-hidden="true"
              className="absolute inset-0 z-[6] pointer-events-none bg-amber-100 transition-opacity duration-150"
              style={{ opacity: Math.max(0, 0.35 * (1 - relTime / 0.65)) }}
            />
          )}
          {settings.hookVfxPreset === 'rgb_glitch' && relTime < 0.75 && (
            <div
              aria-hidden="true"
              className="absolute inset-0 z-[6] pointer-events-none mix-blend-screen border-x-4 border-cyan-400/55 shadow-[inset_6px_0_0_rgba(244,63,94,0.45),inset_-6px_0_0_rgba(34,211,238,0.45)]"
            />
          )}
          {settings.hookVfxPreset === 'zoom_burst' && relTime < 2.6 && (
            <div
              aria-hidden="true"
              className="absolute inset-0 z-[5] pointer-events-none ring-2 ring-inset ring-amber-400/45 bg-amber-500/[0.04]"
            />
          )}

          {/* Top Safe Zone Hook Banner */}
          <div className="absolute left-3 right-12 top-6 z-10 flex flex-col items-center gap-1.5 pointer-events-none">
            <div
              className={`w-full rounded-xl border-2 px-3 py-2 text-center shadow-lg ${bannerClasses}`}
            >
              <p className="text-xs sm:text-sm font-black leading-snug">
                {candidate.hookHeadline}
              </p>
            </div>
            {isFlashForwardWindow && (
              <span className="rounded bg-rose-600/90 px-2 py-0.5 text-[10px] font-bold text-white">
                قلاب ۲.۵ ثانیه‌ای Flash-Forward
              </span>
            )}
          </div>

          {/* 2-Second Animated Graphic Callout Overlay (Safe Zone: clears right Shorts rail) */}
          {activeCallout && (
            <div className="absolute left-3 right-14 top-[19%] z-10 pointer-events-none animate-in fade-in slide-in-from-left-3 duration-300">
              <div
                className={`rounded-xl border px-3 py-1.5 text-center shadow-xl backdrop-blur-md ${
                  activeCallout.style === 'accent'
                    ? 'border-amber-300/60 bg-amber-500/95 text-slate-950'
                    : 'border-white/25 bg-slate-900/90 text-slate-50'
                }`}
              >
                <div className="text-[11px] font-extrabold leading-tight">{activeCallout.text}</div>
                {activeCallout.subtext && (
                  <div className="text-[9px] opacity-85 mt-0.5 leading-tight">
                    {activeCallout.subtext}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Transformative Picture-in-Box Visual Cue opposite speaker focusX */}
          {activeVisualCue && visualBoxPlacement && (
            <div
              data-testid="live-preview-visual-cue"
              className={`absolute z-10 w-[118px] pointer-events-none transition-all duration-300 ${
                visualBoxPlacement.side === 'right' ? 'right-14' : 'left-3'
              } ${activeCallout ? 'top-[34%]' : 'top-[20%]'}`}
            >
              <div className="rounded-xl border border-amber-400/55 bg-[#0E131D]/94 p-2 text-center shadow-2xl backdrop-blur-md space-y-1">
                {activeVisualCue.mediaUrl ? (
                  activeVisualCue.mediaType === 'video' && !useSingleStreamLowRam ? (
                    <video
                      src={activeVisualCue.mediaUrl}
                      autoPlay
                      loop
                      muted
                      playsInline
                      className="h-14 w-full rounded-md object-cover border border-white/15 bg-black"
                    />
                  ) : (
                    <img
                      src={
                        activeVisualCue.mediaType === 'video'
                          ? brollSampleImg
                          : activeVisualCue.mediaUrl
                      }
                      alt={activeVisualCue.title}
                      referrerPolicy="no-referrer"
                      className="h-14 w-full rounded-md object-cover border border-white/15 bg-black"
                    />
                  )
                ) : (
                  <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-lg border border-amber-400/30 bg-amber-500/10">
                    {renderVisualMotifIcon(activeVisualCue.motif)}
                  </div>
                )}
                <div className="text-[10px] font-black text-amber-300 leading-tight line-clamp-2">
                  {activeVisualCue.title}
                </div>
                {activeVisualCue.subtitle && (
                  <div className="text-[9px] text-slate-300 leading-tight line-clamp-1">
                    {activeVisualCue.subtitle}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Engagement CTA Animated Sticker cleanly above subtitles & clear of right rail */}
          {activeCtaCue && (() => {
            const st = getCtaStickerStyle(activeCtaCue.kind);
            return (
              <div
                data-testid="live-preview-cta-overlay"
                className="absolute left-3 right-14 bottom-[176px] z-10 flex justify-start pointer-events-none"
              >
                <div
                  className={`inline-flex items-center gap-1.5 rounded-xl border-2 px-2 py-1 shadow-2xl backdrop-blur-sm ${st.border} ${st.bg}`}
                >
                  <span className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${st.badge}`}>
                    {renderCtaIcon(activeCtaCue.kind)}
                  </span>
                  <span className={`text-[10px] font-black leading-tight truncate max-w-[165px] ${st.text}`}>
                    {activeCtaCue.label}
                  </span>
                  {st.tag && (
                    <span className="rounded bg-yellow-400 px-1 py-0.5 text-[8px] font-black text-slate-950 shrink-0">
                      {st.tag}
                    </span>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Kinetic Persian Subtitle Overlay strictly inside Safe Zone */}
          <div className="absolute left-3 right-14 bottom-24 z-10 flex min-h-[72px] items-center justify-center text-center pointer-events-none">
            {activeSubtitle && (() => {
              const motionStyle = settings.captionMotionStyle || 'word_pop';
              const isGoldBox = motionStyle === 'gold_box';
              const isKineticBold = motionStyle === 'kinetic_bold';
              const isWordPop = motionStyle === 'word_pop' || isKineticBold;
              return (
                <div
                  className={
                    isGoldBox
                      ? 'rounded-xl border border-amber-400/75 bg-[#080B12]/90 px-3.5 py-2 shadow-xl backdrop-blur-sm transition-all duration-150'
                      : ''
                  }
                >
                  <p
                    data-testid="live-preview-subtitle"
                    className={`${
                      isKineticBold ? 'text-lg sm:text-xl' : 'text-base sm:text-lg'
                    } font-black leading-[1.6] tracking-normal`}
                  >
                    {activeSubtitle.words.map((w, idx) => {
                      const isCurrentWord =
                        relTime >= w.startSec && relTime <= w.endSec;
                      const isSpoken = relTime > w.endSec;
                      return (
                        <span
                          key={`${activeSubtitle.id}-${idx}-${isCurrentWord ? 'active' : 'idle'}`}
                          className={`inline-block mx-[3px] px-1 rounded-md align-middle ${
                            isCurrentWord
                              ? isGoldBox
                                ? `${highlightUnderlineColor} ${
                                    isKineticBold ? 'caption-word-kinetic' : 'caption-word-pop'
                                  } caption-word-base`
                                : `${highlightTextClass} ${
                                    isKineticBold
                                      ? 'caption-word-kinetic'
                                      : isWordPop
                                        ? 'caption-word-pop'
                                        : 'scale-105'
                                  } py-0.5 px-1.5`
                              : isSpoken
                                ? 'text-white/95 caption-word-base'
                                : 'text-white/75 caption-word-base'
                          }`}
                          style={
                            isCurrentWord && !isGoldBox
                              ? { WebkitTextStroke: '0px transparent', textShadow: 'none' }
                              : undefined
                          }
                        >
                          {w.word}
                        </span>
                      );
                    })}
                  </p>
                </div>
              );
            })()}
          </div>

          {/* Fan Page Watermark Handle inside Safe Zone */}
          <div className="absolute left-3 bottom-16 z-10 flex justify-start pointer-events-none">
            <span
              dir="ltr"
              className="rounded-md bg-black/70 px-2 py-0.5 text-[10px] font-mono-num font-semibold text-amber-200 border border-white/15"
            >
              {settings.watermarkHandle || '@soheil_eghtesadi'}
            </span>
          </div>

          {/* YouTube Shorts Safe-Zone Visual Overlay Guide */}
          {showSafeZone && (
            <div aria-hidden="true" className="absolute inset-0 z-20 pointer-events-none">
              {/* Safe frame boundary */}
              <div className="absolute left-2.5 right-12 top-12 bottom-16 rounded-lg border border-dashed border-emerald-400/45" />
              <span className="absolute left-3.5 top-13 rounded bg-emerald-950/80 px-1.5 py-0.5 text-[8px] font-bold text-emerald-300 border border-emerald-400/35">
                ناحیه امن استیکر و زیرنویس
              </span>
              {/* Right Shorts action rail danger zone */}
              <div className="absolute right-1.5 bottom-16 flex flex-col items-center gap-2 opacity-75">
                {['لایک', 'دیس', 'نظر', 'ارسال', 'ریمیکس'].map((lbl) => (
                  <div key={lbl} className="flex flex-col items-center gap-0.5">
                    <div className="h-5 w-5 rounded-full border border-rose-300/60 bg-black/65" />
                    <span className="text-[7px] font-bold text-white/85">{lbl}</span>
                  </div>
                ))}
              </div>
              {/* Bottom Shorts title/channel danger zone */}
              <div className="absolute inset-x-2.5 bottom-2.5 rounded-lg border border-dashed border-rose-400/60 bg-rose-950/45 px-2.5 py-1.5 text-[8px] text-rose-100/90 flex items-center justify-between">
                <span>محدوده دکمه‌ها و عنوان یوتیوب شورتس</span>
                <span className="font-mono-num">@Channel</span>
              </div>
            </div>
          )}

          {/* Bottom Progress Bar */}
          {settings.showProgressBar && (
            <div className="absolute inset-x-0 bottom-0 z-30 h-1.5 bg-slate-900/80">
              <div
                className="h-full bg-amber-400 transition-[width] duration-75"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Transport & Scrub Controls */}
      <div className="space-y-2.5">
        <input
          type="range"
          min={0}
          max={safeDuration}
          step={0.1}
          value={relTime}
          aria-label="نوار زمان پیش‌نمایش"
          onChange={(e) => {
            const val = Number(e.target.value);
            setRelTime(val);
            firedCueKeysRef.current.clear();
            if (videoRef.current && mediaSource) {
              const target = candidate.startSec + val;
              videoRef.current.currentTime = target;
              if (bgVideoRef.current) bgVideoRef.current.currentTime = target;
            }
          }}
          className="w-full accent-amber-500"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing && !hookLoopMode ? 'توقف پیش‌نمایش' : 'پخش پیش‌نمایش'}
              className="studio-btn-3d inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#F5A623] px-3.5 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 transition-colors"
            >
              {playing && !hookLoopMode ? (
                <Pause className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{playing && !hookLoopMode ? 'توقف' : 'پخش پیش‌نمایش'}</span>
            </button>

            <button
              type="button"
              data-testid="hook-5s-test-btn"
              onClick={toggleHook5sTest}
              title="تست لوپ ۵ ثانیه ابتدایی قلاب قبل از رندر نهایی"
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-extrabold transition-colors ${
                hookLoopMode && playing
                  ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                  : 'border-amber-500/45 bg-amber-500/12 text-amber-200 hover:bg-amber-500/20'
              }`}
            >
              <Zap className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              <span>{hookLoopMode && playing ? 'توقف لوپ ۵ث' : 'تست ۵ ثانیه قلاب'}</span>
            </button>

            <button
              type="button"
              onClick={resetPlayhead}
              aria-label="بازگشت به ابتدای کلیپ"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-white/[0.1] bg-[#090C12] text-slate-200 hover:border-amber-400/50 transition-colors"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? 'وصل صدای پیش‌نمایش' : 'قطع صدای پیش‌نمایش'}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-white/[0.1] bg-[#090C12] text-slate-200 hover:border-amber-400/50 transition-colors"
          >
            {muted ? (
              <VolumeX className="h-4 w-4 text-rose-400" aria-hidden="true" />
            ) : (
              <Volume2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            )}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 pt-1 border-t border-white/[0.08]">
          <span>
            زوم فعلی: <strong className="font-mono-num text-slate-200">{currentZoom.toFixed(2)}x</strong>
            {useSingleStreamLowRam ? ' · کم‌مصرف موبایل' : ''}
          </span>
          <span className="truncate max-w-[230px]">
            صدا:{' '}
            <strong className="text-slate-200">
              {settings.audioMode === 'clean_voice_sfx'
                ? 'خالص + SFX (ساند ترندینگ)'
                : activeBgmLabel || 'سهیل + SFX + بیت (-14dB داکینگ)'}
            </strong>
          </span>
        </div>
      </div>
    </div>
  );
};
