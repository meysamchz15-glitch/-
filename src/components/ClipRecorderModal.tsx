import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  ListVideo,
  Loader2,
  MonitorPlay,
  Play,
  Radio,
  Scissors,
  Smartphone,
  Square,
  Upload,
  X,
} from 'lucide-react';
import type { ClipCandidate, MediaSourceInfo } from '../shared/types';
import { formatTimecode, type MobileQueueCue } from '../utils/clipMath';

interface ClipRecorderModalProps {
  queue: ClipCandidate[];
  youtubeVideoId: string | null;
  ytDlpAvailable: boolean;
  onClose: () => void;
  onClipCaptured: (
    source: MediaSourceInfo,
    candidate: ClipCandidate,
    isLastInQueue: boolean
  ) => void;
}

type CaptureMode = 'desktop' | 'mobile';
type RecordPhase = 'ready' | 'recording' | 'processing' | 'done' | 'error';
type MobileStagePhase = 'idle' | 'waiting' | 'sync' | 'playing' | 'gap' | 'upload_ready';

function playSyncChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 1200;
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.17);
  } catch {
    // Ignore autoplay audio context restrictions
  }
}

export const ClipRecorderModal: React.FC<ClipRecorderModalProps> = ({
  queue,
  youtubeVideoId,
  ytDlpAvailable,
  onClose,
  onClipCaptured,
}) => {
  const supportsDisplayCapture =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getDisplayMedia);

  const isMobileBrowser =
    typeof navigator !== 'undefined' &&
    (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
      !supportsDisplayCapture);

  const [mode, setMode] = useState<CaptureMode>(
    isMobileBrowser ? 'mobile' : 'desktop'
  );
  const [queueIndex, setQueueIndex] = useState(0);
  const [phase, setPhase] = useState<RecordPhase>('ready');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [sectionFetching, setSectionFetching] = useState(false);
  const [isPermissionBlocked, setIsPermissionBlocked] = useState(false);

  // Mobile Theater Auto-Stage state
  const [theaterOpen, setTheaterOpen] = useState(false);
  const [mobileStagePhase, setMobileStagePhase] = useState<MobileStagePhase>('idle');
  const [recordedCues, setRecordedCues] = useState<MobileQueueCue[]>([]);
  const [manualDelaySec, setManualDelaySec] = useState(0);
  const [mobileUploading, setMobileUploading] = useState(false);

  const playerBoxRef = useRef<HTMLDivElement | null>(null);
  const desktopIframeRef = useRef<HTMLIFrameElement | null>(null);
  const mobileIframeRef = useRef<HTMLIFrameElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const activeRecorderRef = useRef<MediaRecorder | null>(null);
  const cancelQueueRef = useRef(false);
  const mobileCancelRef = useRef(false);
  const mobileCuesRef = useRef<MobileQueueCue[]>([]);
  const mobileGalleryInputRef = useRef<HTMLInputElement | null>(null);

  const candidate = queue[queueIndex] ?? queue[0] ?? null;

  const isInIframe =
    typeof window !== 'undefined' &&
    (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

  const stopDesktopStreamAndRecorder = () => {
    cancelQueueRef.current = true;
    try {
      if (activeRecorderRef.current && activeRecorderRef.current.state === 'recording') {
        activeRecorderRef.current.stop();
      }
    } catch {
      // Ignore stop race
    }
    activeRecorderRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  const sendYouTubeCommand = (
    target: HTMLIFrameElement | null,
    func: string,
    args: unknown[] = []
  ) => {
    const win = target?.contentWindow;
    if (!win) return;
    win.postMessage(
      JSON.stringify({ event: 'command', func, args }),
      'https://www.youtube.com'
    );
  };

  useEffect(() => {
    cancelQueueRef.current = false;
    mobileCancelRef.current = false;
    setMode(isMobileBrowser ? 'mobile' : 'desktop');
    setQueueIndex(0);
    setPhase('ready');
    setElapsedSec(0);
    setErrorMsg(null);
    setStatusNote(null);
    setIsPermissionBlocked(false);
    setTheaterOpen(false);
    setMobileStagePhase('idle');
    setRecordedCues([]);
    mobileCuesRef.current = [];

    return () => {
      stopDesktopStreamAndRecorder();
      mobileCancelRef.current = true;
    };
  }, [queue, isMobileBrowser]);

  if (!candidate || !youtubeVideoId) return null;

  const targetDurationSec = Math.max(
    5,
    Math.round((candidate.endSec - candidate.startSec) * 10) / 10
  );
  const standaloneUrl =
    typeof window !== 'undefined' ? window.location.href : '#';

  const uploadSingleDesktopBlob = async (
    blob: Blob,
    filename: string,
    clip: ClipCandidate,
    isLast: boolean
  ): Promise<void> => {
    setPhase('processing');
    setErrorMsg(null);
    setStatusNote(`تبدیل «${clip.hookHeadline}» به فایل استاندارد MP4 با FFmpeg...`);

    const formData = new FormData();
    formData.append('video', blob, filename);
    formData.append('clipTitle', clip.hookHeadline);
    formData.append('startSec', String(clip.startSec));
    formData.append('endSec', String(clip.endSec));

    const res = await fetch('/api/source/upload-recorded', {
      method: 'POST',
      body: formData,
    });
    const data = await res.json();
    if (!res.ok || !data.source) {
      throw new Error(data.error || 'تبدیل ویدیوی ضبط‌شده ناموفق بود.');
    }
    onClipCaptured(data.source as MediaSourceInfo, clip, isLast);
  };

  const recordSingleFromStream = (
    stream: MediaStream,
    clip: ClipCandidate
  ): Promise<Blob> => {
    return new Promise((resolve, reject) => {
      const durationSec = Math.max(5, clip.endSec - clip.startSec);
      const preferredTypes = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
      ];
      const mimeType =
        preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const chunks: BlobPart[] = [];
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 3_200_000 })
        : new MediaRecorder(stream);

      activeRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
        }
      };

      let timerId: ReturnType<typeof setInterval> | null = null;
      const cleanupTimer = () => {
        if (timerId) {
          clearInterval(timerId);
          timerId = null;
        }
      };

      recorder.onstop = () => {
        cleanupTimer();
        sendYouTubeCommand(desktopIframeRef.current, 'pauseVideo');
        const blob = new Blob(chunks, { type: recorder.mimeType || 'video/webm' });
        if (blob.size < 2048) {
          reject(new Error('حجم ویدیوی ضبط‌شده کافی نبود. لطفاً مجدداً امتحان کنید.'));
          return;
        }
        resolve(blob);
      };

      recorder.onerror = () => {
        cleanupTimer();
        reject(new Error('خطا در ضبط جریان تصویر و صدا.'));
      };

      sendYouTubeCommand(desktopIframeRef.current, 'seekTo', [
        Math.max(0, clip.startSec),
        true,
      ]);
      sendYouTubeCommand(desktopIframeRef.current, 'playVideo');

      setTimeout(() => {
        if (cancelQueueRef.current || stream.getTracks().every((t) => t.readyState === 'ended')) {
          reject(new Error('ضبط متوقف شد.'));
          return;
        }
        recorder.start(400);
        setPhase('recording');
        setElapsedSec(0);

        const startedAt = Date.now();
        timerId = setInterval(() => {
          const sec = (Date.now() - startedAt) / 1000;
          setElapsedSec(sec);
          if (cancelQueueRef.current || sec >= durationSec + 0.45) {
            if (recorder.state === 'recording') {
              recorder.stop();
            }
          }
        }, 100);
      }, 450);
    });
  };

  const handleStartDesktopAutoQueue = async () => {
    if (!supportsDisplayCapture) {
      setMode('mobile');
      setErrorMsg(
        'مرورگر این گوشی ضبط مستقیم تب را پشتیبانی نمی‌کند؛ حالت استیج ضبط خودکار موبایل برای شما فعال شد.'
      );
      return;
    }

    cancelQueueRef.current = false;
    setErrorMsg(null);
    setIsPermissionBlocked(false);
    setStatusNote(
      'فقط یک بار همین تب را انتخاب کنید و تیک «Share tab audio / اشتراک صدای تب» را بزنید تا کل صف به‌صورت خودکار ضبط شود.'
    );

    try {
      const getDisplay = navigator.mediaDevices.getDisplayMedia.bind(
        navigator.mediaDevices
      ) as (
        constraints: DisplayMediaStreamOptions & { preferCurrentTab?: boolean }
      ) => Promise<MediaStream>;

      const stream = await getDisplay({
        video: {
          displaySurface: 'browser',
          frameRate: { ideal: 30, max: 30 },
        },
        audio: true,
        preferCurrentTab: true,
      });

      streamRef.current = stream;

      if (stream.getAudioTracks().length === 0) {
        stopDesktopStreamAndRecorder();
        if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) {
          setMode('mobile');
          setPhase('ready');
          setErrorMsg(
            'مرورگر آیفون صدای تب را بدون رکوردر سیستم نمی‌دهد. از «استیج ضبط خودکار موبایل» در این تب استفاده کنید تا با صدای کامل ضبط شود.'
          );
          return;
        }
        setPhase('error');
        setErrorMsg(
          'تیک «اشتراک صدای تب / Share tab audio» روشن نبود! لطفاً دوباره دکمه ضبط را بزنید و تیک صدا را فعال کنید تا صدای واقعی سهیل ضبط شود.'
        );
        return;
      }

      const videoTrack = stream.getVideoTracks()[0];
      const cropApi = (
        window as unknown as {
          CropTarget?: { fromElement?: (el: HTMLElement) => Promise<unknown> };
        }
      ).CropTarget;
      if (videoTrack && playerBoxRef.current && cropApi?.fromElement) {
        try {
          const target = await cropApi.fromElement(playerBoxRef.current);
          const croppable = videoTrack as unknown as {
            cropTo?: (t: unknown) => Promise<void>;
          };
          if (croppable.cropTo) {
            await croppable.cropTo(target);
          }
        } catch {
          // Graceful fallback
        }
      }

      for (let i = 0; i < queue.length; i += 1) {
        if (cancelQueueRef.current) break;
        const clip = queue[i];
        setQueueIndex(i);
        setStatusNote(
          queue.length > 1
            ? `ضبط خودکار شورتس ${i + 1} از ${queue.length}: ${formatTimecode(
                clip.startSec
              )} تا ${formatTimecode(clip.endSec)}`
            : `پخش از ${formatTimecode(clip.startSec)} تا ${formatTimecode(clip.endSec)}...`
        );

        const blob = await recordSingleFromStream(stream, clip);
        if (cancelQueueRef.current) break;

        await uploadSingleDesktopBlob(
          blob,
          `recorded_${clip.id}.webm`,
          clip,
          i === queue.length - 1
        );
      }

      stopDesktopStreamAndRecorder();
      setPhase('done');
    } catch (err) {
      stopDesktopStreamAndRecorder();
      const rawMsg = err instanceof Error ? err.message : String(err || '');
      const lower = rawMsg.toLowerCase();
      setPhase('error');

      if (
        lower.includes('permissions policy') ||
        lower.includes('disallowed') ||
        (isInIframe && (lower.includes('notallowed') || lower.includes('permission')))
      ) {
        setIsPermissionBlocked(true);
        setErrorMsg(
          'مرورگر به دلیل باز بودن برنامه داخل قاب پیش‌نمایش (Iframe)، اجازه ضبط صفحه را مسدود کرده است. روی دکمه «باز کردن در تب مستقل» کلیک کنید یا به تب «استیج ضبط موبایل» بروید.'
        );
      } else if (lower.includes('cancel') || lower.includes('denied')) {
        setErrorMsg('مجوز اشتراک صفحه لغو شد. برای شروع ضبط خودکار دوباره تلاش کنید.');
      } else {
        setErrorMsg(rawMsg || 'شروع ضبط با خطا مواجه شد.');
      }
    }
  };

  const handleStopDesktopNow = () => {
    cancelQueueRef.current = true;
    sendYouTubeCommand(desktopIframeRef.current, 'pauseVideo');
    if (activeRecorderRef.current && activeRecorderRef.current.state === 'recording') {
      activeRecorderRef.current.stop();
    } else {
      stopDesktopStreamAndRecorder();
      setPhase('ready');
    }
  };

  const handleLocalSectionYtDlp = async () => {
    setSectionFetching(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/source/yt-dlp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          youtubeUrl: `https://www.youtube.com/watch?v=${youtubeVideoId}`,
          startSec: candidate.startSec,
          endSec: candidate.endSec,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.source) {
        throw new Error(data.error || 'استخراج مستقیم این بخش انجام نشد.');
      }
      onClipCaptured(data.source as MediaSourceInfo, candidate, true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'ابزار استخراج مستقیم در دسترس نیست.'
      );
    } finally {
      setSectionFetching(false);
    }
  };

  // --- MOBILE THEATER AUTO-QUEUE LOGIC ---
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const openMobileTheaterStage = () => {
    setErrorMsg(null);
    setQueueIndex(0);
    setElapsedSec(0);
    setMobileStagePhase('waiting');
    setTheaterOpen(true);
    mobileCancelRef.current = false;
    mobileCuesRef.current = [];
  };

  const startMobileAutoSequence = async () => {
    mobileCancelRef.current = false;
    mobileCuesRef.current = [];
    setErrorMsg(null);

    // 1. Visual Emerald Calibration Slate (#00E572) + Chime for FFmpeg auto-sync
    setMobileStagePhase('sync');
    playSyncChime();
    await sleep(600);
    if (mobileCancelRef.current) return;

    const syncOriginMs = Date.now();

    for (let i = 0; i < queue.length; i += 1) {
      if (mobileCancelRef.current) break;
      const clip = queue[i];
      const clipDuration = Math.max(5, clip.endSec - clip.startSec);

      setQueueIndex(i);
      setElapsedSec(0);
      setMobileStagePhase('playing');

      sendYouTubeCommand(mobileIframeRef.current, 'seekTo', [
        Math.max(0, clip.startSec),
        true,
      ]);
      sendYouTubeCommand(mobileIframeRef.current, 'playVideo');

      // Small settle wait for seek
      await sleep(400);
      if (mobileCancelRef.current) break;

      const recStartSec = Math.max(0, (Date.now() - syncOriginMs) / 1000);
      const clipPlayStartMs = Date.now();

      while (!mobileCancelRef.current) {
        const sec = (Date.now() - clipPlayStartMs) / 1000;
        setElapsedSec(sec);
        if (sec >= clipDuration + 0.25) break;
        await sleep(100);
      }

      sendYouTubeCommand(mobileIframeRef.current, 'pauseVideo');
      const recEndSec = Math.max(
        recStartSec + 4,
        (Date.now() - syncOriginMs) / 1000
      );

      mobileCuesRef.current.push({
        clipId: clip.id,
        clipTitle: clip.hookHeadline,
        recStartSec: Math.round(recStartSec * 100) / 100,
        recEndSec: Math.round(recEndSec * 100) / 100,
        originalStartSec: clip.startSec,
        originalEndSec: clip.endSec,
      });

      if (mobileCancelRef.current) break;

      if (i < queue.length - 1) {
        setMobileStagePhase('gap');
        await sleep(1100);
      }
    }

    sendYouTubeCommand(mobileIframeRef.current, 'pauseVideo');
    setRecordedCues([...mobileCuesRef.current]);
    setTheaterOpen(false);
    setMobileStagePhase(
      mobileCuesRef.current.length > 0 ? 'upload_ready' : 'idle'
    );
  };

  const handleStopMobileStage = () => {
    mobileCancelRef.current = true;
    sendYouTubeCommand(mobileIframeRef.current, 'pauseVideo');
    setRecordedCues([...mobileCuesRef.current]);
    setTheaterOpen(false);
    setMobileStagePhase(
      mobileCuesRef.current.length > 0 ? 'upload_ready' : 'idle'
    );
  };

  const handleUploadAndSplitMobileFile = async (file: File) => {
    setMobileUploading(true);
    setErrorMsg(null);
    const activeCues: MobileQueueCue[] =
      recordedCues.length > 0
        ? recordedCues
        : queue.reduce<MobileQueueCue[]>((acc, clip) => {
            const prevEnd = acc.length > 0 ? acc[acc.length - 1].recEndSec + 1.1 : 0;
            const span = Math.max(5, clip.endSec - clip.startSec);
            acc.push({
              clipId: clip.id,
              clipTitle: clip.hookHeadline,
              recStartSec: Math.round(prevEnd * 100) / 100,
              recEndSec: Math.round((prevEnd + span) * 100) / 100,
              originalStartSec: clip.startSec,
              originalEndSec: clip.endSec,
            });
            return acc;
          }, []);

    try {
      const formData = new FormData();
      formData.append('video', file);
      formData.append('cues', JSON.stringify(activeCues));
      formData.append('manualDelaySec', String(manualDelaySec));

      const res = await fetch('/api/source/split-mobile-recording', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok || !Array.isArray(data.items) || data.items.length === 0) {
        throw new Error(
          data.error ||
            'پردازش ویدیوی موبایل ناموفق بود. مطمئن شوید صدای رسانه هنگام ضبط روشن بوده است.'
        );
      }

      const items = data.items as Array<{
        clipId: string;
        source: MediaSourceInfo;
      }>;
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        const matched =
          queue.find((c) => c.id === item.clipId) || queue[i] || candidate;
        onClipCaptured(item.source, matched, i === items.length - 1);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'آپلود و برش خودکار ویدیوی موبایل با خطا مواجه شد.'
      );
    } finally {
      setMobileUploading(false);
    }
  };

  const progressPct = Math.min(
    100,
    Math.round((elapsedSec / targetDurationSec) * 100)
  );

  // Full-Black Mobile Theater Stage Overlay for pixel-clean FFmpeg cropdetect
  if (theaterOpen) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="استیج ضبط تمام‌صفحه موبایل"
        data-testid="mobile-theater-stage"
        className="fixed inset-0 z-[70] bg-black flex flex-col justify-between px-3 py-4 sm:p-6"
      >
        {/* Top Stage Bar cleanly outside the 16:9 crop rectangle */}
        <div className="mx-auto w-full max-w-3xl flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-[#0B0D12]/90 px-3.5 py-2.5">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
              <Radio
                className={`h-3.5 w-3.5 ${
                  mobileStagePhase === 'playing' ? 'text-rose-400 animate-pulse' : ''
                }`}
                aria-hidden="true"
              />
              <span>
                شورتس {queueIndex + 1} از {queue.length}
                {mobileStagePhase === 'playing'
                  ? ` · ${elapsedSec.toFixed(1)} / ${targetDurationSec.toFixed(1)}s`
                  : mobileStagePhase === 'gap'
                    ? ' · آماده شورتس بعدی...'
                    : ''}
              </span>
            </div>
            <div className="text-xs font-bold text-slate-100 truncate">
              {candidate.hookHeadline}
            </div>
          </div>

          {mobileStagePhase === 'playing' || mobileStagePhase === 'sync' || mobileStagePhase === 'gap' ? (
            <button
              type="button"
              onClick={handleStopMobileStage}
              className="min-h-[38px] rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white shrink-0"
            >
              پایان صف
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStopMobileStage}
              className="min-h-[38px] rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-bold text-slate-200 shrink-0"
            >
              بستن
            </button>
          )}
        </div>

        {/* Pure-Black Centered 16:9 Player Target */}
        <div className="mx-auto w-full max-w-3xl">
          <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-black border border-slate-900">
            <iframe
              ref={mobileIframeRef}
              title={candidate.hookHeadline}
              src={`https://www.youtube.com/embed/${youtubeVideoId}?enablejsapi=1&start=${Math.max(
                0,
                Math.floor(candidate.startSec)
              )}&rel=0&playsinline=1`}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
              className="h-full w-full border-0"
            />

            {mobileStagePhase === 'waiting' && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[#0B0D12]/95 p-4 text-center">
                <p className="text-xs sm:text-sm font-bold text-slate-100 max-w-md leading-relaxed">
                  ۱. همین الان <strong className="text-amber-300">ضبط صفحه گوشی (Screen Record)</strong> را با <strong className="text-emerald-300">صدای رسانه</strong> روشن کنید.
                  <br />
                  ۲. سپس دکمه زیر را بزنید تا همه {queue.length} شورتس خودکار پخش شوند:
                </p>
                <button
                  type="button"
                  data-testid="start-mobile-stage-btn"
                  onClick={startMobileAutoSequence}
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-extrabold text-slate-950 hover:bg-amber-400"
                >
                  <Play className="h-4 w-4" aria-hidden="true" />
                  <span>شروع پخش خودکار صف موبایل</span>
                </button>
              </div>
            )}

            {mobileStagePhase === 'sync' && (
              <div
                data-testid="mobile-sync-slate"
                className="absolute inset-0 z-20 flex items-center justify-center bg-[#00E572]"
              >
                <span className="rounded-lg bg-black/75 px-4 py-2 text-sm font-extrabold text-white">
                  همگام‌سازی خودکار شروع ضبط...
                </span>
              </div>
            )}

            {mobileStagePhase === 'gap' && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-black">
                <span className="text-xs font-bold text-slate-400">
                  در حال انتقال به شورتس بعدی...
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Bottom Progress Strip cleanly below the 16:9 crop rectangle */}
        <div className="mx-auto w-full max-w-3xl space-y-1.5">
          <div className="h-1.5 w-full rounded-full bg-slate-900 overflow-hidden">
            <div
              className="h-full bg-amber-400 transition-all duration-100"
              style={{ width: `${mobileStagePhase === 'playing' ? progressPct : 0}%` }}
            />
          </div>
          <p className="text-center text-[11px] text-slate-500">
            پس زمینه تمام‌مشکی باعث می‌شود سرور کادر صفحه گوشی را دقیق و خودکار برش بزند.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="ضبط خودکار صف شورتس‌ها از پخش‌کننده"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-5 backdrop-blur-sm overflow-y-auto"
    >
      <div className="w-full max-w-3xl rounded-2xl border border-slate-700 bg-[#131720] shadow-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {queue.length > 1 && (
                <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 border border-amber-500/40 px-2 py-0.5 text-[11px] font-bold text-amber-300 shrink-0">
                  <ListVideo className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    شورتس {queueIndex + 1} از {queue.length}
                  </span>
                </span>
              )}
              <h2 className="text-sm sm:text-base font-extrabold text-slate-100 truncate">
                {candidate.hookHeadline}
              </h2>
            </div>
            <p className="text-[11px] text-slate-400 font-mono-num mt-0.5">
              تایم‌کد هدف: {formatTimecode(candidate.startSec)} تا{' '}
              {formatTimecode(candidate.endSec)} ({targetDurationSec.toFixed(1)} ثانیه)
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopDesktopStreamAndRecorder();
              onClose();
            }}
            aria-label="بستن پنجره ضبط"
            className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-700 bg-slate-900 flex items-center justify-center text-slate-300 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {/* Clean Mode Switcher: Mobile Auto-Stage vs Desktop Tab Capture */}
          <div
            role="tablist"
            aria-label="حالت ضبط بر اساس دستگاه"
            className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-800 bg-[#0B0D12] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'mobile'}
              onClick={() => {
                setMode('mobile');
                setErrorMsg(null);
              }}
              className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition-colors ${
                mode === 'mobile'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>استیج ضبط موبایل</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={mode === 'desktop'}
              onClick={() => {
                setMode('desktop');
                setErrorMsg(null);
              }}
              className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition-colors ${
                mode === 'desktop'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <MonitorPlay className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>ضبط خودکار تب (کامپیوتر)</span>
            </button>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200 leading-relaxed"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-400" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {mode === 'mobile' ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 space-y-2">
                <div className="text-xs sm:text-sm font-extrabold text-amber-300">
                  راهکار اختصاصی موبایل (اندروید و آیفون) — بدون نیاز به کامپیوتر
                </div>
                <p className="text-xs leading-relaxed text-slate-200">
                  مرورگرهای موبایل اجازه ضبط مخفیانه تب را نمی‌دهند؛ برای همین اینجا کادر تمام‌مشکی را باز می‌کنیم،{' '}
                  <strong>یک‌بار ضبط صفحه گوشی (با صدای رسانه)</strong> را روشن می‌کنید و اپ خودش همه {queue.length} شورتس را پشت‌سرهم پخش می‌کند. بعد همان ۱ فایل را انتخاب می‌کنید تا سرور کادر گوشی را خودکار برش بزند و به تک‌تک شورتس‌ها تقسیم کند!
                </p>
              </div>

              {mobileStagePhase === 'upload_ready' && (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-950/25 p-3.5 text-xs font-bold text-emerald-200">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>
                    پخش خودکار {recordedCues.length} شورتس ثبت شد! حالا ضبط گوشی را متوقف کنید و فایل ویدیو را پایین انتخاب کنید.
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  data-testid="open-mobile-theater-btn"
                  onClick={openMobileTheaterStage}
                  disabled={mobileUploading}
                  className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-xs sm:text-sm font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-45 transition-colors"
                >
                  <Play className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {mobileStagePhase === 'upload_ready'
                      ? `پخش مجدد صف (${queue.length} شورتس)`
                      : `۱. باز کردن استیج تمام‌صفحه (${queue.length} شورتس)`}
                  </span>
                </button>

                <input
                  ref={mobileGalleryInputRef}
                  type="file"
                  accept=".mp4,.mov,.mkv,.webm,.m4v,video/*"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadAndSplitMobileFile(f);
                  }}
                />

                <button
                  type="button"
                  data-testid="upload-mobile-recording-btn"
                  onClick={() => mobileGalleryInputRef.current?.click()}
                  disabled={mobileUploading}
                  className={`inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs sm:text-sm font-extrabold transition-colors disabled:opacity-45 ${
                    mobileStagePhase === 'upload_ready'
                      ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                      : 'border border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700'
                  }`}
                >
                  {mobileUploading ? (
                    <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                  ) : (
                    <Scissors className="h-4 w-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>
                    {mobileUploading
                      ? 'در حال برش خودکار کادر و تقسیم شورتس‌ها...'
                      : '۲. انتخاب اسکرین‌رکورد و برش خودکار'}
                  </span>
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#0B0D12] px-3.5 py-2.5 text-[11px] text-slate-400">
                <span>تنظیم تاخیر همگام‌سازی دستی (اختیاری):</span>
                <div className="flex items-center gap-1.5 font-mono-num">
                  <button
                    type="button"
                    onClick={() => setManualDelaySec((v) => Math.round((v - 0.5) * 10) / 10)}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-200"
                  >
                    -0.5s
                  </button>
                  <span className="min-w-[44px] text-center font-bold text-amber-300">
                    {manualDelaySec >= 0 ? `+${manualDelaySec}` : manualDelaySec}s
                  </span>
                  <button
                    type="button"
                    onClick={() => setManualDelaySec((v) => Math.round((v + 0.5) * 10) / 10)}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-200"
                  >
                    +0.5s
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Desktop IFrame Permission Blocker */}
              {(isInIframe || isPermissionBlocked) && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5">
                  <div className="text-xs text-amber-100 leading-relaxed">
                    <strong className="font-bold text-amber-300">نکته مرورگر برای ضبط خودکار: </strong>
                    اگر دکمه ضبط داخل قاب پیش‌نمایش مسدود شد، استودیو را در تب مستقل باز کنید تا بدون محدودیت کار کند.
                  </div>
                  <a
                    href={standaloneUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 shrink-0"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>باز کردن در تب مستقل</span>
                  </a>
                </div>
              )}

              <div
                ref={playerBoxRef}
                className="relative aspect-video w-full overflow-hidden rounded-xl border border-slate-700 bg-black"
              >
                <iframe
                  ref={desktopIframeRef}
                  title={candidate.hookHeadline}
                  src={`https://www.youtube.com/embed/${youtubeVideoId}?enablejsapi=1&start=${Math.max(
                    0,
                    Math.floor(candidate.startSec)
                  )}&rel=0`}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                  className="h-full w-full border-0"
                />
              </div>

              {phase === 'recording' && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-950/25 p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-rose-200">
                    <span className="flex items-center gap-2">
                      <Radio className="h-4 w-4 text-rose-400 animate-pulse" aria-hidden="true" />
                      <span>
                        در حال ضبط تصویر و صدای واقعی ({queueIndex + 1}/{queue.length})...
                      </span>
                    </span>
                    <span className="font-mono-num">
                      {elapsedSec.toFixed(1)} / {targetDurationSec.toFixed(1)} ثانیه
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-rose-500 transition-all duration-100"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              )}

              {phase === 'processing' && (
                <div className="flex items-center gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs font-bold text-amber-300">
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                  <span>{statusNote || 'در حال آماده‌سازی MP4 استاندارد...'}</span>
                </div>
              )}

              {statusNote && phase === 'ready' && (
                <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-[#0B0D12] p-3 text-xs text-slate-300">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>{statusNote}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5">
                {phase !== 'recording' ? (
                  <button
                    type="button"
                    onClick={handleStartDesktopAutoQueue}
                    disabled={phase === 'processing'}
                    className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-xs sm:text-sm font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-45 transition-colors"
                  >
                    <MonitorPlay className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      {queue.length > 1
                        ? `شروع ضبط خودکار پشت‌سرهم (${queue.length} شورتس با یک اجازه)`
                        : `شروع ضبط خودکار این ${Math.round(targetDurationSec)} ثانیه (با صدای تب)`}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStopDesktopNow}
                    className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-xs sm:text-sm font-extrabold text-white hover:bg-rose-500 transition-colors"
                  >
                    <Square className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>توقف ضبط صف</span>
                  </button>
                )}

                {ytDlpAvailable && (
                  <button
                    type="button"
                    onClick={handleLocalSectionYtDlp}
                    disabled={sectionFetching || phase === 'recording' || phase === 'processing'}
                    className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-bold text-slate-200 hover:bg-slate-800 disabled:opacity-45"
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {sectionFetching ? 'در حال دریافت...' : 'برش مستقیم سرور (yt-dlp)'}
                    </span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
