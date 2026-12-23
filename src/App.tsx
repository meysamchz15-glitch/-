import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BridgeHealthCheck,
  CapturePreference,
  ChatRepairActionId,
  ClipCandidate,
  ClippedHistoryRecord,
  EditorSettings,
  EpisodeSummary,
  MediaSourceInfo,
  MobileBridgeConfig,
  PortfolioEntry,
  PromptTuningConfig,
  RenderJobResult,
  StudioLogEntry,
  StudioStep,
  SubtitleSegment,
  SystemDiagnosticReport,
  YouTubePublishRecord,
} from './shared/types';
import {
  buildSubtitlesFromTranscript,
  buildTimelineSegments,
  buildYtdlnisIntentUrl,
  deriveDefaultEditorCues,
  extractClientYouTubeId,
  rebaseCandidateToRecordedClip,
  resolveClipMediaSource,
} from './utils/clipMath';
import {
  resolveActiveEpisodeForUrl,
  shouldReuseMediaSourceForYoutube,
} from './utils/diagnostics';
import {
  describeCombinedBridgeState,
  fetchClipBlobFromTermuxDirect,
  LOCAL_TERMUX_BRIDGE_URL,
  probeLocalTermuxDirect,
  probeTermuxEndpointDirect,
} from './utils/termuxBridge';
import {
  beginClientLog,
  pushClientLog,
  refreshServerLogs,
  useStudioLogs,
} from './utils/logStore';
import { MobileBottomDock, TopBar } from './components/TopBar';
import { StepHunt } from './components/StepHunt';
import { StepEditor } from './components/StepEditor';
import { StepExport } from './components/StepExport';
import { StepPortfolio } from './components/StepPortfolio';
import { StepLogs } from './components/StepLogs';
import {
  GeminiChatbotDrawer,
  type PendingDiagnosticChatRequest,
} from './components/GeminiChatbotDrawer';
import { ClipRecorderModal } from './components/ClipRecorderModal';
import { MobileCaptureModal } from './components/MobileCaptureModal';
import { OfflineIndicator } from './components/PWAInstallControls';
import {
  clearInMemoryYouTubeToken,
  connectYouTubeWithGoogle,
  getInMemoryYouTubeToken,
} from './lib/youtubeAuth';

const LOCAL_BACKUP_KEY = 'soheil_viral_clipper_backup_v2';
const ACTIVE_YTDL_CLIP_KEY = 'soheil_active_ytdl_clip';

const DEFAULT_SETTINGS: EditorSettings = {
  reframeMode: 'blur_bg',
  dynamicPunchZoom: true,
  jumpCutSilence: true,
  flashForwardHook: true,
  audioMode: 'clean_voice_sfx',
  bgmTrackId: 'doc_pulse',
  bannerStyle: 'cinematic_dark',
  captionPalette: 'amber_pop',
  watermarkHandle: '@soheil_eghtesadi',
  showCallouts: true,
  showProgressBar: true,
  normalizeLufs: true,
  exportAbVariant: false,
  enableSfx: true,
  subjectFocusX: 0.5,
  showVisualCues: true,
  showCtaOverlays: true,
  lowRamMobileMode: typeof window !== 'undefined' ? window.innerWidth < 768 : false,
};

const DEFAULT_TUNING: PromptTuningConfig = {
  minBrandSafety: 65,
  hookWeight: 1.0,
  adviceWeight: 1.0,
  storyWeight: 1.0,
  controversyWeight: 1.0,
  customInstructions: '',
};

export const App: React.FC = () => {
  const [activeStep, setActiveStep] = useState<StudioStep>('hunt');
  const [episodes, setEpisodes] = useState<EpisodeSummary[]>([]);
  const [feedNotice, setFeedNotice] = useState('');
  const [feedLoading, setFeedLoading] = useState(false);

  const [selectedEpisode, setSelectedEpisode] = useState<EpisodeSummary | null>(null);
  const [youtubeUrlInput, setYoutubeUrlInput] = useState('');
  const [mediaSource, setMediaSource] = useState<MediaSourceInfo | null>(null);
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);

  const [tuning, setTuning] = useState<PromptTuningConfig>(DEFAULT_TUNING);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);

  const [candidates, setCandidates] = useState<ClipCandidate[]>([]);
  const [activeClipId, setActiveClipId] = useState<string | null>(null);
  const [settings, setSettings] = useState<EditorSettings>(DEFAULT_SETTINGS);
  const [subtitles, setSubtitles] = useState<SubtitleSegment[]>([]);
  const [extractingSubs, setExtractingSubs] = useState(false);
  const [subsError, setSubsError] = useState<string | null>(null);

  const [renderJob, setRenderJob] = useState<RenderJobResult | null>(null);
  const [rendering, setRendering] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);

  const [batchJobs, setBatchJobs] = useState<RenderJobResult[]>([]);
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [generatingSocial, setGeneratingSocial] = useState(false);

  const [clippedHistory, setClippedHistory] = useState<ClippedHistoryRecord[]>([]);
  const [portfolio, setPortfolio] = useState<PortfolioEntry[]>([]);
  const [recorderQueue, setRecorderQueue] = useState<ClipCandidate[]>([]);
  const [recordedSourcesByClipId, setRecordedSourcesByClipId] = useState<
    Record<string, MediaSourceInfo>
  >({});
  const [ytDlpAvailable, setYtDlpAvailable] = useState(false);
  const [serverCapabilities, setServerCapabilities] = useState<{
    ffmpegReady: boolean;
    ytDlpAvailable: boolean;
    geminiConfigured: boolean;
    youtubeApiConfigured: boolean;
  }>({
    ffmpegReady: false,
    ytDlpAvailable: false,
    geminiConfigured: false,
    youtubeApiConfigured: false,
  });
  const [importingUrl, setImportingUrl] = useState(false);
  const [autopilotRunning, setAutopilotRunning] = useState(false);
  const [autopilotStatus, setAutopilotStatus] = useState<string | null>(null);
  const [autoFraming, setAutoFraming] = useState(false);
  const [chatbotOpen, setChatbotOpen] = useState(false);

  const [mobileCaptureOpen, setMobileCaptureOpen] = useState(false);
  const [mobileBridge, setMobileBridge] = useState<MobileBridgeConfig>({
    pairingCode: '------',
    capturePreference: 'ask',
    ytdlnisEnabled: true,
    termuxEnabled: true,
  });
  const [mobileBridgeOnline, setMobileBridgeOnline] = useState(false);
  const [oneLineCommand, setOneLineCommand] = useState('');
  const [offlineCommand, setOfflineCommand] = useState('');
  const [quickRestartCommand, setQuickRestartCommand] = useState('bash ~/soheil.sh');
  const [bridgeHealthCheck, setBridgeHealthCheck] = useState<BridgeHealthCheck | undefined>(
    undefined
  );
  const [fetchingTermuxClipId, setFetchingTermuxClipId] = useState<string | null>(null);
  const [termuxFallbackPrompt, setTermuxFallbackPrompt] = useState<{
    candidate: ClipCandidate;
    errorMsg: string;
  } | null>(null);
  const [autopilotChoicePrompt, setAutopilotChoicePrompt] = useState<{
    candidateCount: number;
    termuxOnline: boolean;
  } | null>(null);
  const autopilotChoiceResolverRef = useRef<
    ((choice: 'termux' | 'ytdlnis' | 'screen_rec' | 'cancel') => void) | null
  >(null);

  const [aiEnhancing, setAiEnhancing] = useState(false);
  const [aiEnhanceNote, setAiEnhanceNote] = useState<string | null>(null);
  const [aiEnhanceError, setAiEnhanceError] = useState<string | null>(null);

  const [diagnosticsReport, setDiagnosticsReport] = useState<SystemDiagnosticReport | null>(
    null
  );
  const [scanningDiagnostics, setScanningDiagnostics] = useState(false);
  const [testingTermux, setTestingTermux] = useState(false);
  const [pendingDiagnosticRequest, setPendingDiagnosticRequest] =
    useState<PendingDiagnosticChatRequest | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const latestAnalyzeErrorRef = useRef<string | null>(null);

  const {
    logs: studioLogs,
    refresh: refreshStudioLogs,
    clearAll: clearStudioLogs,
  } = useStudioLogs(activeStep === 'logs' || autopilotRunning || analyzing || extractingSubs);

  const errorLogCount = useMemo(
    () => studioLogs.filter((l) => l.level === 'error').length,
    [studioLogs]
  );

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
    if (activeStep === 'logs') {
      void (async () => {
        try {
          const res = await fetch('/api/diagnostics/latest');
          if (res.ok) {
            const data = await res.json();
            if (data.report) {
              setDiagnosticsReport(data.report as SystemDiagnosticReport);
            }
          }
        } catch {
          // Ignore transient fetch error
        }
      })();
    }
  }, [activeStep]);

  const activeCandidate =
    candidates.find((c) => c.id === activeClipId) ?? candidates[0] ?? null;

  const activeYoutubeId = useMemo(
    () =>
      extractClientYouTubeId(youtubeUrlInput) ||
      (selectedEpisode ? extractClientYouTubeId(selectedEpisode.url) : null),
    [youtubeUrlInput, selectedEpisode]
  );

  // Persist localStorage backup for clipped history, portfolio, settings & prompt tuning
  useEffect(() => {
    try {
      localStorage.setItem(
        LOCAL_BACKUP_KEY,
        JSON.stringify({ clippedHistory, portfolio, settings, tuning })
      );
    } catch {
      // Ignore quota issues
    }
  }, [clippedHistory, portfolio, settings, tuning]);

  const refreshFeed = useCallback(async () => {
    setFeedLoading(true);
    try {
      const res = await fetch('/api/channel/episodes');
      const data = await res.json();
      if (res.ok && Array.isArray(data.episodes)) {
        setEpisodes(data.episodes);
        setFeedNotice(data.notice || '');
        if (data.episodes.length > 0) {
          setSelectedEpisode((prev) => {
            if (prev) return prev;
            const first = data.episodes[0] as EpisodeSummary;
            if (first.url) {
              setYoutubeUrlInput((u) => u || first.url);
            }
            return first;
          });
        }
      }
    } catch {
      setFeedNotice('خطا در برقراری ارتباط با سرویس فید کانال.');
    } finally {
      setFeedLoading(false);
    }
  }, []);

  const refreshBridgeStatus = useCallback(async () => {
    try {
      const [res, localProbe] = await Promise.all([
        fetch('/api/bridge/status'),
        probeLocalTermuxDirect(1200),
      ]);
      if (res.ok) {
        const data = await res.json();
        if (data.bridge) setMobileBridge(data.bridge);
        if (typeof data.oneLineCommand === 'string') {
          setOneLineCommand(data.oneLineCommand);
        }
        if (typeof data.offlineInstallCommand === 'string') {
          setOfflineCommand(data.offlineInstallCommand);
        }
        if (typeof data.quickRestartCommand === 'string') {
          setQuickRestartCommand(data.quickRestartCommand);
        }
        const serverOnline = Boolean(data.online);
        const serverCheck = data.healthCheck as BridgeHealthCheck | undefined;
        if (localProbe.reachable) {
          setMobileBridgeOnline(true);
          setBridgeHealthCheck({
            reachable: true,
            latencyMs: localProbe.latencyMs,
            mode: 'local_direct',
            checkedAt: new Date().toISOString(),
          });
        } else {
          setMobileBridgeOnline(serverOnline);
          setBridgeHealthCheck(
            serverCheck
              ? {
                  ...serverCheck,
                  mode: serverOnline ? 'server_tunnel' : undefined,
                }
              : undefined
          );
        }
      } else if (localProbe.reachable) {
        setMobileBridgeOnline(true);
        setBridgeHealthCheck({
          reachable: true,
          latencyMs: localProbe.latencyMs,
          mode: 'local_direct',
          checkedAt: new Date().toISOString(),
        });
      }
    } catch {
      const localProbe = await probeLocalTermuxDirect(1200);
      if (localProbe.reachable) {
        setMobileBridgeOnline(true);
        setBridgeHealthCheck({
          reachable: true,
          latencyMs: localProbe.latencyMs,
          mode: 'local_direct',
          checkedAt: new Date().toISOString(),
        });
      }
    }
  }, []);

  const handleRegisterBridgeTunnel = useCallback(
    async (tunnelUrl: string): Promise<{ online: boolean; healthCheck?: BridgeHealthCheck }> => {
      const res = await fetch('/api/bridge/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: mobileBridge.pairingCode,
          tunnelUrl,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'ثبت لینک تانل ترموکس انجام نشد.');
      }
      if (data.bridge) setMobileBridge(data.bridge);
      const serverOnline = Boolean(data.online);
      const serverCheck = data.healthCheck as BridgeHealthCheck | undefined;

      if (serverOnline) {
        setMobileBridgeOnline(true);
        const check: BridgeHealthCheck = {
          reachable: true,
          latencyMs: serverCheck?.latencyMs,
          mode: 'server_tunnel',
          checkedAt: serverCheck?.checkedAt || new Date().toISOString(),
        };
        setBridgeHealthCheck(check);
        void refreshStudioLogs();
        return { online: true, healthCheck: check };
      }

      // Server probe failed (e.g. egress proxy 502): check direct same-device paths in Chrome!
      const shouldProbeTunnelInBrowser = serverCheck?.technicalCode !== 'CF_1033';
      const [localProbe, browserTunnelProbe] = await Promise.all([
        probeLocalTermuxDirect(1500),
        shouldProbeTunnelInBrowser ? probeTermuxEndpointDirect(tunnelUrl, 4000) : Promise.resolve(null),
      ]);
      const combined = describeCombinedBridgeState({
        localDirect: localProbe,
        browserTunnel: browserTunnelProbe,
        serverOnline: false,
        serverError: serverCheck?.error,
        serverLatencyMs: serverCheck?.latencyMs,
        serverTechnicalCode: serverCheck?.technicalCode,
        hasTunnelUrl: true,
      });
      const finalCheck: BridgeHealthCheck = {
        reachable: combined.online,
        latencyMs: combined.latencyMs ?? serverCheck?.latencyMs,
        mode: combined.mode === 'offline' ? undefined : combined.mode,
        error: combined.online ? undefined : combined.detailText,
        technicalCode: combined.technicalCode ?? serverCheck?.technicalCode,
        checkedAt: new Date().toISOString(),
      };
      setMobileBridgeOnline(combined.online);
      setBridgeHealthCheck(finalCheck);
      if (combined.online) {
        pushClientLog({
          source: 'termux',
          level: 'success',
          stage: 'اتصال مستقیم Termux روی گوشی',
          title:
            combined.mode === 'local_direct'
              ? 'متصل مستقیم به 127.0.0.1:8787 (بدون نیاز به تانل)'
              : 'تانل از مرورگر گوشی پاسخ داد (بای‌پس پروکسی سرور)',
          detail: combined.detailText,
        });
      }
      void refreshStudioLogs();
      return {
        online: combined.online,
        healthCheck: finalCheck,
      };
    },
    [mobileBridge.pairingCode, refreshStudioLogs]
  );

  // Hydrate initial state from server + localStorage backup + PWA Share Target (?shared=1)
  useEffect(() => {
    try {
      const saved = localStorage.getItem(LOCAL_BACKUP_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.settings) setSettings({ ...DEFAULT_SETTINGS, ...parsed.settings });
        if (parsed.tuning) setTuning({ ...DEFAULT_TUNING, ...parsed.tuning });
        if (Array.isArray(parsed.clippedHistory)) setClippedHistory(parsed.clippedHistory);
        if (Array.isArray(parsed.portfolio)) setPortfolio(parsed.portfolio);
      }
    } catch {
      // Ignore local parse error
    }

    void (async () => {
      let loadedCandidates: ClipCandidate[] = [];
      try {
        const res = await fetch('/api/state');
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.episodes) && data.episodes.length > 0) {
            setEpisodes(data.episodes);
            const first = data.episodes[0] as EpisodeSummary;
            setSelectedEpisode(first);
            if (first.url) setYoutubeUrlInput(first.url);
          }
          if (Array.isArray(data.sources) && data.sources.length > 0) {
            setMediaSource(data.sources[data.sources.length - 1]);
          }
          const allStoredCandidates = Object.values(
            (data.candidatesByEpisode || {}) as Record<string, ClipCandidate[]>
          ).flat();
          if (allStoredCandidates.length > 0) {
            loadedCandidates = allStoredCandidates;
            setCandidates(allStoredCandidates);
          }
          if (Array.isArray(data.clippedHistory)) {
            setClippedHistory(data.clippedHistory);
          }
          if (Array.isArray(data.portfolio)) {
            setPortfolio(data.portfolio);
          }
          if (data.mobileBridge) {
            setMobileBridge(data.mobileBridge);
          }
        }
      } catch {
        // Already hydrated from localStorage if available
      }
      try {
        const healthRes = await fetch('/api/health');
        if (healthRes.ok) {
          const h = await healthRes.json();
          setYtDlpAvailable(Boolean(h.ytDlpAvailable));
          setServerCapabilities({
            ffmpegReady: Boolean(h.ffmpegReady),
            ytDlpAvailable: Boolean(h.ytDlpAvailable),
            geminiConfigured: Boolean(h.geminiConfigured),
            youtubeApiConfigured: Boolean(h.youtubeApiConfigured),
          });
        }
      } catch {
        // Ignore transient health error
      }
      await refreshBridgeStatus();
      await refreshFeed();

      // Consume pending PWA Share Target video from IndexedDB if ?shared=1
      if (typeof window !== 'undefined' && window.location.search.includes('shared=1')) {
        try {
          const sharedFile = await new Promise<File | Blob | null>((resolve) => {
            const req = indexedDB.open('soheil_shared_media', 1);
            req.onupgradeneeded = () => {
              if (!req.result.objectStoreNames.contains('videos')) {
                req.result.createObjectStore('videos');
              }
            };
            req.onerror = () => resolve(null);
            req.onsuccess = () => {
              const db = req.result;
              const tx = db.transaction('videos', 'readwrite');
              const store = tx.objectStore('videos');
              const getReq = store.get('pending');
              getReq.onsuccess = () => {
                const raw = getReq.result as
                  | File
                  | Blob
                  | { file?: File | Blob; name?: string; type?: string }
                  | undefined;
                store.delete('pending');
                if (raw instanceof Blob) {
                  resolve(raw);
                } else if (raw && typeof raw === 'object' && raw.file instanceof Blob) {
                  resolve(
                    raw.file instanceof File
                      ? raw.file
                      : new File([raw.file], raw.name || `shared_mobile_${Date.now()}.mp4`, {
                          type: raw.type || raw.file.type || 'video/mp4',
                        })
                  );
                } else {
                  resolve(null);
                }
              };
              getReq.onerror = () => resolve(null);
            };
          });

          if (sharedFile) {
            setUploadProgress('در حال دریافت ویدیوی اشتراک‌گذاری‌شده از موبایل...');
            const formData = new FormData();
            const fileName =
              sharedFile instanceof File && sharedFile.name
                ? sharedFile.name
                : `shared_mobile_${Date.now()}.mp4`;
            formData.append('video', sharedFile, fileName);
            const upRes = await fetch('/api/source/upload', {
              method: 'POST',
              body: formData,
            });
            const upData = await upRes.json();
            if (upRes.ok && upData.source) {
              const uploadedSource = upData.source as MediaSourceInfo;
              setMediaSource(uploadedSource);

              const pendingRaw = localStorage.getItem(ACTIVE_YTDL_CLIP_KEY);
              if (pendingRaw) {
                localStorage.removeItem(ACTIVE_YTDL_CLIP_KEY);
                const parsedMeta = JSON.parse(pendingRaw) as { clipId?: string };
                const targetCand = loadedCandidates.find((c) => c.id === parsedMeta.clipId);
                if (targetCand) {
                  const rebased = rebaseCandidateToRecordedClip(
                    targetCand,
                    uploadedSource.durationSec
                  );
                  setRecordedSourcesByClipId((prev) => ({
                    ...prev,
                    [targetCand.id]: uploadedSource,
                  }));
                  setCandidates((prev) =>
                    prev.map((c) => (c.id === targetCand.id ? rebased : c))
                  );
                  setActiveClipId(rebased.id);
                  setActiveStep('edit');
                }
              } else {
                setActiveStep('edit');
              }
            }
            setUploadProgress(null);
          }
        } catch {
          setUploadProgress(null);
        } finally {
          const cleanUrl = new URL(window.location.href);
          cleanUrl.searchParams.delete('shared');
          window.history.replaceState({}, '', cleanUrl.toString());
        }
      }
    })();
  }, [refreshFeed, refreshBridgeStatus]);

  // Poll active batch render jobs
  useEffect(() => {
    const activeIds = batchJobs
      .filter((j) => j.status !== 'done' && j.status !== 'error')
      .map((j) => j.jobId);
    if (activeIds.length === 0) return;

    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/jobs?ids=${encodeURIComponent(activeIds.join(','))}`
        );
        const data = await res.json();
        if (res.ok && Array.isArray(data.jobs)) {
          const byId = new Map(
            (data.jobs as RenderJobResult[]).map((j) => [j.jobId, j])
          );
          setBatchJobs((prev) => prev.map((j) => byId.get(j.jobId) ?? j));
        }
      } catch {
        // Retry on next cycle
      }
    }, 1000);

    return () => clearTimeout(timer);
  }, [batchJobs]);

  const rebuildDefaultSubtitles = useCallback(
    (cand: ClipCandidate, edSettings: EditorSettings, src: MediaSourceInfo | null) => {
      if (cand.subtitles && cand.subtitles.length > 0) {
        setSubtitles(cand.subtitles);
        return;
      }
      const tl = buildTimelineSegments({
        clipStartSec: cand.startSec,
        clipEndSec: cand.endSec,
        silences: src?.silences ?? [],
        jumpCutSilence: edSettings.jumpCutSilence,
        flashForwardHook: edSettings.flashForwardHook,
        flashForwardStartSec: cand.flashForwardStartSec,
        flashForwardEndSec: cand.flashForwardEndSec,
      });
      setSubtitles(
        buildSubtitlesFromTranscript(
          cand.transcriptPreview,
          tl.totalOutputSec,
          cand.flashForwardQuote,
          tl.flashForwardDurationSec
        )
      );
    },
    []
  );

  const handleSelectEpisode = (ep: EpisodeSummary) => {
    setSelectedEpisode(ep);
    if (ep.url) setYoutubeUrlInput(ep.url);
    setAnalyzeError(null);
    latestAnalyzeErrorRef.current = null;
  };

  const handleChangeYoutubeUrl = useCallback(
    (nextUrl: string) => {
      setYoutubeUrlInput(nextUrl);
      setAnalyzeError(null);
      latestAnalyzeErrorRef.current = null;
      setSelectedEpisode((prev) => resolveActiveEpisodeForUrl(nextUrl, episodes, prev));
    },
    [episodes]
  );

  const handleUploadFile = async (file: File) => {
    setAnalyzeError(null);
    setUploadProgress(`در حال آپلود و آنالیز FFprobe روی «${file.name}»...`);
    try {
      const formData = new FormData();
      formData.append('video', file);
      const res = await fetch('/api/source/upload', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'آپلود فایل ناموفق بود.');
      }
      setMediaSource(data.source);
      setUploadProgress(null);
    } catch (err) {
      setUploadProgress(null);
      setAnalyzeError(
        err instanceof Error ? err.message : 'خطا در آپلود و پردازش فایل MP4.'
      );
    }
  };

  const handleImportVideoUrl = async (videoUrl: string) => {
    setAnalyzeError(null);
    setImportingUrl(true);
    setUploadProgress('در حال دریافت فایل ویدیو از لینک مستقیم و استانداردسازی با FFmpeg...');
    try {
      const res = await fetch('/api/source/import-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoUrl }),
      });
      const data = await res.json();
      if (!res.ok || !data.source) {
        throw new Error(data.error || 'دریافت فایل ویدیویی از لینک ناموفق بود.');
      }
      setMediaSource(data.source);
      setUploadProgress(null);
    } catch (err) {
      setUploadProgress(null);
      setAnalyzeError(
        err instanceof Error ? err.message : 'خطا در دریافت ویدیو از لینک واردشده.'
      );
    } finally {
      setImportingUrl(false);
    }
  };

  const handleRecordedClipReady = (
    source: MediaSourceInfo,
    cand: ClipCandidate,
    isLastInQueue: boolean
  ) => {
    const rebased = rebaseCandidateToRecordedClip(cand, source.durationSec);
    setMediaSource(source);
    setRecordedSourcesByClipId((prev) => ({ ...prev, [cand.id]: source }));
    setCandidates((prev) => prev.map((c) => (c.id === cand.id ? rebased : c)));
    setActiveClipId(rebased.id);
    rebuildDefaultSubtitles(rebased, settings, source);
    setRenderJob(null);
    setRenderError(null);
    setSubsError(null);

    if (isLastInQueue) {
      const queueLen = recorderQueue.length;
      setRecorderQueue([]);
      setActiveStep(queueLen > 1 ? 'export' : 'edit');
    }
  };

  const handleGenerateSample = async () => {
    setAnalyzeError(null);
    setUploadProgress('در حال ساخت ویدیوی استودیویی ۱۶:۹ واقعی با FFmpeg و تشخیص سکوت...');
    try {
      const res = await fetch('/api/source/generate-sample', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'ساخت نمونه استودیویی ناموفق بود.');
      }
      setMediaSource(data.source);
      if (Array.isArray(data.candidates)) {
        setCandidates(data.candidates);
        if (data.candidates[0]) {
          setActiveClipId(data.candidates[0].id);
          rebuildDefaultSubtitles(data.candidates[0], settings, data.source);
        }
      }
      setUploadProgress(null);
    } catch (err) {
      setUploadProgress(null);
      setAnalyzeError(
        err instanceof Error ? err.message : 'خطا در ساخت ویدیوی نمونه.'
      );
    }
  };

  const handleAnalyzeMoments = async (mode: 'youtube' | 'local'): Promise<ClipCandidate[]> => {
    setAnalyzing(true);
    setAnalyzeError(null);
    latestAnalyzeErrorRef.current = null;
    const urlInput = youtubeUrlInput.trim();
    const urlVideoId = extractClientYouTubeId(urlInput);
    const matchedSelected =
      selectedEpisode &&
      (!urlVideoId ||
        selectedEpisode.videoId === urlVideoId ||
        extractClientYouTubeId(selectedEpisode.url) === urlVideoId)
        ? selectedEpisode
        : null;

    const opLog = beginClientLog({
      source: 'gemini',
      stage: 'شکار لحظات وایرال',
      title: mode === 'local' ? 'تحلیل فایل MP4 با جیمینای' : 'تحلیل لینک یوتیوب با جیمینای',
      detail: mode === 'local' ? `فایل: ${mediaSource?.originalName}` : `لینک: ${urlInput}`,
      endpoint: '/api/analyze/moments',
      episodeId: urlVideoId || matchedSelected?.videoId || mediaSource?.sourceId,
    });

    try {
      const payload =
        mode === 'local' && mediaSource
          ? {
              sourceId: mediaSource.sourceId,
              episodeId: matchedSelected?.videoId || mediaSource.sourceId,
              episodeTitle: matchedSelected?.title || mediaSource.originalName,
              tuning,
            }
          : {
              youtubeUrl: urlInput,
              episodeId: urlVideoId || matchedSelected?.videoId,
              episodeTitle: matchedSelected?.title || 'اپیزود سهیل اقتصادی',
              tuning,
            };

      const res = await fetch('/api/analyze/moments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'تحلیل لحظات وایرال ناموفق بود.');
      }
      if (Array.isArray(data.candidates) && data.candidates.length > 0) {
        setCandidates(data.candidates);
        setActiveClipId(data.candidates[0].id);
        rebuildDefaultSubtitles(data.candidates[0], settings, mediaSource);
        opLog.succeed(
          `${data.candidates.length} کلیپ کاندید برای «${data.episodeTitle || payload.episodeTitle}» استخراج شد.`
        );
        void refreshStudioLogs();
        return data.candidates as ClipCandidate[];
      }
      throw new Error('جیمینای هیچ کلیپ کاندیدی برای این منبع برنگرداند.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطا در تحلیل هوشمند جیمینای.';
      latestAnalyzeErrorRef.current = msg;
      setAnalyzeError(msg);
      opLog.fail(msg, {
        cause:
          mode === 'youtube'
            ? 'ممکن است تحلیل مستقیم لینک یوتیوب مسدود/طولانی بوده و یا Termux برای ارسال صوت جایگزین در دسترس نباشد.'
            : 'خطا در پردازش صوت فایل بارگذاری‌شده.',
        suggestion:
          'وضعیت پل Termux را در «دریافت موبایل» بررسی کنید یا اسکن سلامت را در تب «لاگ زنده» بزنید.',
      });
      void refreshStudioLogs();
      return [];
    } finally {
      setAnalyzing(false);
    }
  };

  const handleUpdateCandidateRange = (
    clipId: string,
    startSec: number,
    endSec: number
  ) => {
    setCandidates((prev) =>
      prev.map((c) => {
        if (c.id !== clipId) return c;
        const cleanStart = Math.max(0, Math.min(endSec - 5, startSec));
        const cleanEnd = Math.max(cleanStart + 5, endSec);
        return { ...c, startSec: cleanStart, endSec: cleanEnd };
      })
    );
  };

  const handleToggleClipStatus = async (cand: ClipCandidate) => {
    const nextStatus = cand.status === 'candidate' ? 'clipped' : 'candidate';
    setCandidates((prev) =>
      prev.map((c) => (c.id === cand.id ? { ...c, status: nextStatus } : c))
    );
    if (nextStatus === 'clipped') {
      try {
        const res = await fetch('/api/history', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            episodeId: cand.episodeId,
            episodeTitle: cand.episodeTitle,
            startSec: cand.startSec,
            endSec: cand.endSec,
            hookHeadline: cand.hookHeadline,
            status: 'clipped',
          }),
        });
        const data = await res.json();
        if (res.ok && Array.isArray(data.clippedHistory)) {
          setClippedHistory(data.clippedHistory);
        }
      } catch {
        // Keep optimistic local record
      }
    }
  };

  const handleOpenInEditor = (cand: ClipCandidate) => {
    setActiveClipId(cand.id);
    rebuildDefaultSubtitles(cand, settings, mediaSource);
    setRenderJob(null);
    setRenderError(null);
    setSubsError(null);
    setActiveStep('edit');
  };

  const handleChangeSettings = (patch: Partial<EditorSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  };

  const handleChangeTuning = (patch: Partial<PromptTuningConfig>) => {
    setTuning((prev) => ({ ...prev, ...patch }));
  };

  const handleUpdateActiveCandidate = (patch: Partial<ClipCandidate>) => {
    if (!activeCandidate) return;
    setCandidates((prev) =>
      prev.map((c) => (c.id === activeCandidate.id ? { ...c, ...patch } : c))
    );
  };

  const handleChangeSubtitles = (nextSubs: SubtitleSegment[]) => {
    setSubtitles(nextSubs);
    if (activeCandidate) {
      setCandidates((prev) =>
        prev.map((c) =>
          c.id === activeCandidate.id ? { ...c, subtitles: nextSubs } : c
        )
      );
    }
  };

  const handleExtractSubtitlesWithGemini = async () => {
    if (!activeCandidate || !mediaSource) return;
    setExtractingSubs(true);
    setSubsError(null);
    try {
      const res = await fetch('/api/subtitles/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceId: mediaSource.sourceId,
          startSec: activeCandidate.startSec,
          endSec: activeCandidate.endSec,
          flashForwardStartSec: activeCandidate.flashForwardStartSec,
          flashForwardEndSec: activeCandidate.flashForwardEndSec,
          flashForwardHook: settings.flashForwardHook,
          jumpCutSilence: settings.jumpCutSilence,
          contextHint: activeCandidate.transcriptPreview,
          flashForwardQuote: activeCandidate.flashForwardQuote,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (Array.isArray(data.fallbackSubtitles)) {
          handleChangeSubtitles(data.fallbackSubtitles);
        }
        throw new Error(data.error || 'استخراج زیرنویس دقیق با خطا مواجه شد.');
      }
      if (Array.isArray(data.subtitles) && data.subtitles.length > 0) {
        handleChangeSubtitles(data.subtitles);
      }
    } catch (err) {
      setSubsError(
        err instanceof Error
          ? err.message
          : 'خطا در دریافت تایم‌کد زیرنویس از جیمینای.'
      );
    } finally {
      setExtractingSubs(false);
    }
  };

  const handleStartRender = async () => {
    if (!activeCandidate) return;
    const resolvedSourceId = resolveClipMediaSource(
      activeCandidate.id,
      recordedSourcesByClipId,
      mediaSource?.sourceId
    );
    if (!resolvedSourceId) return;
    setRendering(true);
    setRenderError(null);
    setRenderJob(null);

    try {
      const res = await fetch('/api/render', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceId: resolvedSourceId,
          clipId: activeCandidate.id,
          startSec: activeCandidate.startSec,
          endSec: activeCandidate.endSec,
          flashForwardStartSec: activeCandidate.flashForwardStartSec,
          flashForwardEndSec: activeCandidate.flashForwardEndSec,
          hookHeadline: activeCandidate.hookHeadline,
          settings,
          subtitles,
          callouts: activeCandidate.callouts,
          visualCues: activeCandidate.visualCues,
          ctaOverlays: activeCandidate.ctaOverlays,
          sfxCues: activeCandidate.sfxCues,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.job) {
        throw new Error(data.error || 'شروع رندر ناموفق بود.');
      }

      const jobId = data.job.jobId as string;
      setRenderJob(data.job);

      const poll = async () => {
        try {
          const jr = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
          const jdata = await jr.json();
          if (jr.ok && jdata.job) {
            setRenderJob(jdata.job);
            if (jdata.job.status === 'done') {
              setRendering(false);
              return;
            }
            if (jdata.job.status === 'error') {
              setRenderError(jdata.job.error || jdata.job.message);
              setRendering(false);
              return;
            }
          }
          setTimeout(poll, 1000);
        } catch {
          setTimeout(poll, 1500);
        }
      };

      setTimeout(poll, 900);
    } catch (err) {
      setRendering(false);
      setRenderError(
        err instanceof Error ? err.message : 'خطا در شروع پردازش FFmpeg.'
      );
    }
  };

  const handleStartBatchRender = async (selectedClipIds: string[]) => {
    if (selectedClipIds.length === 0) return;
    setBatchSubmitting(true);
    setRenderError(null);

    try {
      const selectedClips = candidates.filter((c) => selectedClipIds.includes(c.id));
      const items = selectedClips.map((cand) => {
        const clipSource =
          recordedSourcesByClipId[cand.id] ?? mediaSource;
        const tl = buildTimelineSegments({
          clipStartSec: cand.startSec,
          clipEndSec: cand.endSec,
          silences: clipSource?.silences ?? [],
          jumpCutSilence: settings.jumpCutSilence,
          flashForwardHook: settings.flashForwardHook,
          flashForwardStartSec: cand.flashForwardStartSec,
          flashForwardEndSec: cand.flashForwardEndSec,
        });
        const subs =
          cand.subtitles && cand.subtitles.length > 0
            ? cand.subtitles
            : buildSubtitlesFromTranscript(
                cand.transcriptPreview,
                tl.totalOutputSec,
                cand.flashForwardQuote,
                tl.flashForwardDurationSec
              );
        const fallbackCues =
          cand.visualCues && cand.visualCues.length > 0
            ? {
                visualCues: cand.visualCues,
                ctaOverlays: cand.ctaOverlays || [],
                sfxCues: cand.sfxCues || [],
              }
            : deriveDefaultEditorCues({
                transcript: cand.transcriptPreview,
                hookHeadline: cand.hookHeadline,
                category: cand.category,
                durationSec: tl.totalOutputSec,
                callouts: cand.callouts,
              });
        return {
          clipId: cand.id,
          sourceId: resolveClipMediaSource(
            cand.id,
            recordedSourcesByClipId,
            mediaSource?.sourceId
          ),
          startSec: cand.startSec,
          endSec: cand.endSec,
          flashForwardStartSec: cand.flashForwardStartSec,
          flashForwardEndSec: cand.flashForwardEndSec,
          hookHeadline: cand.hookHeadline,
          subtitles: subs,
          callouts: cand.callouts,
          visualCues: fallbackCues.visualCues,
          ctaOverlays: fallbackCues.ctaOverlays,
          sfxCues: fallbackCues.sfxCues,
        };
      });

      const res = await fetch('/api/render/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceId: mediaSource?.sourceId,
          settings,
          items,
        }),
      });
      const data = await res.json();
      if (!res.ok || !Array.isArray(data.jobs)) {
        throw new Error(data.error || 'افزودن به صف رندر هم‌زمان ناموفق بود.');
      }
      setBatchJobs(data.jobs);
    } catch (err) {
      setRenderError(
        err instanceof Error ? err.message : 'خطا در ارسال صف رندر دسته‌ای.'
      );
    } finally {
      setBatchSubmitting(false);
    }
  };

  const handleRegenerateSocialPack = async () => {
    if (!activeCandidate) return;
    setGeneratingSocial(true);
    try {
      const transcript =
        subtitles.map((s) => s.text).join(' ') || activeCandidate.transcriptPreview;
      const res = await fetch('/api/social-pack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hookHeadline: activeCandidate.hookHeadline,
          transcript,
          category: activeCandidate.category,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'خطا در تولید کپی سئو.');
      handleUpdateActiveCandidate({
        youtubeSeo: data.youtubeSeo,
        instagramPack: data.instagramPack,
      });
    } catch (err) {
      setRenderError(
        err instanceof Error ? err.message : 'تولید بسته انتشار با خطا مواجه شد.'
      );
    } finally {
      setGeneratingSocial(false);
    }
  };

  const handleLogToPortfolio = async (
    platform: 'YouTube Shorts' | 'Instagram Reels' | 'TikTok',
    publishedUrl?: string
  ) => {
    if (!activeCandidate) return;
    try {
      const portRes = await fetch('/api/portfolio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          episodeId: activeCandidate.episodeId,
          episodeTitle: activeCandidate.episodeTitle,
          clipTitle: activeCandidate.hookHeadline,
          startSec: activeCandidate.startSec,
          endSec: activeCandidate.endSec,
          platform,
          category: activeCandidate.category,
          publishedUrl: publishedUrl || 'https://youtube.com/@SoheilEghtesadi-Official',
          views: 0,
        }),
      });
      const portData = await portRes.json();
      if (portRes.ok && Array.isArray(portData.portfolio)) {
        setPortfolio(portData.portfolio);
      }

      const histRes = await fetch('/api/history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          episodeId: activeCandidate.episodeId,
          episodeTitle: activeCandidate.episodeTitle,
          startSec: activeCandidate.startSec,
          endSec: activeCandidate.endSec,
          hookHeadline: activeCandidate.hookHeadline,
          status: 'published',
        }),
      });
      const histData = await histRes.json();
      if (histRes.ok && Array.isArray(histData.clippedHistory)) {
        setClippedHistory(histData.clippedHistory);
      }
    } catch {
      // Ignore transient network failure
    }
  };

  const handleUpdateJobPublish = (jobId: string, publish: YouTubePublishRecord) => {
    setRenderJob((prev) =>
      prev && prev.jobId === jobId ? { ...prev, youtubePublish: publish } : prev
    );
    setBatchJobs((prev) =>
      prev.map((j) => (j.jobId === jobId ? { ...j, youtubePublish: publish } : j))
    );
  };

  const handleAddPortfolioEntry = async (
    entry: Omit<PortfolioEntry, 'id' | 'createdAt' | 'milestone'>
  ) => {
    const res = await fetch('/api/portfolio', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
    const data = await res.json();
    if (res.ok && Array.isArray(data.portfolio)) {
      setPortfolio(data.portfolio);
    }
  };

  const handleUpdatePortfolioViews = async (id: string, views: number) => {
    setPortfolio((prev) =>
      prev.map((p) =>
        p.id === id
          ? {
              ...p,
              views,
              milestone:
                views >= 100_000
                  ? '100K+'
                  : views >= 50_000
                    ? '50K+'
                    : views >= 10_000
                      ? '10K+'
                      : '0-10K',
            }
          : p
      )
    );
    await fetch(`/api/portfolio/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ views }),
    });
  };

  const handleUpdatePortfolioRetention = async (
    id: string,
    patch: { viewedVsSwipedPct?: number; avgPercentViewed?: number }
  ) => {
    setPortfolio((prev) =>
      prev.map((p) => (p.id === id ? { ...p, ...patch } : p))
    );
    await fetch(`/api/portfolio/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
  };

  const handleDeletePortfolioEntry = async (id: string) => {
    setPortfolio((prev) => prev.filter((p) => p.id !== id));
    await fetch(`/api/portfolio/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  };

  const handleAutoFrameSubject = async (): Promise<{
    focusX: number;
    speakerSide: string;
    reasoning: string;
  } | null> => {
    if (!activeCandidate) return null;
    const activeSrcId =
      resolveClipMediaSource(
        activeCandidate.id,
        recordedSourcesByClipId,
        mediaSource?.sourceId
      ) || mediaSource?.sourceId;
    if (!activeSrcId) return null;

    setAutoFraming(true);
    try {
      const res = await fetch('/api/source/auto-frame', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceId: activeSrcId,
          startSec: activeCandidate.startSec,
          endSec: activeCandidate.endSec,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'کادربندی خودکار تصویر ناموفق بود.');
      }
      const nextX = Math.max(0.15, Math.min(0.85, Number(data.focusX ?? 0.5)));
      setSettings((prev) => ({ ...prev, subjectFocusX: nextX }));
      handleUpdateActiveCandidate({ recommendedFocusX: nextX });
      return {
        focusX: nextX,
        speakerSide: String(data.speakerSide || 'center'),
        reasoning: String(data.reasoning || ''),
      };
    } catch (err) {
      setSubsError(
        err instanceof Error ? err.message : 'کادربندی خودکار چهره انجام نشد.'
      );
      return null;
    } finally {
      setAutoFraming(false);
    }
  };

  const handleUpdateBridgePreference = async (patch: {
    capturePreference?: CapturePreference;
    ytdlnisEnabled?: boolean;
    termuxEnabled?: boolean;
    regenerateCode?: boolean;
  }) => {
    const res = await fetch('/api/bridge/preference', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (res.ok && data.bridge) {
      setMobileBridge(data.bridge);
      setMobileBridgeOnline(Boolean(data.online));
      if (patch.regenerateCode) {
        await refreshBridgeStatus();
      }
    }
  };

  const handleTriggerYtdlnis = (cand: ClipCandidate) => {
    const ytUrl = youtubeUrlInput.trim() || selectedEpisode?.url || '';
    if (!ytUrl) {
      setAnalyzeError('ابتدا لینک یا اپیزود یوتیوب را انتخاب کنید.');
      return;
    }
    try {
      localStorage.setItem(
        ACTIVE_YTDL_CLIP_KEY,
        JSON.stringify({ clipId: cand.id, startSec: cand.startSec, endSec: cand.endSec })
      );
    } catch {
      // Ignore storage error
    }
    const { intentUrl } = buildYtdlnisIntentUrl(ytUrl, cand.startSec, cand.endSec);
    window.location.href = intentUrl;
  };

  const handleFetchTermuxClip = async (
    cand: ClipCandidate,
    suppressFallbackModal = false
  ): Promise<MediaSourceInfo | null> => {
    const ytUrl = youtubeUrlInput.trim() || selectedEpisode?.url || '';
    if (!ytUrl) return null;

    setFetchingTermuxClipId(cand.id);
    setAnalyzeError(null);
    setUploadProgress(`در حال دریافت برش دقیق از Termux موبایل برای «${cand.hookHeadline}»...`);
    const tmxLog = beginClientLog({
      source: 'termux',
      stage: 'دریافت برش از گوشی',
      title: `درخواست برش «${cand.hookHeadline.slice(0, 35)}» از Termux`,
      detail: `بازه ${cand.startSec.toFixed(1)}s تا ${cand.endSec.toFixed(1)}s`,
      endpoint: '/api/bridge/fetch-section',
      episodeId: cand.episodeId,
      clipId: cand.id,
    });
    try {
      const uploadDirectBlob = async (blob: Blob, viaLabel: string): Promise<MediaSourceInfo> => {
        setUploadProgress(`در حال ارسال برش دریافت‌شده (${viaLabel}) به استودیو...`);
        const form = new FormData();
        form.append('video', new File([blob], `termux_${Date.now()}.mp4`, { type: 'video/mp4' }));
        form.append('clipTitle', cand.hookHeadline);
        form.append('startSec', String(cand.startSec));
        form.append('endSec', String(cand.endSec));
        const upRes = await fetch('/api/source/upload-recorded', {
          method: 'POST',
          body: form,
        });
        const upData = await upRes.json();
        if (!upRes.ok || !upData.source) {
          throw new Error(upData.error || 'آپلود برش دریافت‌شده از Termux به استودیو ناموفق بود.');
        }
        return upData.source as MediaSourceInfo;
      };

      let fetchedSource: MediaSourceInfo | null = null;
      let usedMode: 'local_direct' | 'browser_tunnel' | 'server_tunnel' = 'server_tunnel';

      // 1) Fastest & most reliable: direct same-phone Termux bridge (127.0.0.1:8787)
      const localProbe = await probeLocalTermuxDirect(1200);
      if (localProbe.reachable) {
        setUploadProgress(`در حال دانلود مستقیم از Termux گوشی (127.0.0.1:8787) برای «${cand.hookHeadline}»...`);
        const blob = await fetchClipBlobFromTermuxDirect({
          baseUrl: LOCAL_TERMUX_BRIDGE_URL,
          pairingCode: mobileBridge.pairingCode,
          youtubeUrl: ytUrl,
          startSec: cand.startSec,
          endSec: cand.endSec,
        });
        fetchedSource = await uploadDirectBlob(blob, 'اتصال مستقیم گوشی');
        usedMode = 'local_direct';
      } else {
        // 2) Try server-side tunnel fetch
        const res = await fetch('/api/bridge/fetch-section', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            youtubeUrl: ytUrl,
            startSec: cand.startSec,
            endSec: cand.endSec,
          }),
        });
        const data = await res.json();
        if (res.ok && data.source) {
          fetchedSource = data.source as MediaSourceInfo;
          usedMode = 'server_tunnel';
        } else if (mobileBridge.tunnelUrl) {
          // 3) Fallback: browser-direct fetch via Cloudflare tunnel (bypasses server proxy 502)
          const browserTunnelProbe = await probeTermuxEndpointDirect(mobileBridge.tunnelUrl, 3000);
          if (browserTunnelProbe.reachable) {
            setUploadProgress(`در حال دانلود مستقیم از تانل Termux روی مرورگر گوشی برای «${cand.hookHeadline}»...`);
            const blob = await fetchClipBlobFromTermuxDirect({
              baseUrl: mobileBridge.tunnelUrl,
              pairingCode: mobileBridge.pairingCode,
              youtubeUrl: ytUrl,
              startSec: cand.startSec,
              endSec: cand.endSec,
            });
            fetchedSource = await uploadDirectBlob(blob, 'تانل مستقیم مرورگر');
            usedMode = 'browser_tunnel';
          } else {
            throw new Error(
              data.error || 'پل Termux در دسترس نبود. می‌توانید گزینه YTDLnis را بزنید.'
            );
          }
        } else {
          throw new Error(
            data.error || 'پل Termux در دسترس نبود. می‌توانید گزینه YTDLnis را بزنید.'
          );
        }
      }

      const rebased = rebaseCandidateToRecordedClip(cand, fetchedSource.durationSec);
      setMediaSource(fetchedSource);
      setRecordedSourcesByClipId((prev) => ({ ...prev, [cand.id]: fetchedSource }));
      setCandidates((prev) => prev.map((c) => (c.id === cand.id ? rebased : c)));
      setActiveClipId(rebased.id);
      rebuildDefaultSubtitles(rebased, settings, fetchedSource);
      setMobileBridgeOnline(true);
      setBridgeHealthCheck({
        reachable: true,
        mode: usedMode,
        checkedAt: new Date().toISOString(),
      });
      setUploadProgress(null);
      tmxLog.succeed(
        `برش ${fetchedSource.durationSec.toFixed(1)} ثانیه‌ای دریافت شد (${
          usedMode === 'local_direct'
            ? 'اتصال مستقیم 127.0.0.1:8787'
            : usedMode === 'browser_tunnel'
              ? 'تانل مستقیم مرورگر'
              : 'تانل سرور'
        }).`
      );
      void refreshStudioLogs();
      return fetchedSource;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'دریافت برش از Termux ناموفق بود.';
      setUploadProgress(null);
      tmxLog.fail(msg, {
        cause: 'ممکن است Termux روی گوشی بسته شده باشد یا پروکسی سرور تانل را مسدود کرده باشد.',
        suggestion: 'اسکریپت جدید Termux را اجرا کنید تا اتصال مستقیم 127.0.0.1:8787 فعال شود یا از YTDLnis استفاده کنید.',
        httpStatus: 422,
      });
      void refreshStudioLogs();
      if (!suppressFallbackModal && mobileBridge.ytdlnisEnabled) {
        setTermuxFallbackPrompt({ candidate: cand, errorMsg: msg });
      } else {
        setAnalyzeError(msg);
      }
      return null;
    } finally {
      setFetchingTermuxClipId(null);
    }
  };

  const handleAiEnhanceEdit = async () => {
    if (!activeCandidate) return;
    setAiEnhancing(true);
    setAiEnhanceError(null);
    setAiEnhanceNote(null);
    try {
      const fx = settings.subjectFocusX ?? 0.5;
      const speakerSide = fx < 0.4 ? 'left' : fx > 0.6 ? 'right' : 'center';
      const transcript =
        subtitles.map((s) => s.text).join(' ') || activeCandidate.transcriptPreview;
      const res = await fetch('/api/edit/ai-enhance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hookHeadline: activeCandidate.hookHeadline,
          transcript,
          durationSec: Math.max(15, activeCandidate.endSec - activeCandidate.startSec),
          category: activeCandidate.category,
          speakerSide,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'کارگردانی هوشمند ۲ استاد ادیت ناموفق بود.');
      }
      handleUpdateActiveCandidate({
        visualCues: Array.isArray(data.visualCues) ? data.visualCues : activeCandidate.visualCues,
        ctaOverlays: Array.isArray(data.ctaOverlays) ? data.ctaOverlays : activeCandidate.ctaOverlays,
        sfxCues: Array.isArray(data.sfxCues) ? data.sfxCues : activeCandidate.sfxCues,
      });
      setAiEnhanceNote(
        data.directorNotes || 'چیدمان تصویرسازی کادری، استیکر CTA و افکت‌های صوتی اعمال شد.'
      );
    } catch (err) {
      setAiEnhanceError(
        err instanceof Error ? err.message : 'خطا در اجرای کارگردان هوشمند ۲ استاد ادیت.'
      );
    } finally {
      setAiEnhancing(false);
    }
  };

  const handleResolveAutopilotChoice = (
    choice: 'termux' | 'ytdlnis' | 'screen_rec' | 'cancel'
  ) => {
    setAutopilotChoicePrompt(null);
    const resolver = autopilotChoiceResolverRef.current;
    autopilotChoiceResolverRef.current = null;
    resolver?.(choice);
  };

  const handleRunAutopilot = async (mode: 'youtube' | 'local') => {
    setAutopilotRunning(true);
    setAnalyzeError(null);
    latestAnalyzeErrorRef.current = null;
    setAutopilotStatus('مرحله ۱ از ۴: شکار لحظات و رای‌گیری اجماع ۶ ایجنت...');
    const autoLog = beginClientLog({
      source: 'client',
      stage: 'اتوپایلت ۱ کلیکی',
      title: `اجرای اتوپایلت کامل (${mode === 'youtube' ? 'یوتیوب' : 'فایل MP4'})`,
      detail:
        mode === 'youtube'
          ? `شروع پردازش لینک: ${youtubeUrlInput.trim()}`
          : `شروع پردازش فایل: ${mediaSource?.originalName}`,
      episodeId: activeYoutubeId || selectedEpisode?.videoId || mediaSource?.sourceId,
    });
    try {
      const expectedEpId =
        mode === 'local' && mediaSource
          ? mediaSource.isSample
            ? 'sample-studio-ep'
            : selectedEpisode?.videoId || mediaSource.sourceId
          : activeYoutubeId || selectedEpisode?.videoId || '';

      const alreadyAnalyzed =
        candidates.length > 0 &&
        Boolean(expectedEpId) &&
        (candidates.some((c) => c.episodeId === expectedEpId) ||
          (mode === 'local' &&
            Boolean(mediaSource) &&
            candidates.some((c) => c.episodeId === mediaSource?.sourceId)));

      const workingCandidates = alreadyAnalyzed
        ? candidates
        : await handleAnalyzeMoments(mode);

      if (workingCandidates.length === 0) {
        throw new Error(
          latestAnalyzeErrorRef.current || 'هیچ کلیپی از این منبع استخراج نشد.'
        );
      }

      const rankedPass = [...workingCandidates]
        .filter((c) => c.scores.verdict === 'PASS')
        .sort((a, b) => {
          const aCons = a.agentDeliberation?.overallVerdict === 'CONSENSUS_PASS' ? 1 : 0;
          const bCons = b.agentDeliberation?.overallVerdict === 'CONSENSUS_PASS' ? 1 : 0;
          if (aCons !== bCons) return bCons - aCons;
          return b.scores.viralPotential - a.scores.viralPotential;
        })
        .slice(0, 4);

      if (rankedPass.length === 0) {
        throw new Error(
          'همه لحظات شکارشده زیر حد نصاب امنیت برند (Bad PR) رد شدند؛ در بخش تنظیمات پرامپت حساسیت را کاهش دهید.'
        );
      }

      let primary = rankedPass[0];
      setActiveClipId(primary.id);

      let workingSource =
        mode === 'youtube'
          ? shouldReuseMediaSourceForYoutube(activeYoutubeId, mediaSource)
            ? mediaSource
            : null
          : mediaSource;
      let workingPass = rankedPass;

      if (!workingSource && activeYoutubeId) {
        let method = mobileBridge.capturePreference;
        if (method === 'ask' && mobileBridge.ytdlnisEnabled && mobileBridge.termuxEnabled) {
          setAutopilotStatus('انتخاب روش سبک دریافت ویدیو روی موبایل...');
          method = await new Promise<'termux' | 'ytdlnis' | 'screen_rec' | 'ask'>((resolve) => {
            autopilotChoiceResolverRef.current = (picked) => {
              resolve(picked === 'cancel' ? 'ask' : picked);
            };
            setAutopilotChoicePrompt({
              candidateCount: rankedPass.length,
              termuxOnline: mobileBridgeOnline,
            });
          });
          if (method === 'ask') {
            autoLog.warn('اتوپایلت در مرحله انتخاب روش دریافت ویدیو متوقف شد.');
            return;
          }
        }

        if (method === 'termux' && mobileBridge.termuxEnabled) {
          setAutopilotStatus('مرحله ۲ از ۴: دریافت برش دقیق ویدیو از پل Termux گوشی...');
          const tmxSource = await handleFetchTermuxClip(primary);
          if (!tmxSource) {
            autoLog.warn('اتوپایلت پس از ناموفق بودن دریافت Termux در انتظار جایگزین متوقف شد.');
            return;
          }
          workingSource = tmxSource;
          primary = rebaseCandidateToRecordedClip(primary, tmxSource.durationSec);
          workingPass = [primary];
        } else if (method === 'ytdlnis' && mobileBridge.ytdlnisEnabled) {
          setAutopilotStatus('باز کردن برش دقیق در اپ YTDLnis...');
          autoLog.succeed('لینک برش به اپ YTDLnis روی گوشی ارسال شد.');
          handleTriggerYtdlnis(primary);
          return;
        } else {
          setAutopilotStatus('شروع ضبط خودکار نوبتی از پخش‌کننده یوتیوب...');
          autoLog.succeed('پنجره ضبط هوشمند مرورگر برای شورتس‌های تاییدشده باز شد.');
          setRecorderQueue([...rankedPass].sort((a, b) => a.startSec - b.startSec));
          return;
        }
      }

      if (workingSource) {
        let nextSettings = settings;
        let enrichedTop = workingPass;
        setAutopilotStatus('مرحله ۲ و ۳ از ۴: کادربندی ۹:۱۶، کارگردانی ۲ استاد ادیت و زیرنویس...');

        const stage23Ctrl = new AbortController();
        const stage23Timer = setTimeout(() => stage23Ctrl.abort(), 65000);
        const [frameSettled, subSettled, enhanceSettled] = await Promise.allSettled([
          fetch('/api/source/auto-frame', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: stage23Ctrl.signal,
            body: JSON.stringify({
              sourceId: workingSource.sourceId,
              startSec: primary.startSec,
              endSec: primary.endSec,
            }),
          }).then(async (r) => (r.ok ? r.json() : null)),
          fetch('/api/subtitles/extract', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: stage23Ctrl.signal,
            body: JSON.stringify({
              sourceId: workingSource.sourceId,
              startSec: primary.startSec,
              endSec: primary.endSec,
              flashForwardStartSec: primary.flashForwardStartSec,
              flashForwardEndSec: primary.flashForwardEndSec,
              flashForwardHook: settings.flashForwardHook,
              jumpCutSilence: settings.jumpCutSilence,
              contextHint: primary.transcriptPreview,
              flashForwardQuote: primary.flashForwardQuote,
            }),
          }).then(async (r) => (r.ok ? r.json() : null)),
          fetch('/api/edit/ai-enhance', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: stage23Ctrl.signal,
            body: JSON.stringify({
              hookHeadline: primary.hookHeadline,
              transcript: primary.transcriptPreview,
              durationSec: Math.max(15, primary.endSec - primary.startSec),
              category: primary.category,
              speakerSide: 'center',
            }),
          }).then(async (r) => (r.ok ? r.json() : null)),
        ]).finally(() => clearTimeout(stage23Timer));

        if (frameSettled.status === 'fulfilled' && frameSettled.value) {
          const focusX = Math.max(
            0.15,
            Math.min(0.85, Number(frameSettled.value.focusX ?? 0.5))
          );
          nextSettings = { ...settings, subjectFocusX: focusX };
          setSettings(nextSettings);
        }

        const nextSubs =
          subSettled.status === 'fulfilled' &&
          subSettled.value &&
          Array.isArray(subSettled.value.subtitles) &&
          subSettled.value.subtitles.length > 0
            ? subSettled.value.subtitles
            : null;
        if (nextSubs) {
          setSubtitles(nextSubs);
        }

        const enhanceVal =
          enhanceSettled.status === 'fulfilled' && enhanceSettled.value
            ? enhanceSettled.value
            : null;

        if (nextSubs || enhanceVal) {
          setCandidates((prev) =>
            prev.map((c) =>
              c.id === primary.id
                ? {
                    ...c,
                    subtitles: nextSubs ?? c.subtitles,
                    visualCues: enhanceVal?.visualCues ?? c.visualCues,
                    ctaOverlays: enhanceVal?.ctaOverlays ?? c.ctaOverlays,
                    sfxCues: enhanceVal?.sfxCues ?? c.sfxCues,
                  }
                : c
            )
          );
          enrichedTop = workingPass.map((c) =>
            c.id === primary.id
              ? {
                  ...c,
                  subtitles: nextSubs ?? c.subtitles,
                  visualCues: enhanceVal?.visualCues ?? c.visualCues,
                  ctaOverlays: enhanceVal?.ctaOverlays ?? c.ctaOverlays,
                  sfxCues: enhanceVal?.sfxCues ?? c.sfxCues,
                }
              : c
          );
        }

        setAutopilotStatus(`مرحله ۴ از ۴: ارسال ${enrichedTop.length} شورتس تاییدشده به صف رندر MP4 و کاور...`);
        const batchItems = enrichedTop.map((cand) => {
          const tl = buildTimelineSegments({
            clipStartSec: cand.startSec,
            clipEndSec: cand.endSec,
            silences: workingSource!.silences ?? [],
            jumpCutSilence: nextSettings.jumpCutSilence,
            flashForwardHook: nextSettings.flashForwardHook,
            flashForwardStartSec: cand.flashForwardStartSec,
            flashForwardEndSec: cand.flashForwardEndSec,
          });
          const subs =
            cand.subtitles && cand.subtitles.length > 0
              ? cand.subtitles
              : buildSubtitlesFromTranscript(
                  cand.transcriptPreview,
                  tl.totalOutputSec,
                  cand.flashForwardQuote,
                  tl.flashForwardDurationSec
                );
          const cues =
            cand.visualCues && cand.visualCues.length > 0
              ? {
                  visualCues: cand.visualCues,
                  ctaOverlays: cand.ctaOverlays || [],
                  sfxCues: cand.sfxCues || [],
                }
              : deriveDefaultEditorCues({
                  transcript: cand.transcriptPreview,
                  hookHeadline: cand.hookHeadline,
                  category: cand.category,
                  durationSec: tl.totalOutputSec,
                  callouts: cand.callouts,
                });
          return {
            clipId: cand.id,
            sourceId: resolveClipMediaSource(
              cand.id,
              recordedSourcesByClipId,
              workingSource!.sourceId
            ),
            startSec: cand.startSec,
            endSec: cand.endSec,
            flashForwardStartSec: cand.flashForwardStartSec,
            flashForwardEndSec: cand.flashForwardEndSec,
            hookHeadline: cand.hookHeadline,
            subtitles: subs,
            callouts: cand.callouts,
            visualCues: cues.visualCues,
            ctaOverlays: cues.ctaOverlays,
            sfxCues: cues.sfxCues,
          };
        });

        const res = await fetch('/api/render/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sourceId: workingSource.sourceId,
            settings: nextSettings,
            items: batchItems,
          }),
        });
        const data = await res.json();
        if (!res.ok || !Array.isArray(data.jobs)) {
          throw new Error(data.error || 'ارسال اتوپایلت به صف رندر ناموفق بود.');
        }
        setBatchJobs(data.jobs);
        setActiveStep('export');
        autoLog.succeed(
          `اتوپایلت کامل با ${enrichedTop.length} شورتس آماده با موفقیت به مرحله رندر ارسال شد.`
        );
      } else {
        setActiveStep('edit');
        autoLog.succeed('لحظات تاییدشده در تدوینگر آماده شدند.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'اجرای اتوپایلت با خطا مواجه شد.';
      setAnalyzeError(msg);
      autoLog.fail(msg, {
        cause: 'توقف در یکی از مراحل اتوپایلت (تحلیل لینک، پل Termux یا صف رندر).',
        suggestion: 'دکمه «بررسی علت خطا با هوش مصنوعی» یا تب «لاگ زنده» را باز کنید.',
      });
    } finally {
      setAutopilotRunning(false);
      setAutopilotStatus(null);
      void refreshStudioLogs();
    }
  };

  const handleSyncYouTubePortfolioStats = async (): Promise<{
    syncedCount: number;
    notice?: string;
  }> => {
    let token = getInMemoryYouTubeToken();
    if (!token) {
      await connectYouTubeWithGoogle(false);
      token = getInMemoryYouTubeToken();
    }
    if (!token) {
      throw new Error('برای دریافت آمار زنده، اتصال گوگل/یوتیوب لازم است.');
    }

    const res = await fetch('/api/youtube/sync-stats', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({}),
    });
    const data = await res.json();
    if (res.status === 401) {
      clearInMemoryYouTubeToken();
      throw new Error(data.error || 'نشست یوتیوب منقضی شده است؛ دوباره متصل شوید.');
    }
    if (!res.ok) {
      throw new Error(data.error || 'همگام‌سازی آمار یوتیوب ناموفق بود.');
    }
    if (Array.isArray(data.portfolio)) {
      setPortfolio(data.portfolio);
    }
    return {
      syncedCount: Number(data.syncedCount || 0),
      notice: data.notice,
    };
  };

  const handleRunDiagnostics = useCallback(async (): Promise<SystemDiagnosticReport | null> => {
    setScanningDiagnostics(true);
    try {
      const res = await fetch('/api/diagnostics/scan', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.report) {
        const rep = data.report as SystemDiagnosticReport;
        setDiagnosticsReport(rep);
        void refreshStudioLogs();
        return rep;
      }
      throw new Error(data.error || 'اسکن سلامت ناموفق بود.');
    } catch (err) {
      pushClientLog({
        source: 'system',
        level: 'error',
        stage: 'اسکن سلامت سیستم',
        title: 'خطا در اجرای اسکن سلامت',
        detail: err instanceof Error ? err.message : 'اسکن سلامت انجام نشد.',
      });
      return null;
    } finally {
      setScanningDiagnostics(false);
    }
  }, [refreshStudioLogs]);

  const handleTestTermuxBridge = useCallback(async (): Promise<{
    online: boolean;
    tunnelUrl?: string;
    healthCheck?: BridgeHealthCheck;
  } | null> => {
    setTestingTermux(true);
    try {
      const [localProbe, res] = await Promise.all([
        probeLocalTermuxDirect(1600),
        fetch('/api/bridge/test', { method: 'POST' }),
      ]);
      const data = await res.json().catch(() => null);
      const serverTunnelUrl = (data?.tunnelUrl as string | undefined) || mobileBridge.tunnelUrl;
      const serverOnline = Boolean(data?.online);
      const serverCheck = data?.healthCheck as BridgeHealthCheck | undefined;

      const browserTunnelProbe =
        !serverOnline && serverTunnelUrl && serverCheck?.technicalCode !== 'CF_1033'
          ? await probeTermuxEndpointDirect(serverTunnelUrl, 4000)
          : null;

      const combined = describeCombinedBridgeState({
        localDirect: localProbe,
        browserTunnel: browserTunnelProbe,
        serverOnline,
        serverError: serverCheck?.error,
        serverLatencyMs: serverCheck?.latencyMs,
        serverTechnicalCode: serverCheck?.technicalCode,
        hasTunnelUrl: Boolean(serverTunnelUrl),
      });

      const finalCheck: BridgeHealthCheck = {
        reachable: combined.online,
        latencyMs: combined.latencyMs ?? serverCheck?.latencyMs,
        mode: combined.mode === 'offline' ? undefined : combined.mode,
        error: combined.online ? undefined : combined.detailText,
        technicalCode: combined.technicalCode ?? serverCheck?.technicalCode,
        checkedAt: new Date().toISOString(),
      };

      setMobileBridgeOnline(combined.online);
      setBridgeHealthCheck(finalCheck);

      if (combined.mode === 'local_direct' || combined.mode === 'browser_tunnel') {
        pushClientLog({
          source: 'termux',
          level: 'success',
          stage: 'بررسی سلامت پل Termux',
          title:
            combined.mode === 'local_direct'
              ? `اتصال مستقیم گوشی برقرار است (${combined.latencyMs}ms)`
              : `تانل از مرورگر گوشی پاسخ داد (${combined.latencyMs}ms)`,
          detail: combined.detailText,
        });
      }

      await refreshStudioLogs();
      return {
        online: combined.online,
        tunnelUrl: serverTunnelUrl,
        healthCheck: finalCheck,
      };
    } catch (err) {
      pushClientLog({
        source: 'termux',
        level: 'error',
        stage: 'بررسی سلامت پل Termux',
        title: 'خطا در تست پل Termux',
        detail: err instanceof Error ? err.message : 'درخواست تست ترموکس انجام نشد.',
      });
      return null;
    } finally {
      setTestingTermux(false);
    }
  }, [mobileBridge.tunnelUrl, refreshStudioLogs]);

  const handleSendLogsToChatbot = useCallback(
    (selectedLogs: StudioLogEntry[], promptOverride?: string) => {
      setPendingDiagnosticRequest({
        id: `diag-${Date.now()}`,
        prompt:
          promptOverride ||
          `لطفاً این ${selectedLogs.length} رویداد لاگ را بررسی کن و ریشه مشکل و راه‌حل را بگو.`,
        logs: selectedLogs,
      });
      setChatbotOpen(true);
    },
    []
  );

  const handleInspectActiveErrorWithAi = useCallback(() => {
    const recentErrors = studioLogs.filter((l) => l.level === 'error').slice(0, 5);
    const attached =
      recentErrors.length > 0
        ? recentErrors
        : analyzeError
          ? [
              {
                id: `ui-err-${Date.now()}`,
                seq: 0,
                timestamp: new Date().toISOString(),
                source: 'client' as const,
                level: 'error' as const,
                stage: 'شکار اپیزود / اتوپایلت',
                title: 'خطای نمایش‌داده‌شده در صفحه اصلی',
                detail: analyzeError,
              },
            ]
          : [];
    handleSendLogsToChatbot(
      attached,
      `این خطا هنگام کار با شکار/اتوپایلت رخ داده است:\n${analyzeError || 'خطای اخیر'}\nلطفاً علت دقیق و راه‌حل عملی را بررسی کن.`
    );
  }, [analyzeError, handleSendLogsToChatbot, studioLogs]);

  const handleExecuteRepairAction = useCallback(
    async (actionId: ChatRepairActionId): Promise<string | void> => {
      if (actionId === 'scan_diagnostics') {
        const rep = await handleRunDiagnostics();
        if (!rep) return 'اسکن سلامت پاسخی برنگرداند.';
        return rep.checks
          .map(
            (c) =>
              `${c.status === 'ok' ? '✓' : c.status === 'warning' ? '!' : '✗'} ${c.label}: ${c.detail}`
          )
          .join('\n');
      }
      if (actionId === 'test_termux_bridge') {
        const res = await fetch('/api/bridge/test', { method: 'POST' });
        const data = await res.json();
        await refreshBridgeStatus();
        void refreshStudioLogs();
        return data.online
          ? `پل Termux آنلاین است (تاخیر ${data.healthCheck?.latencyMs ?? '?'}ms).`
          : `پل Termux در دسترس نیست: ${data.healthCheck?.error || 'تانل پاسخ نداد'}`;
      }
      if (actionId === 'clear_errors_and_logs') {
        setAnalyzeError(null);
        setRenderError(null);
        setSubsError(null);
        await clearStudioLogs();
        return 'تمام خطاهای صفحه و لیست لاگ‌ها پاک‌سازی شدند.';
      }
      if (actionId === 'switch_to_logs_tab') {
        setActiveStep('logs');
        return 'صفحه «لاگ زنده» باز شد.';
      }
      if (actionId === 'open_termux_modal') {
        await refreshBridgeStatus();
        setMobileCaptureOpen(true);
        return 'پنجره تنظیمات دریافت موبایل (Termux و YTDLnis) باز شد.';
      }
      if (actionId === 'set_autopilot_screen_rec') {
        await handleUpdateBridgePreference({ capturePreference: 'screen_rec' });
        return 'روش پیش‌فرض اتوپایلت روی پخش‌کننده/ضبط مرورگر قرار گرفت تا بدون نیاز به Termux هم اجرا شود.';
      }
      if (actionId === 'set_autopilot_termux') {
        await handleUpdateBridgePreference({ capturePreference: 'termux' });
        return 'روش پیش‌فرض اتوپایلت روی پل Termux موبایل تنظیم شد.';
      }
    },
    [clearStudioLogs, handleRunDiagnostics, refreshBridgeStatus, refreshStudioLogs]
  );

  const chatContextSummary = useMemo(() => {
    const stepLabels: Record<StudioStep, string> = {
      hunt: 'شکار اپیزود و پخش ویدیو',
      edit: 'تدوین ۹:۱۶ و زیرنویس کینتیک',
      export: 'رندر MP4 و کاور ریلز',
      portfolio: 'پورتفولیو و آنالیتیکس ویو',
      logs: 'لاگ زنده و مانیتورینگ سیستم',
    };
    return [
      `مرحله فعلی کاربر: ${stepLabels[activeStep]}`,
      `لینک یوتیوب کادر ورودی: ${youtubeUrlInput.trim() || 'خالی'}`,
      selectedEpisode ? `اپیزود انتخابی: ${selectedEpisode.title}` : 'اپیزود لیست انتخاب نشده (لینک مستقیم یا بدون اپیزود)',
      `وضعیت پل Termux موبایل: ${mobileBridgeOnline ? 'آنلاین' : 'آفلاین'} | روش پیش‌فرض: ${mobileBridge.capturePreference}`,
      mediaSource
        ? `فایل MP4 بارگذاری‌شده: ${mediaSource.originalName} (${Math.round(mediaSource.durationSec)} ثانیه)`
        : 'فایل MP4 هنوز بارگذاری نشده است',
      activeCandidate
        ? `کلیپ فعال: «${activeCandidate.hookHeadline}» (${activeCandidate.category}) | امتیاز ویو: ${activeCandidate.scores.viralPotential} | سلامت برند: ${activeCandidate.scores.brandSafety} (${activeCandidate.scores.verdict})`
        : 'کلیپ فعالی انتخاب نشده',
      `تعداد کل کلیپ‌های شکارشده: ${candidates.length} | خطاهای اخیر لاگ: ${errorLogCount}`,
    ].join('\n');
  }, [
    activeStep,
    youtubeUrlInput,
    selectedEpisode,
    mobileBridgeOnline,
    mobileBridge.capturePreference,
    mediaSource,
    activeCandidate,
    candidates.length,
    errorLogCount,
  ]);

  return (
    <div className="min-h-screen bg-[#07090E] text-[#F1F5F9]">
      <TopBar
        activeStep={activeStep}
        onSelectStep={setActiveStep}
        onTriggerUpload={() => {
          setActiveStep('hunt');
          setTimeout(() => fileInputRef.current?.click(), 50);
        }}
        onOpenMobileCapture={() => {
          void refreshBridgeStatus();
          setMobileCaptureOpen(true);
        }}
        mobileBridgeOnline={mobileBridgeOnline}
        chatbotOpen={chatbotOpen}
        onToggleChatbot={() => setChatbotOpen((v) => !v)}
        errorLogCount={errorLogCount}
      />

      <main className="mx-auto max-w-[1440px] px-3 sm:px-6 py-4 sm:py-8 pb-24 md:pb-12">
        {activeStep === 'hunt' && (
          <StepHunt
            episodes={episodes}
            feedNotice={feedNotice}
            feedLoading={feedLoading}
            onRefreshFeed={refreshFeed}
            selectedEpisode={selectedEpisode}
            onSelectEpisode={handleSelectEpisode}
            youtubeUrlInput={youtubeUrlInput}
            onChangeYoutubeUrl={handleChangeYoutubeUrl}
            mediaSource={mediaSource}
            uploadProgress={uploadProgress}
            onUploadFile={handleUploadFile}
            onGenerateSample={handleGenerateSample}
            analyzing={analyzing}
            analyzeError={analyzeError}
            onAnalyzeMoments={handleAnalyzeMoments}
            candidates={candidates}
            clippedHistory={clippedHistory}
            onUpdateCandidateRange={handleUpdateCandidateRange}
            onToggleClipStatus={handleToggleClipStatus}
            onOpenInEditor={handleOpenInEditor}
            onOpenRecorder={(cand) => setRecorderQueue([cand])}
            onOpenQueueRecorder={(queue) => setRecorderQueue(queue)}
            onImportVideoUrl={handleImportVideoUrl}
            importingUrl={importingUrl}
            tuning={tuning}
            onChangeTuning={handleChangeTuning}
            onResetTuning={() => setTuning(DEFAULT_TUNING)}
            fileInputRef={fileInputRef}
            onRunAutopilot={handleRunAutopilot}
            autopilotRunning={autopilotRunning}
            autopilotStatus={autopilotStatus}
            mobileBridge={mobileBridge}
            mobileBridgeOnline={mobileBridgeOnline}
            onTriggerYtdlnis={handleTriggerYtdlnis}
            onFetchTermuxClip={(cand) => {
              void handleFetchTermuxClip(cand);
            }}
            fetchingTermuxClipId={fetchingTermuxClipId}
            autopilotChoicePrompt={autopilotChoicePrompt}
            onResolveAutopilotChoice={handleResolveAutopilotChoice}
            termuxFallbackPrompt={termuxFallbackPrompt}
            onDismissTermuxFallback={() => setTermuxFallbackPrompt(null)}
            onInspectErrorWithAi={handleInspectActiveErrorWithAi}
            onOpenLiveLogs={() => setActiveStep('logs')}
          />
        )}

        {activeStep === 'edit' && (
          <StepEditor
            candidate={activeCandidate}
            mediaSource={
              (activeCandidate && recordedSourcesByClipId[activeCandidate.id]) ||
              mediaSource
            }
            youtubeVideoId={activeYoutubeId}
            settings={settings}
            onChangeSettings={handleChangeSettings}
            onUpdateCandidate={handleUpdateActiveCandidate}
            subtitles={subtitles}
            onChangeSubtitles={handleChangeSubtitles}
            extractingSubs={extractingSubs}
            subsError={subsError}
            onExtractSubtitlesWithGemini={handleExtractSubtitlesWithGemini}
            onAutoFrameSubject={handleAutoFrameSubject}
            autoFraming={autoFraming}
            onAiEnhanceEdit={handleAiEnhanceEdit}
            aiEnhancing={aiEnhancing}
            aiEnhanceNote={aiEnhanceNote}
            aiEnhanceError={aiEnhanceError}
            pausePreviewForHeavyWork={Boolean(
              uploadProgress || rendering || batchSubmitting || autopilotRunning || extractingSubs
            )}
            onOpenRecorder={() => {
              if (activeCandidate) setRecorderQueue([activeCandidate]);
            }}
            onProceedToExport={() => setActiveStep('export')}
            onBackToHunt={() => setActiveStep('hunt')}
          />
        )}

        {activeStep === 'export' && (
          <StepExport
            candidate={activeCandidate}
            allCandidates={candidates}
            mediaSource={mediaSource}
            recordedSourcesByClipId={recordedSourcesByClipId}
            settings={settings}
            onChangeSettings={handleChangeSettings}
            renderJob={renderJob}
            rendering={rendering}
            renderError={renderError}
            onStartRender={handleStartRender}
            batchJobs={batchJobs}
            batchSubmitting={batchSubmitting}
            onStartBatchRender={handleStartBatchRender}
            generatingSocial={generatingSocial}
            onRegenerateSocialPack={handleRegenerateSocialPack}
            onLogToPortfolio={handleLogToPortfolio}
            onUpdateJobPublish={handleUpdateJobPublish}
            onBackToHunt={() => setActiveStep('hunt')}
          />
        )}

        {activeStep === 'portfolio' && (
          <StepPortfolio
            portfolio={portfolio}
            clippedHistory={clippedHistory}
            onAddPortfolioEntry={handleAddPortfolioEntry}
            onUpdatePortfolioViews={handleUpdatePortfolioViews}
            onUpdatePortfolioRetention={handleUpdatePortfolioRetention}
            onDeletePortfolioEntry={handleDeletePortfolioEntry}
            onSyncYouTubeStats={handleSyncYouTubePortfolioStats}
          />
        )}

        {activeStep === 'logs' && (
          <StepLogs
            logs={studioLogs}
            onRefreshLogs={refreshStudioLogs}
            onClearLogs={clearStudioLogs}
            onSendLogsToChatbot={handleSendLogsToChatbot}
            diagnosticsReport={diagnosticsReport}
            scanningDiagnostics={scanningDiagnostics}
            onRunDiagnostics={handleRunDiagnostics}
            testingTermux={testingTermux}
            termuxOnline={mobileBridgeOnline}
            termuxTunnelUrl={mobileBridge.tunnelUrl}
            onTestTermuxBridge={async () => {
              await handleTestTermuxBridge();
            }}
          />
        )}
      </main>

      <MobileBottomDock
        activeStep={activeStep}
        onSelectStep={setActiveStep}
        errorLogCount={errorLogCount}
      />
      <OfflineIndicator />
      <GeminiChatbotDrawer
        contextSummary={chatContextSummary}
        open={chatbotOpen}
        onClose={() => setChatbotOpen(false)}
        pendingDiagnosticRequest={pendingDiagnosticRequest}
        onClearPendingDiagnostic={() => setPendingDiagnosticRequest(null)}
        onExecuteRepairAction={handleExecuteRepairAction}
      />
      <ClipRecorderModal
        queue={recorderQueue}
        youtubeVideoId={activeYoutubeId}
        ytDlpAvailable={ytDlpAvailable}
        onClose={() => setRecorderQueue([])}
        onClipCaptured={handleRecordedClipReady}
      />
      <MobileCaptureModal
        open={mobileCaptureOpen}
        bridge={mobileBridge}
        online={mobileBridgeOnline}
        oneLineCommand={oneLineCommand}
        offlineCommand={offlineCommand}
        quickRestartCommand={quickRestartCommand}
        healthCheck={bridgeHealthCheck}
        activeYoutubeUrl={youtubeUrlInput.trim() || selectedEpisode?.url}
        onClose={() => setMobileCaptureOpen(false)}
        onUpdatePreference={handleUpdateBridgePreference}
        onRegisterTunnel={handleRegisterBridgeTunnel}
        onRefreshStatus={refreshBridgeStatus}
        onTestBridge={handleTestTermuxBridge}
        serverCapabilities={serverCapabilities}
      />
    </div>
  );
};

export default App;
