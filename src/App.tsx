import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AbVariantLabel,
  BridgeHealthCheck,
  CapturePreference,
  ChatRepairActionId,
  ClipCandidate,
  ClippedHistoryRecord,
  EditorSettings,
  EpisodeSummary,
  LiveOperationProgress,
  MediaSourceInfo,
  MobileBridgeConfig,
  PortfolioEntry,
  PromptTuningConfig,
  RenderJobResult,
  SavedChannel,
  SavedVideo,
  StudioLogEntry,
  StudioStep,
  SubtitleSegment,
  SystemDiagnosticReport,
  TermuxDownloadProgress,
  TransformativeEditConfig,
  UploadedShortItem,
  YouTubePublishRecord,
} from './shared/types';
import {
  DEFAULT_TRANSFORMATIVE_CONFIG,
  applyTransformativeConfigToSettings,
} from './utils/transformativeShield';
import {
  buildBilingualYouTubeSeo,
  buildProCtaStickerSchedule,
  buildSubtitlesFromTranscript,
  buildTimelineSegments,
  buildYtdlnisIntentUrl,
  deriveDefaultEditorCues,
  extractClientYouTubeId,
  rebaseCandidateToRecordedClip,
  resolveClipMediaSource,
  stripPersianFillerWords,
} from './utils/clipMath';
import {
  isMediaSourceAllowedForCandidate,
  resolveActiveEpisodeForUrl,
  resolveAutopilotAcquisitionMethod,
  resolveHydratedStudioState,
  shouldReuseMediaSourceForYoutube,
} from './utils/diagnostics';
import {
  buildClipFilenameFromCandidate,
  describeCombinedBridgeState,
  fetchAudioBlobFromTermuxDirect,
  fetchClipBlobFromTermuxDirect,
  fetchTermuxAudioBlobFromPathDirect,
  fetchTermuxCaptionsFromUrlDirect,
  fetchTermuxFilesDirect,
  fetchTermuxLightAudioFromUrlDirect,
  fetchTermuxSliceFromPathDirect,
  fetchTermuxSmartPackFromPathDirect,
  findDownloadedTermuxFile,
  LOCAL_TERMUX_BRIDGE_URL,
  pollTermuxDownloadStatusDirect,
  probeLocalTermuxDirect,
  probeTermuxEndpointDirect,
  probeTermuxFileDirect,
  probeTermuxWithAutoFallback,
  runTermuxPreflightCheck,
  saveClipSectionToPhoneViaTermuxDirect,
  triggerTermuxDownloadDirect,
  uploadFormDataWithProgress,
  type TermuxStorageFile,
} from './utils/termuxBridge';
import {
  clearAutopilotCheckpoint,
  computeRemainingAutopilotClips,
  loadAutopilotCheckpoint,
  runSequentialQueue,
  saveAutopilotCheckpoint,
  type AutopilotCheckpoint,
  type AutopilotCheckpointClipSnapshot,
  type AutopilotQueueItem,
  type DownloadProgressSnapshot,
} from './utils/autopilotQueue';
import {
  beginClientLog,
  installGlobalErrorCatcher,
  pushClientLog,
  refreshServerLogs,
  useStudioLogs,
} from './utils/logStore';
import { MobileBottomDock, TopBar } from './components/TopBar';
import { UnifiedMobilePipelineBar } from './components/UnifiedMobilePipelineBar';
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
import { RevenuePitchDrawer } from './components/RevenuePitchDrawer';
import { ChannelManagerModal } from './components/ChannelManagerModal';
import { AutopilotTransformModal } from './components/AutopilotTransformModal';
import {
  clearInMemoryYouTubeToken,
  connectYouTubeWithGoogle,
  getInMemoryYouTubeToken,
} from './lib/youtubeAuth';
import { DEFAULT_OPTIMIZED_TUNING } from './utils/thumbnailTuning';
import { ZenStudioView } from './components/ZenStudioView';

const UI_MODE_STORAGE_KEY = 'soheil_studio_ui_mode_v1';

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
  captionMotionStyle: 'word_pop',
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
  hookVfxPreset: 'pulse_flash',
  hookIntensity: 1.0,
  bgmVolumePct: 14,
  prependCoverFrame02s: false,
};

const DEFAULT_TUNING: PromptTuningConfig = DEFAULT_OPTIMIZED_TUNING;

export const App: React.FC = () => {
  const [uiMode, setUiMode] = useState<'zen' | 'advanced'>(() => {
    try {
      const saved = window.localStorage.getItem(UI_MODE_STORAGE_KEY);
      return saved === 'advanced' ? 'advanced' : 'zen';
    } catch {
      return 'zen';
    }
  });
  const handleSetUiMode = (mode: 'zen' | 'advanced') => {
    setUiMode(mode);
    try {
      window.localStorage.setItem(UI_MODE_STORAGE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  };
  const [activeStep, setActiveStep] = useState<StudioStep>('hunt');
  const [episodes, setEpisodes] = useState<EpisodeSummary[]>([]);
  const [feedNotice, setFeedNotice] = useState('');
  const [feedLoading, setFeedLoading] = useState(false);

  const [selectedEpisode, setSelectedEpisode] = useState<EpisodeSummary | null>(null);
  const [youtubeUrlInput, setYoutubeUrlInput] = useState('');
  const [selectedTermuxFile, setSelectedTermuxFile] = useState<TermuxStorageFile | null>(null);
  const [mediaSource, setMediaSource] = useState<MediaSourceInfo | null>(null);
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);
  const [liveProgress, setLiveProgress] = useState<LiveOperationProgress | null>(null);

  const [tuning, setTuning] = useState<PromptTuningConfig>(DEFAULT_TUNING);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);

  const [candidates, setCandidates] = useState<ClipCandidate[]>([]);
  const [candidatesByEpisode, setCandidatesByEpisode] = useState<Record<string, ClipCandidate[]>>({});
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
  const [autoUploadPrivateToYouTube, setAutoUploadPrivateToYouTube] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('soheil_auto_upload_private_yt_v1');
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [autoUploadStatusMsg, setAutoUploadStatusMsg] = useState<string | null>(null);
  const autoUploadingJobIdsRef = useRef<Set<string>>(new Set());

  const handleToggleAutoUploadPrivate = (nextVal: boolean) => {
    setAutoUploadPrivateToYouTube(nextVal);
    try {
      window.localStorage.setItem('soheil_auto_upload_private_yt_v1', nextVal ? '1' : '0');
    } catch {
      // ignore storage quota errors
    }
  };

  const uploadRenderedJobPrivately = useCallback(
    async (job: RenderJobResult): Promise<{ ok: boolean; error?: string }> => {
      if (!job.outputUrl || job.status !== 'done' || job.youtubePublish) {
        return { ok: Boolean(job.youtubePublish) };
      }
      const token = getInMemoryYouTubeToken();
      if (!token) {
        return {
          ok: false,
          error: 'برای آپلود خودکار خصوصی، ابتدا حساب یوتیوب را در تب انتشار متصل کنید.',
        };
      }
      if (autoUploadingJobIdsRef.current.has(job.jobId)) {
        return { ok: false, error: 'در حال آپلود...' };
      }
      autoUploadingJobIdsRef.current.add(job.jobId);
      try {
        const matched = candidates.find((c) => c.id === job.clipId) ?? candidates[0] ?? null;
        const seoPack = matched ? buildBilingualYouTubeSeo(matched) : null;
        const combinedTitle = seoPack?.bilingualCombinedTitle || job.clipTitle || 'شورتس سهیل اقتصادی #Shorts';
        const combinedDesc = seoPack?.bilingualCombinedDescription || job.clipTitle || '';
        const tags = seoPack?.allTags || ['سهیل اقتصادی', 'Shorts'];
        const firstCommentText = seoPack
          ? [seoPack.pinnedComment, seoPack.pinnedCommentEn].filter(Boolean).join('\n\n')
          : undefined;

        setAutoUploadStatusMsg(`در حال آپلود خصوصی «${(job.clipTitle || job.clipId).slice(0, 28)}» در یوتیوب...`);
        const res = await fetch('/api/youtube/publish', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            jobId: job.jobId,
            outputUrl: job.outputUrl,
            coverUrl: job.coverUrl,
            title: combinedTitle,
            description: combinedDesc,
            tags,
            categoryId: matched?.youtubeSeo?.categoryId || '22',
            madeForKids: false,
            privacyStatus: 'private',
            postFirstComment: false,
            firstCommentText,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.publish) {
          throw new Error(data.error || 'آپلود خصوصی در یوتیوب ناموفق بود.');
        }
        const record = data.publish as YouTubePublishRecord;
        setRenderJob((prev) =>
          prev && prev.jobId === job.jobId ? { ...prev, youtubePublish: record } : prev
        );
        setBatchJobs((prev) =>
          prev.map((j) => (j.jobId === job.jobId ? { ...j, youtubePublish: record } : j))
        );
        setAutoUploadStatusMsg(
          `شورتس «${(job.clipTitle || job.clipId).slice(0, 24)}» به‌صورت خصوصی در یوتیوب ذخیره شد!`
        );
        window.setTimeout(() => setAutoUploadStatusMsg(null), 5000);
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'آپلود خصوصی ناموفق بود.';
        setAutoUploadStatusMsg(`هشدار آپلود خصوصی: ${msg}`);
        return { ok: false, error: msg };
      } finally {
        autoUploadingJobIdsRef.current.delete(job.jobId);
      }
    },
    [candidates]
  );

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
  const [autopilotQueueItems, setAutopilotQueueItems] = useState<AutopilotQueueItem[]>([]);
  const [autopilotTransfer, setAutopilotTransfer] = useState<DownloadProgressSnapshot | null>(null);
  const autopilotAbortRef = useRef<AbortController | null>(null);
  const [autoFraming, setAutoFraming] = useState(false);
  const [chatbotOpen, setChatbotOpen] = useState(false);

  const [savedChannels, setSavedChannels] = useState<SavedChannel[]>([]);
  const [savedVideos, setSavedVideos] = useState<SavedVideo[]>([]);
  const [activeChannelId, setActiveChannelId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      return localStorage.getItem('soheil_active_channel_v1');
    } catch {
      return null;
    }
  });
  const [revenueDrawerOpen, setRevenueDrawerOpen] = useState(false);
  const [channelManagerOpen, setChannelManagerOpen] = useState(false);
  const [transformConfig, setTransformConfig] = useState<TransformativeEditConfig>(
    DEFAULT_TRANSFORMATIVE_CONFIG
  );
  const [autopilotClipCount, setAutopilotClipCount] = useState<number>(3);
  const [pendingAutopilotLaunch, setPendingAutopilotLaunch] = useState<{
    mode: 'youtube' | 'local';
    termuxFile?: TermuxStorageFile;
    initialCandidates?: ClipCandidate[];
    title: string;
  } | null>(null);

  const [mobileCaptureOpen, setMobileCaptureOpen] = useState(false);
  const [mobileBridge, setMobileBridge] = useState<MobileBridgeConfig>({
    pairingCode: '------',
    capturePreference: 'termux',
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
  const [savingClipId, setSavingClipId] = useState<string | null>(null);
  const [savedShortNotice, setSavedShortNotice] = useState<Record<string, string>>({});
  const [uploadedShorts, setUploadedShorts] = useState<UploadedShortItem[]>([]);
  const [batchShortsRunning, setBatchShortsRunning] = useState(false);
  const [termuxFiles, setTermuxFiles] = useState<TermuxStorageFile[]>([]);
  const [termuxFilesLoading, setTermuxFilesLoading] = useState(false);
  const [termuxFilesError, setTermuxFilesError] = useState<string | null>(null);
  const [termuxDownloadJob, setTermuxDownloadJob] = useState<TermuxDownloadProgress | null>(null);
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
  const [autoBrollLoading, setAutoBrollLoading] = useState(false);
  const [autopilotCheckpoint, setAutopilotCheckpoint] =
    useState<AutopilotCheckpoint<MediaSourceInfo> | null>(() =>
      loadAutopilotCheckpoint<MediaSourceInfo>()
    );

  const [diagnosticsReport, setDiagnosticsReport] = useState<SystemDiagnosticReport | null>(
    null
  );
  const [scanningDiagnostics, setScanningDiagnostics] = useState(false);
  const [testingTermux, setTestingTermux] = useState(false);
  const [pendingDiagnosticRequest, setPendingDiagnosticRequest] =
    useState<PendingDiagnosticChatRequest | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const latestAnalyzeErrorRef = useRef<string | null>(null);
  const renderPollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (renderPollTimerRef.current) {
        clearTimeout(renderPollTimerRef.current);
        renderPollTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const cleanup = installGlobalErrorCatcher();
    return () => cleanup();
  }, []);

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

  useEffect(() => {
    try {
      if (activeChannelId) {
        localStorage.setItem('soheil_active_channel_v1', activeChannelId);
      } else {
        localStorage.removeItem('soheil_active_channel_v1');
      }
    } catch {
      // ignore storage errors
    }
  }, [activeChannelId]);

  const refreshFeed = useCallback(async () => {
    setFeedLoading(true);
    try {
      const res = await fetch('/api/channel/episodes');
      const data = await res.json();
      if (res.ok && Array.isArray(data.episodes)) {
        setEpisodes(data.episodes);
        setFeedNotice(data.notice || '');
        if (Array.isArray(data.savedChannels)) {
          setSavedChannels(data.savedChannels);
        }
        if (Array.isArray(data.savedVideos)) {
          setSavedVideos(data.savedVideos);
        }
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

  const resolveActiveBridgeEndpoint = useCallback(async (): Promise<{
    baseUrl: string | null;
    pairingCode: string;
  }> => {
    const probe = await probeTermuxWithAutoFallback({
      tunnelUrl: mobileBridge.tunnelUrl,
      localTimeoutMs: 1200,
      tunnelTimeoutMs: 2500,
    });
    const baseUrl =
      probe.preferredMode === 'local_direct'
        ? LOCAL_TERMUX_BRIDGE_URL
        : probe.preferredMode === 'browser_tunnel' && probe.browserTunnel?.reachable
          ? probe.browserTunnel.baseUrl
          : null;
    return { baseUrl, pairingCode: mobileBridge.pairingCode };
  }, [mobileBridge.pairingCode, mobileBridge.tunnelUrl]);

  const refreshTermuxFiles = useCallback(
    async (manual = false): Promise<TermuxStorageFile[]> => {
      setTermuxFilesLoading(true);
      setTermuxFilesError(null);
      try {
        let bridgeBase: string | null = null;
        if (manual || mobileBridgeOnline || mobileBridge.tunnelUrl) {
          const resolved = await resolveActiveBridgeEndpoint();
          bridgeBase = resolved.baseUrl;
        }
        if (bridgeBase && mobileBridge.pairingCode && mobileBridge.pairingCode !== '------') {
          const files = await fetchTermuxFilesDirect({
            baseUrl: bridgeBase,
            pairingCode: mobileBridge.pairingCode,
          });
          setTermuxFiles(files);
          return files;
        }
        if (!mobileBridge.tunnelUrl) {
          setTermuxFiles([]);
          setTermuxFilesError(
            'پل Termux متصل نیست (ابتدا در Termux گوشی دستور bash ~/soheil.sh را اجرا کنید).'
          );
          return [];
        }
        const res = await fetch('/api/bridge/termux-files');
        const data = await res.json();
        if (res.ok && data.offline !== true && Array.isArray(data.files)) {
          const files = data.files as TermuxStorageFile[];
          setTermuxFiles(files);
          return files;
        }
        setTermuxFiles([]);
        setTermuxFilesError(
          data.error || 'اسکن پوشه outputs گوشی انجام نشد (اتصال Termux را بررسی کنید).'
        );
        return [];
      } catch (err: unknown) {
        setTermuxFilesError(err instanceof Error ? err.message : 'خطا در اسکن فایل‌های گوشی');
        return [];
      } finally {
        setTermuxFilesLoading(false);
      }
    },
    [mobileBridge.pairingCode, mobileBridge.tunnelUrl, mobileBridgeOnline, resolveActiveBridgeEndpoint]
  );

  const selectDownloadedTermuxFileIntoStudio = useCallback(
    async (file: TermuxStorageFile, bridgeBaseHint?: string | null) => {
      setSelectedTermuxFile(file);
      const base = bridgeBaseHint || (await resolveActiveBridgeEndpoint()).baseUrl;
      const fileProbe =
        base && mobileBridge.pairingCode && mobileBridge.pairingCode !== '------'
          ? await probeTermuxFileDirect({
              baseUrl: base,
              pairingCode: mobileBridge.pairingCode,
              filePath: file.path,
            })
          : null;
      const streamUrl =
        base && mobileBridge.pairingCode && mobileBridge.pairingCode !== '------'
          ? `${base}/termux-file?path=${encodeURIComponent(file.path)}&code=${encodeURIComponent(mobileBridge.pairingCode)}`
          : mobileBridge.tunnelUrl && mobileBridge.pairingCode
            ? `${mobileBridge.tunnelUrl.replace(/\/+$/, '')}/termux-file?path=${encodeURIComponent(file.path)}&code=${encodeURIComponent(mobileBridge.pairingCode)}`
            : '';
      if (streamUrl) {
        setMediaSource({
          sourceId: `tmx-src-${Date.now()}`,
          filename: file.name,
          originalName: file.name,
          durationSec: fileProbe?.durationSec || 1800,
          width: fileProbe?.width || 1280,
          height: fileProbe?.height || 720,
          hasAudio: fileProbe?.hasAudio ?? true,
          fps: fileProbe?.fps || 30,
          silences: [],
          streamUrl,
          isTermuxRemote: true,
          termuxFilePath: file.path,
        });
      }
    },
    [mobileBridge.pairingCode, mobileBridge.tunnelUrl, resolveActiveBridgeEndpoint]
  );

  const startTermuxEpisodeDownload = useCallback(
    async (
      youtubeUrl: string,
      opts?: {
        abortSignal?: AbortSignal;
        onProgress?: (job: TermuxDownloadProgress) => void;
      }
    ): Promise<TermuxStorageFile | null> => {
      const cleanUrl = youtubeUrl.trim();
      if (!cleanUrl) {
        throw new Error('لینک یوتیوب معتبر نیست.');
      }
      const videoId = extractClientYouTubeId(cleanUrl);
      const { baseUrl, pairingCode } = await resolveActiveBridgeEndpoint();

      // Check existing MP4 inside Termux ~/outputs before downloading again
      const currentFiles = await refreshTermuxFiles(true);
      const alreadyPresent = findDownloadedTermuxFile(currentFiles, { videoId });
      if (alreadyPresent) {
        const doneSnapshot: TermuxDownloadProgress = {
          downloadId: `existing-${Date.now()}`,
          youtubeUrl: cleanUrl,
          videoId,
          status: 'completed',
          percent: 100,
          totalSizeText: `${alreadyPresent.sizeMb} MB`,
          etaText: '00:00',
          stageLabel: 'اپیزود از قبل در پوشه outputs آماده بود و انتخاب شد',
          filePath: alreadyPresent.path,
          fileName: alreadyPresent.name,
          startedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        setTermuxDownloadJob(doneSnapshot);
        opts?.onProgress?.(doneSnapshot);
        await selectDownloadedTermuxFileIntoStudio(alreadyPresent, baseUrl);
        return alreadyPresent;
      }

      const initialJob: TermuxDownloadProgress = {
        downloadId: `pending-${Date.now()}`,
        youtubeUrl: cleanUrl,
        videoId,
        status: 'starting',
        percent: 0,
        stageLabel: 'در حال ارسال دستور دانلود ۷۲۰p به Termux...',
        startedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      setTermuxDownloadJob(initialJob);
      opts?.onProgress?.(initialJob);

      let downloadId = '';
      if (baseUrl && pairingCode && pairingCode !== '------') {
        const res = await triggerTermuxDownloadDirect({
          baseUrl,
          pairingCode,
          youtubeUrl: cleanUrl,
        });
        downloadId = res.downloadId || '';
      } else {
        const resp = await fetch('/api/bridge/download-termux', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: cleanUrl }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          throw new Error(data.error || `خطای پل Termux (کد ${resp.status})`);
        }
        downloadId = data.downloadId || '';
      }

      if (!downloadId) {
        // Fallback if old Termux bridge (v4) has no downloadId/status tracking
        const legacyInfo: TermuxDownloadProgress = {
          ...initialJob,
          status: 'completed',
          percent: 100,
          stageLabel:
            'دانلود در Termux آغاز شد. اسکریپت Termux را با دستور جدید آپدیت کنید تا نوار پیشرفت زنده % و ETA نمایش داده شود.',
        };
        setTermuxDownloadJob(legacyInfo);
        opts?.onProgress?.(legacyInfo);
        return null;
      }

      // Poll live yt-dlp progress until completed or error (up to 45 minutes for slow mobile connections)
      const startedPollAt = Date.now();
      let consecutiveFailures = 0;
      while (Date.now() - startedPollAt < 45 * 60 * 1000) {
        if (opts?.abortSignal?.aborted) {
          throw new Error('دانلود توسط کاربر متوقف شد.');
        }
        await new Promise((r) => setTimeout(r, 1100));
        if (opts?.abortSignal?.aborted) {
          throw new Error('دانلود توسط کاربر متوقف شد.');
        }

        let jobStatus: TermuxDownloadProgress | null = null;
        try {
          if (baseUrl && pairingCode && pairingCode !== '------') {
            jobStatus = await pollTermuxDownloadStatusDirect({
              baseUrl,
              pairingCode,
              downloadId,
            });
          } else {
            const stRes = await fetch(`/api/bridge/download-status?id=${encodeURIComponent(downloadId)}`);
            if (stRes.ok) {
              const stJson = await stRes.json().catch(() => ({}));
              jobStatus = stJson.job || null;
            }
          }
          consecutiveFailures = 0;
        } catch {
          consecutiveFailures += 1;
          if (consecutiveFailures >= 8) {
            throw new Error('ارتباط با پل Termux حین دریافت وضعیت دانلود قطع شد.');
          }
          continue;
        }

        if (!jobStatus) continue;
        setTermuxDownloadJob(jobStatus);
        opts?.onProgress?.(jobStatus);

        if (jobStatus.status === 'error') {
          throw new Error(jobStatus.error || 'دانلود در Termux با خطا مواجه شد.');
        }

        if (jobStatus.status === 'completed') {
          const updatedFiles = await refreshTermuxFiles(true);
          let matched = findDownloadedTermuxFile(updatedFiles, {
            filePath: jobStatus.filePath,
            fileName: jobStatus.fileName,
            videoId: jobStatus.videoId || videoId,
          });
          if (!matched && jobStatus.filePath) {
            matched = {
              name: jobStatus.fileName || jobStatus.filePath.split('/').pop() || 'episode.mp4',
              path: jobStatus.filePath,
              folderLabel: 'Termux outputs',
              sizeBytes: 0,
              sizeMb: Number.parseFloat(jobStatus.totalSizeText || '0') || 0,
              mtime: Date.now(),
              isEpisode: true,
            };
            setTermuxFiles((prev) =>
              prev.some((f) => f.path === matched!.path) ? prev : [matched!, ...prev]
            );
          }
          if (matched) {
            await selectDownloadedTermuxFileIntoStudio(matched, baseUrl);
          }
          return matched;
        }
      }

      throw new Error('زمان دانلود اپیزود در Termux بیش از حد طولانی شد.');
    },
    [
      mobileBridge.pairingCode,
      refreshTermuxFiles,
      resolveActiveBridgeEndpoint,
      selectDownloadedTermuxFileIntoStudio,
    ]
  );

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
        } else if (!serverOnline && data.bridge?.tunnelUrl && serverCheck?.technicalCode !== 'CF_1033') {
          const fallbackProbe = await probeTermuxWithAutoFallback({
            tunnelUrl: data.bridge.tunnelUrl,
            localTimeoutMs: 700,
            tunnelTimeoutMs: 2500,
          });
          if (fallbackProbe.browserTunnel?.reachable) {
            setMobileBridgeOnline(true);
            setBridgeHealthCheck({
              reachable: true,
              latencyMs: fallbackProbe.browserTunnel.latencyMs,
              mode: 'browser_tunnel',
              checkedAt: new Date().toISOString(),
            });
          } else {
            setMobileBridgeOnline(false);
            setBridgeHealthCheck(serverCheck);
          }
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
        if (parsed.settings) {
          setSettings({ ...DEFAULT_SETTINGS, ...parsed.settings });
          if (parsed.settings.transformativeEdit) {
            setTransformConfig({
              ...DEFAULT_TRANSFORMATIVE_CONFIG,
              ...parsed.settings.transformativeEdit,
            });
          }
        }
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
          const storedByEp = (data.candidatesByEpisode || {}) as Record<string, ClipCandidate[]>;
          setCandidatesByEpisode(storedByEp);

          let initialEpId: string | null = null;
          if (Array.isArray(data.episodes) && data.episodes.length > 0) {
            setEpisodes(data.episodes);
            const first = data.episodes[0] as EpisodeSummary;
            setSelectedEpisode(first);
            if (first.url) setYoutubeUrlInput(first.url);
            initialEpId = extractClientYouTubeId(first.url) || first.videoId || null;
          }

          const hydrated = resolveHydratedStudioState({
            sources: Array.isArray(data.sources) ? (data.sources as MediaSourceInfo[]) : [],
            candidatesByEpisode: storedByEp,
            activeEpisodeId: initialEpId,
          });
          setMediaSource(hydrated.mediaSource);
          setCandidates(hydrated.candidates);
          if (hydrated.candidates[0]) {
            setActiveClipId(hydrated.candidates[0].id);
          }

          const allStoredCandidates = Object.values(storedByEp).flat();
          loadedCandidates = allStoredCandidates;

          if (Array.isArray(data.clippedHistory)) {
            setClippedHistory(data.clippedHistory);
          }
          if (Array.isArray(data.portfolio)) {
            setPortfolio(data.portfolio);
          }
          if (data.mobileBridge) {
            setMobileBridge(data.mobileBridge);
          }
          let resolvedInitialChannelId: string | null = null;
          if (Array.isArray(data.savedChannels)) {
            const list = data.savedChannels as SavedChannel[];
            setSavedChannels(list);
            const storedChannelId = (() => {
              try {
                return localStorage.getItem('soheil_active_channel_v1');
              } catch {
                return null;
              }
            })();
            const validMatch = storedChannelId && list.some((c) => c.id === storedChannelId)
              ? storedChannelId
              : list[0]?.id || null;
            resolvedInitialChannelId = validMatch;
            setActiveChannelId(validMatch);
          }
          if (Array.isArray(data.savedVideos)) {
            setSavedVideos(data.savedVideos);
            if (resolvedInitialChannelId && resolvedInitialChannelId !== 'soheileghtesadi-official') {
              const cachedForChannel = (data.savedVideos as SavedVideo[]).filter(
                (v) => v.channelRecordId === resolvedInitialChannelId
              );
              if (cachedForChannel.length > 0) {
                const mappedEps: EpisodeSummary[] = cachedForChannel.map((v) => ({
                  videoId: v.videoId,
                  channelTitle: v.channelTitle,
                  title: v.title,
                  publishedAt: v.publishedAt,
                  thumbnailUrl: v.thumbnailUrl,
                  url: v.url,
                  durationHintSec: v.durationHintSec,
                  isLiveFetched: v.isLiveFetched,
                }));
                setEpisodes(mappedEps);
                setSelectedEpisode(mappedEps[0]);
                if (mappedEps[0].url) setYoutubeUrlInput(mappedEps[0].url);
              }
            }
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
      const restoredChannelId = (() => {
        try {
          return localStorage.getItem('soheil_active_channel_v1');
        } catch {
          return null;
        }
      })();
      if (!restoredChannelId || restoredChannelId === 'soheileghtesadi-official') {
        await refreshFeed();
      }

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

  // Automatically push newly completed Shorts privately to YouTube so nothing is lost on refresh/crash
  useEffect(() => {
    if (!autoUploadPrivateToYouTube || !getInMemoryYouTubeToken()) return;
    const readyList: RenderJobResult[] = [];
    if (renderJob?.status === 'done' && renderJob.outputUrl && !renderJob.youtubePublish) {
      readyList.push(renderJob);
    }
    for (const j of batchJobs) {
      if (j.status === 'done' && j.outputUrl && !j.youtubePublish && !readyList.some((r) => r.jobId === j.jobId)) {
        readyList.push(j);
      }
    }
    for (const job of readyList) {
      if (!autoUploadingJobIdsRef.current.has(job.jobId)) {
        void uploadRenderedJobPrivately(job);
      }
    }
  }, [autoUploadPrivateToYouTube, renderJob, batchJobs, uploadRenderedJobPrivately]);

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

    const epYoutubeId = extractClientYouTubeId(ep.url) || ep.videoId;
    if (mediaSource && !shouldReuseMediaSourceForYoutube(epYoutubeId, mediaSource)) {
      setMediaSource(null);
    }
    const stored = candidatesByEpisode[epYoutubeId] || [];
    setCandidates(stored);
    setActiveClipId(stored[0]?.id ?? null);
  };

  const handleChangeYoutubeUrl = useCallback(
    (nextUrl: string) => {
      setYoutubeUrlInput(nextUrl);
      setAnalyzeError(null);
      latestAnalyzeErrorRef.current = null;
      setSelectedEpisode((prev) => resolveActiveEpisodeForUrl(nextUrl, episodes, prev));

      const nextYtId = extractClientYouTubeId(nextUrl);
      if (nextYtId) {
        setMediaSource((prev) =>
          prev && !shouldReuseMediaSourceForYoutube(nextYtId, prev) ? null : prev
        );
        const stored = candidatesByEpisode[nextYtId] || [];
        setCandidates(stored);
        setActiveClipId(stored[0]?.id ?? null);
      }
    },
    [candidatesByEpisode, episodes]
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
        const sampleList = data.candidates as ClipCandidate[];
        setCandidatesByEpisode((prev) => ({ ...prev, ['sample-studio-ep']: sampleList }));
        setCandidates(sampleList);
        if (sampleList[0]) {
          setActiveClipId(sampleList[0].id);
          rebuildDefaultSubtitles(sampleList[0], settings, data.source);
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
    // If a local Termux episode file is already selected, always analyze from that local file (no YouTube request!)
    if (selectedTermuxFile && (mode === 'youtube' || mediaSource?.isTermuxRemote)) {
      return handleSelectTermuxFile(selectedTermuxFile);
    }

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
      source: mode === 'local' ? 'gemini' : 'termux',
      stage: 'شکار لحظات وایرال',
      title: mode === 'local' ? 'تحلیل فایل MP4 با جیمینای' : 'دریافت صوت از Termux و تحلیل با جیمینای',
      detail: mode === 'local' ? `فایل: ${mediaSource?.originalName}` : `لینک: ${urlInput}`,
      endpoint: mode === 'local' ? '/api/analyze/moments' : '/api/analyze/moments-audio',
      episodeId: urlVideoId || matchedSelected?.videoId || mediaSource?.sourceId,
    });

    try {
      if (mode === 'local' && mediaSource) {
        if (mediaSource.isTermuxRemote && selectedTermuxFile) {
          setAnalyzing(false);
          return handleSelectTermuxFile(selectedTermuxFile);
        }
        const payload = {
          sourceId: mediaSource.sourceId,
          episodeId: matchedSelected?.videoId || mediaSource.sourceId,
          episodeTitle: matchedSelected?.title || mediaSource.originalName,
          tuning,
        };
        const res = await fetch('/api/analyze/moments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (res.ok && Array.isArray(data.candidates) && data.candidates.length > 0) {
          const nextList = data.candidates as ClipCandidate[];
          const epKey = String(data.episodeId || payload.episodeId || '');
          if (epKey) {
            setCandidatesByEpisode((prev) => ({ ...prev, [epKey]: nextList }));
          }
          setCandidates(nextList);
          setActiveClipId(nextList[0].id);
          rebuildDefaultSubtitles(nextList[0], settings, mediaSource);
          opLog.succeed(
            `${nextList.length} کلیپ کاندید برای «${data.episodeTitle || payload.episodeTitle}» استخراج شد.`
          );
          void refreshStudioLogs();
          return nextList;
        }
        throw new Error(data?.error || 'تحلیل لحظات وایرال فایل محلی ناموفق بود.');
      }

      // Termux-only mode for YouTube links: NEVER fire direct Gemini YouTube requests!
      if (!urlInput) {
        throw new Error('ابتدا فایل اپیزود را از تب «Termux» انتخاب کنید.');
      }

      const probe = await probeTermuxWithAutoFallback({
        tunnelUrl: mobileBridge.tunnelUrl,
        localTimeoutMs: 1200,
        tunnelTimeoutMs: 2500,
      });
      const bridgeBase =
        probe.preferredMode === 'local_direct'
          ? LOCAL_TERMUX_BRIDGE_URL
          : probe.preferredMode === 'browser_tunnel' && probe.browserTunnel?.reachable
            ? probe.browserTunnel.baseUrl
            : null;

      if (bridgeBase && mobileBridge.pairingCode && mobileBridge.pairingCode !== '------') {
        setUploadProgress('دریافت صوت کم‌حجم منحصراً از پل Termux (بدون درخواست مستقیم یوتیوب)...');
        const audioBlob = await fetchAudioBlobFromTermuxDirect({
          baseUrl: bridgeBase,
          pairingCode: mobileBridge.pairingCode,
          youtubeUrl: urlInput,
        });
        setUploadProgress('در حال ارسال صوت دریافت‌شده از Termux به جیمینای...');
        const form = new FormData();
        form.append('audio', new File([audioBlob], `tmx_audio_${Date.now()}.mp3`, { type: 'audio/mpeg' }));
        form.append('youtubeUrl', urlInput);
        form.append('episodeId', urlVideoId || matchedSelected?.videoId || '');
        form.append('episodeTitle', matchedSelected?.title || 'اپیزود سهیل اقتصادی');
        form.append('tuning', JSON.stringify(tuning));

        const audioRes = await uploadFormDataWithProgress<{
          episodeId?: string;
          episodeTitle?: string;
          candidates?: ClipCandidate[];
          error?: string;
        }>({
          url: '/api/analyze/moments-audio',
          formData: form,
        });
        if (
          audioRes.ok &&
          Array.isArray(audioRes.data?.candidates) &&
          audioRes.data.candidates.length > 0
        ) {
          const nextList = audioRes.data.candidates;
          const epKey = String(audioRes.data.episodeId || urlVideoId || matchedSelected?.videoId || '');
          if (epKey) {
            setCandidatesByEpisode((prev) => ({ ...prev, [epKey]: nextList }));
          }
          setCandidates(nextList);
          setActiveClipId(nextList[0].id);
          rebuildDefaultSubtitles(nextList[0], settings, mediaSource);
          setUploadProgress(null);
          opLog.succeed(
            `${nextList.length} کلیپ کاندید از طریق صوت Termux برای «${audioRes.data.episodeTitle || 'اپیزود'}» استخراج شد.`
          );
          void refreshStudioLogs();
          return nextList;
        }
        setUploadProgress(null);
        throw new Error(audioRes.data?.error || 'تحلیل صوت دریافتی از Termux ناموفق بود.');
      }

      // Fallback to server-side Termux tunnel ONLY (allowDirectYoutube is explicitly false)
      const res = await fetch('/api/analyze/moments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          youtubeUrl: urlInput,
          episodeId: urlVideoId || matchedSelected?.videoId,
          episodeTitle: matchedSelected?.title || 'اپیزود سهیل اقتصادی',
          tuning,
          allowDirectYoutube: false,
        }),
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.candidates) && data.candidates.length > 0) {
        const nextList = data.candidates as ClipCandidate[];
        const epKey = String(data.episodeId || urlVideoId || matchedSelected?.videoId || '');
        if (epKey) {
          setCandidatesByEpisode((prev) => ({ ...prev, [epKey]: nextList }));
        }
        setCandidates(nextList);
        setActiveClipId(nextList[0].id);
        rebuildDefaultSubtitles(nextList[0], settings, mediaSource);
        opLog.succeed(`${nextList.length} کلیپ کاندید از طریق Termux استخراج شد.`);
        void refreshStudioLogs();
        return nextList;
      }

      throw new Error(
        data?.error ||
          'ارسال مستقیم لینک یوتیوب غیرفعال است. لطفاً فایل اپیزود را از تب «Termux» انتخاب کنید.'
      );
    } catch (err) {
      setUploadProgress(null);
      const msg = err instanceof Error ? err.message : 'خطا در تحلیل هوشمند.';
      latestAnalyzeErrorRef.current = msg;
      setAnalyzeError(msg);
      opLog.fail(msg, {
        cause:
          mode === 'youtube'
            ? 'دریافت صوت از یوتیوب در Termux انجام نشد (معمولاً به‌دلیل تایید ربات/کپچای یوتیوب یا آفلاین بودن Termux).'
            : 'خطا در پردازش صوت فایل بارگذاری‌شده.',
        suggestion:
          'در تب «Termux» فایل اپیزود دانلودشده داخل پوشه outputs را انتخاب کنید تا بدون کپچا و خطا تحلیل و برش شود.',
      });
      void refreshStudioLogs();
      return [];
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSelectTermuxFile = async (file: TermuxStorageFile): Promise<ClipCandidate[]> => {
    setSelectedTermuxFile(file);
    setAnalyzing(true);
    setAnalyzeError(null);
    setUploadProgress(`در حال استخراج بسته سبک (صوت + فریم‌های کلیدی) برای ${file.name} از Termux...`);

    const matchedFileYtId = file.name.match(/\[([a-zA-Z0-9_-]{6,20})\]/)?.[1] || null;
    const cleanEpTitle = file.name.replace(/\s*\[[a-zA-Z0-9_-]{6,20}\]\.[^/.]+$/, '').replace(/\.[^/.]+$/, '');

    const opLog = beginClientLog({
      source: 'termux',
      stage: 'شکار سریع لحظات وایرال (Smart Pack)',
      title: `تحلیل سریع Termux: ${file.name}`,
      detail: `مسیر گوشی: ${file.path} (${file.sizeMb} MB)`,
      endpoint: '/api/analyze/moments-smart-pack',
    });

    try {
      const probe = await probeTermuxWithAutoFallback({
        tunnelUrl: mobileBridge.tunnelUrl,
        localTimeoutMs: 1200,
        tunnelTimeoutMs: 2500,
      });
      const bridgeBase =
        probe.preferredMode === 'local_direct'
          ? LOCAL_TERMUX_BRIDGE_URL
          : probe.preferredMode === 'browser_tunnel' && probe.browserTunnel?.reachable
            ? probe.browserTunnel.baseUrl
            : null;

      if (bridgeBase && mobileBridge.pairingCode) {
        let analysisRes: {
          ok: boolean;
          status: number;
          data: {
            episodeId?: string;
            episodeTitle?: string;
            candidates?: ClipCandidate[];
            error?: string;
          } | null;
        } | null = null;

        let probedWidth = 1280;
        let probedHeight = 720;
        let probedFps = 30;
        let probedDuration = 0;
        let usedAudioFallback = false;

        try {
          setUploadProgress('استخراج فوق‌سریع صوت کم‌حجم + فریم‌های کلیدی (بدون تبدیل سنگین ویدیو)...');
          const smartPack = await fetchTermuxSmartPackFromPathDirect({
            baseUrl: bridgeBase,
            pairingCode: mobileBridge.pairingCode,
            filePath: file.path,
            timeoutMs: 90000,
          });
          probedWidth = smartPack.width || 1280;
          probedHeight = smartPack.height || 720;
          probedFps = smartPack.fps || 30;
          probedDuration = smartPack.durationSec || 0;

          setUploadProgress(
            `ارسال بسته سبک (${smartPack.keyframes.length} فریم + صوت) به جیمینای برای شکار لحظات...`
          );
          const spResp = await fetch('/api/analyze/moments-smart-pack', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              audioBase64: smartPack.audioBase64,
              audioMimeType: smartPack.audioMimeType,
              keyframes: smartPack.keyframes,
              durationSec: smartPack.durationSec,
              episodeId: matchedFileYtId || undefined,
              episodeTitle: cleanEpTitle,
              tuning,
            }),
          });
          const spJson = (await spResp.json().catch(() => null)) as {
            episodeId?: string;
            episodeTitle?: string;
            candidates?: ClipCandidate[];
            error?: string;
          } | null;
          analysisRes = { ok: spResp.ok, status: spResp.status, data: spJson };
        } catch (smartErr) {
          const msg = smartErr instanceof Error ? smartErr.message : '';
          if (msg.includes('HTTP 404') || msg.includes('404')) {
            usedAudioFallback = true;
          } else {
            throw smartErr;
          }
        }

        if (usedAudioFallback || !analysisRes) {
          setUploadProgress('پل قدیمی Termux شناسایی شد — استخراج سریع صوت برای تحلیل...');
          const fileProbe = await probeTermuxFileDirect({
            baseUrl: bridgeBase,
            pairingCode: mobileBridge.pairingCode,
            filePath: file.path,
          }).catch(() => null);
          if (fileProbe) {
            probedWidth = fileProbe.width || probedWidth;
            probedHeight = fileProbe.height || probedHeight;
            probedFps = fileProbe.fps || probedFps;
            probedDuration = fileProbe.durationSec || probedDuration;
          }
          const audioBlob = await fetchTermuxAudioBlobFromPathDirect({
            baseUrl: bridgeBase,
            pairingCode: mobileBridge.pairingCode,
            filePath: file.path,
          });
          setUploadProgress('در حال ارسال صوت به جیمینای برای شکار لحظات...');
          const detectedAudioType = audioBlob.type || 'audio/mpeg';
          const detectedAudioExt = detectedAudioType.includes('mp4')
            ? 'm4a'
            : detectedAudioType.includes('webm')
              ? 'webm'
              : detectedAudioType.includes('ogg')
                ? 'ogg'
                : detectedAudioType.includes('wav')
                  ? 'wav'
                  : 'mp3';
          const form = new FormData();
          form.append(
            'audio',
            new File([audioBlob], `${file.name}.${detectedAudioExt}`, { type: detectedAudioType })
          );
          if (matchedFileYtId) form.append('episodeId', matchedFileYtId);
          form.append('episodeTitle', cleanEpTitle);
          form.append('tuning', JSON.stringify(tuning));

          analysisRes = await uploadFormDataWithProgress<{
            episodeId?: string;
            episodeTitle?: string;
            candidates?: ClipCandidate[];
            error?: string;
          }>({
            url: '/api/analyze/moments-audio',
            formData: form,
          });
        }

        if (
          analysisRes.ok &&
          Array.isArray(analysisRes.data?.candidates) &&
          analysisRes.data.candidates.length > 0
        ) {
          const nextList = analysisRes.data.candidates;
          const epKey = String(analysisRes.data.episodeId || matchedFileYtId || file.name);
          setCandidatesByEpisode((prev) => ({ ...prev, [epKey]: nextList }));
          setCandidates(nextList);
          setActiveClipId(nextList[0].id);

          const virtualSource: MediaSourceInfo = {
            sourceId: `tmx-src-${Date.now()}`,
            filename: file.name,
            originalName: file.name,
            durationSec: probedDuration || 1800,
            width: probedWidth,
            height: probedHeight,
            hasAudio: true,
            fps: probedFps,
            silences: [],
            streamUrl: `${bridgeBase}/termux-file?path=${encodeURIComponent(file.path)}&code=${encodeURIComponent(mobileBridge.pairingCode)}`,
            isTermuxRemote: true,
            termuxFilePath: file.path,
          };
          setMediaSource(virtualSource);
          rebuildDefaultSubtitles(nextList[0], settings, virtualSource);
          setUploadProgress(null);
          opLog.succeed(
            `${nextList.length} لحظه طلایی با تحلیل سریع ${usedAudioFallback ? 'صوت' : 'بسته هوشمند (صوت + فریم‌های کلیدی)'} از Termux شکار شد.`
          );
          void refreshStudioLogs();
          return nextList;
        }
        throw new Error(
          analysisRes.data?.error || 'تحلیل سریع فایل Termux توسط جیمینای ناموفق بود.'
        );
      }

      setUploadProgress('ارسال درخواست تحلیل سریع (Smart Pack) به پل Termux...');
      const res = await fetch('/api/bridge/termux-ingest-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filePath: file.path,
          fileName: file.name,
          tuning,
        }),
      });
      const data = await res.json();
      if (!res.ok || !Array.isArray(data.candidates) || data.candidates.length === 0) {
        throw new Error(data.error || 'تحلیل فایل محلی Termux ناموفق بود.');
      }

      const nextList = data.candidates as ClipCandidate[];
      const epKey = String(data.episodeId || matchedFileYtId || file.name);
      setCandidatesByEpisode((prev) => ({ ...prev, [epKey]: nextList }));
      setCandidates(nextList);
      setActiveClipId(nextList[0].id);
      if (data.source) {
        setMediaSource(data.source);
        rebuildDefaultSubtitles(nextList[0], settings, data.source);
      }
      setUploadProgress(null);
      opLog.succeed(`${nextList.length} لحظه طلایی با تحلیل سریع بسته هوشمند از Termux شکار شد.`);
      void refreshStudioLogs();
      return nextList;
    } catch (err: unknown) {
      setUploadProgress(null);
      const msg = err instanceof Error ? err.message : 'خطا در تحلیل فایل Termux';
      setAnalyzeError(msg);
      opLog.fail(msg);
      void refreshStudioLogs();
      return [];
    } finally {
      setAnalyzing(false);
    }
  };

  const handleLightHuntYoutube = async (overrideUrl?: string): Promise<ClipCandidate[]> => {
    const targetUrl = (overrideUrl || youtubeUrlInput || selectedEpisode?.url || '').trim();
    if (!targetUrl) {
      setAnalyzeError('ابتدا لینک ویدیوی یوتیوب را وارد کنید.');
      return [];
    }
    const ytId = extractClientYouTubeId(targetUrl);
    const startedAt = Date.now();
    const elapsed = () => (Date.now() - startedAt) / 1000;
    setAnalyzing(true);
    setAnalyzeError(null);
    setUploadProgress('در حال اتصال مستقیم به Termux (127.0.0.1:8787)...');
    setLiveProgress({
      active: true,
      title: 'شکار فوق‌سریع شورتس (صفر دانلود کامل)',
      stage: 'مرحله ۱/۳: بررسی اتصال محلی 127.0.0.1:8787...',
      percent: 10,
      elapsedSec: 0,
      tone: 'sky',
    });
    const opLog = beginClientLog({
      source: 'termux',
      stage: 'شکار سبک (زیرنویس -> صدا)',
      title: 'استخراج زیرنویس یا صوت کم‌حجم برای یافتن تایم‌کد شورتس‌ها',
      detail: targetUrl,
      endpoint: '/captions -> /light-hunt-audio',
    });
    try {
      const probe = await probeTermuxWithAutoFallback({
        tunnelUrl: mobileBridge.tunnelUrl,
        localTimeoutMs: 1100,
        tunnelTimeoutMs: 2500,
      });
      const bridgeBase =
        probe.preferredMode === 'local_direct'
          ? LOCAL_TERMUX_BRIDGE_URL
          : probe.preferredMode === 'browser_tunnel' && probe.browserTunnel?.reachable
            ? probe.browserTunnel.baseUrl
            : null;
      if (!bridgeBase || !mobileBridge.pairingCode) {
        throw new Error('برای شکار سریع بدون دانلود کل ویدیو، پل Termux گوشی باید روشن و متصل باشد (NO_TUNNEL=1 bash ~/soheil.sh).');
      }

      // Fast Path: Try /captions (zero-download, <2s) before falling back to /light-hunt-audio
      let nextList: ClipCandidate[] = [];
      let epKey = ytId || targetUrl;
      let usedCaptions = false;

      setLiveProgress({
        active: true,
        title: 'شکار فوق‌سریع شورتس (صفر دانلود)',
        stage: 'مرحله ۲/۳: دریافت زیرنویس تایم‌کددار از Termux (بدون دانلود ویدیو)...',
        percent: 32,
        elapsedSec: elapsed(),
        tone: 'sky',
      });
      try {
        const capData = await fetchTermuxCaptionsFromUrlDirect({
          baseUrl: bridgeBase,
          pairingCode: mobileBridge.pairingCode,
          youtubeUrl: targetUrl,
          timeoutMs: 35000,
        });
        setLiveProgress({
          active: true,
          title: 'شکار فوق‌سریع از زیرنویس',
          stage: `زیرنویس (${capData.lang || 'auto'}) دریافت شد — در حال تحلیل با شورای ۵ ایجنت...`,
          percent: 72,
          bytesText: `${Math.max(1, Math.round(capData.text.length / 1024))} KB متن`,
          elapsedSec: elapsed(),
          tone: 'emerald',
        });
        const capResp = await fetch('/api/analyze/moments-captions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            youtubeUrl: targetUrl,
            episodeId: ytId || undefined,
            episodeTitle: selectedEpisode?.title || 'اپیزود یوتیوب',
            transcriptText: capData.text,
            vttText: capData.vtt,
            tuning,
          }),
        });
        const capJson = (await capResp.json().catch(() => ({}))) as {
          episodeId?: string;
          candidates?: ClipCandidate[];
          error?: string;
        };
        if (capResp.ok && Array.isArray(capJson.candidates) && capJson.candidates.length > 0) {
          nextList = capJson.candidates;
          epKey = String(capJson.episodeId || ytId || targetUrl);
          usedCaptions = true;
        }
      } catch {
        // Silent fallback to 32kbps audio light hunt below
      }

      if (!usedCaptions) {
        setUploadProgress('زیرنویس آماده نبود — در حال دریافت صوت سبک ۳۲kbps از Termux...');
        setLiveProgress({
          active: true,
          title: 'شکار سبک (فقط صوت ۳۲kbps)',
          stage: 'مرحله ۲/۳: زیرنویس در دسترس نبود؛ در حال استخراج فقط صوت کم‌حجم از Termux...',
          percent: 45,
          elapsedSec: elapsed(),
          tone: 'amber',
        });

        const audioBlob = await fetchTermuxLightAudioFromUrlDirect({
          baseUrl: bridgeBase,
          pairingCode: mobileBridge.pairingCode,
          youtubeUrl: targetUrl,
          timeoutMs: 150000,
        });

        const audioMb = (audioBlob.size / (1024 * 1024)).toFixed(1);
        setUploadProgress(
          `صوت سبک دریافت شد (${audioMb} MB) — در حال آپلود و تحلیل لحظات طلایی...`
        );
        setLiveProgress({
          active: true,
          title: 'تحلیل صوت سبک با جیمینای',
          stage: `صوت دریافت شد (${audioMb} MB) — در حال ارسال به سرور برای آنالیز...`,
          percent: 62,
          bytesText: `${audioMb} MB`,
          elapsedSec: elapsed(),
          tone: 'amber',
        });

        const ext = audioBlob.type.includes('mp4') ? 'm4a' : audioBlob.type.includes('ogg') ? 'ogg' : 'mp3';
        const form = new FormData();
        form.append(
          'audio',
          new File([audioBlob], `light_${ytId || 'episode'}.${ext}`, { type: audioBlob.type || 'audio/mpeg' })
        );
        form.append('youtubeUrl', targetUrl);
        if (ytId) form.append('episodeId', ytId);
        form.append('episodeTitle', selectedEpisode?.title || 'اپیزود یوتیوب');
        form.append('tuning', JSON.stringify(tuning));

        const resp = await uploadFormDataWithProgress<{
          episodeId?: string;
          episodeTitle?: string;
          candidates?: ClipCandidate[];
          error?: string;
        }>({
          url: '/api/analyze/moments-audio',
          formData: form,
          onProgress: (snap) => {
            const pct = typeof snap.percent === 'number' ? Math.round(62 + snap.percent * 0.28) : 78;
            setLiveProgress({
              active: true,
              title: 'ارسال صوت و شکار لحظات وایرال',
              stage: 'مرحله ۳/۳: آپلود صوت سبک و دریافت تایم‌کدهای طلایی...',
              percent: Math.min(95, pct),
              speedText:
                snap.speedBps > 0
                  ? `${(snap.speedBps / (1024 * 1024)).toFixed(2)} MB/s`
                  : undefined,
              etaText:
                typeof snap.etaSec === 'number' && snap.etaSec > 0
                  ? `${Math.ceil(snap.etaSec)}s`
                  : undefined,
              bytesText: `${(snap.receivedBytes / (1024 * 1024)).toFixed(1)} / ${audioMb} MB`,
              elapsedSec: elapsed(),
              tone: 'amber',
            });
          },
        });

        if (!resp.ok || !Array.isArray(resp.data?.candidates) || resp.data.candidates.length === 0) {
          throw new Error(resp.data?.error || 'تحلیل صوت سبک برای یافتن لحظات وایرال ناموفق بود.');
        }

        nextList = resp.data.candidates;
        epKey = String(resp.data.episodeId || ytId || targetUrl);
      }

      setCandidatesByEpisode((prev) => ({ ...prev, [epKey]: nextList }));
      setCandidates(nextList);
      setActiveClipId(nextList[0].id);
      setYoutubeUrlInput(targetUrl);
      setUploadProgress(null);
      setLiveProgress({
        active: true,
        title: usedCaptions ? 'شکار از زیرنویس تکمیل شد' : 'شکار صوتی تکمیل شد',
        stage: `${nextList.length} لحظه وایرال طلایی (۳۵ تا ۵۲ ثانیه) آماده شد.`,
        percent: 100,
        elapsedSec: elapsed(),
        tone: 'emerald',
      });
      setTimeout(() => setLiveProgress((p) => (p?.percent === 100 ? null : p)), 2800);
      opLog.succeed(
        `${nextList.length} لحظه وایرال (${usedCaptions ? 'از زیرنویس صفر دانلود' : 'از صوت سبک'}) شکار شد!`
      );
      void refreshStudioLogs();
      return nextList;
    } catch (err: unknown) {
      setUploadProgress(null);
      setLiveProgress(null);
      const msg = err instanceof Error ? err.message : 'شکار سبک ناموفق بود.';
      setAnalyzeError(msg);
      opLog.fail(msg);
      void refreshStudioLogs();
      return [];
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSaveShortToPhone = async (cand: ClipCandidate, index = 1) => {
    setSavingClipId(cand.id);
    setAnalyzeError(null);
    const startedAt = Date.now();
    const fileName = buildClipFilenameFromCandidate(
      cand.hookHeadline,
      cand.startSec,
      cand.endSec,
      index
    );
    setLiveProgress({
      active: true,
      title: `ذخیره تیکه شورتس #${index} روی گوشی`,
      stage: `در حال آماده‌سازی برش دقیق (${Math.floor(cand.startSec)}s تا ${Math.ceil(cand.endSec)}s)...`,
      percent: 20,
      elapsedSec: 0,
      tone: 'sky',
    });
    try {
      const probe = await probeTermuxWithAutoFallback({
        tunnelUrl: mobileBridge.tunnelUrl,
        localTimeoutMs: 1100,
        tunnelTimeoutMs: 2500,
      });
      const bridgeBase =
        probe.preferredMode === 'local_direct'
          ? LOCAL_TERMUX_BRIDGE_URL
          : probe.preferredMode === 'browser_tunnel' && probe.browserTunnel?.reachable
            ? probe.browserTunnel.baseUrl
            : null;
      if (!bridgeBase || !mobileBridge.pairingCode) {
        throw new Error('پل Termux در دسترس نیست. لطفاً اسکریپت جدید Termux را اجرا کنید (NO_TUNNEL=1 bash ~/soheil.sh).');
      }
      const targetUrl = (youtubeUrlInput || selectedEpisode?.url || '').trim();
      const useLocalPath = selectedTermuxFile?.path || (mediaSource?.isTermuxRemote ? mediaSource.termuxFilePath : undefined);
      if (!useLocalPath && !targetUrl) {
        throw new Error('نه فایل محلی Termux و نه لینک یوتیوب برای برش در دسترس است.');
      }
      setLiveProgress({
        active: true,
        title: `در حال ذخیره «${cand.hookHeadline.slice(0, 26)}»`,
        stage: useLocalPath
          ? 'برش دقیق از فایل محلی در Termux...'
          : 'دانلود فقط همین تیکه از یوتیوب (--download-sections)...',
        percent: 55,
        elapsedSec: (Date.now() - startedAt) / 1000,
        tone: 'amber',
      });
      const result = await saveClipSectionToPhoneViaTermuxDirect({
        baseUrl: bridgeBase,
        pairingCode: mobileBridge.pairingCode,
        localFilePath: useLocalPath,
        youtubeUrl: useLocalPath ? undefined : targetUrl,
        startSec: cand.startSec,
        endSec: cand.endSec,
        fileName,
      });
      setSavedShortNotice((prev) => ({
        ...prev,
        [cand.id]: `ذخیره شد در ${result.storageDir}/${result.fileName}${result.sizeMb ? ` (${result.sizeMb} MB)` : ''}`,
      }));
      setLiveProgress({
        active: true,
        title: 'تیکه شورتس در حافظه گوشی ذخیره شد',
        stage: `${result.fileName}${result.sizeMb ? ` (${result.sizeMb} MB)` : ''}`,
        percent: 100,
        bytesText: result.sizeMb ? `${result.sizeMb} MB` : undefined,
        elapsedSec: (Date.now() - startedAt) / 1000,
        tone: 'emerald',
      });
      setTimeout(() => setLiveProgress((p) => (p?.percent === 100 ? null : p)), 2600);
      pushClientLog({
        source: 'termux',
        level: 'success',
        stage: 'ذخیره شورت در حافظه گوشی',
        title: cand.hookHeadline,
        detail: `${result.filePath} (${result.sizeMb} MB)`,
      });
      void refreshStudioLogs();
    } catch (err: unknown) {
      setLiveProgress(null);
      const msg = err instanceof Error ? err.message : 'ذخیره این شورت در حافظه گوشی ناموفق بود.';
      setAnalyzeError(msg);
      pushClientLog({
        source: 'termux',
        level: 'error',
        stage: 'ذخیره شورت در حافظه گوشی',
        title: cand.hookHeadline,
        detail: msg,
      });
    } finally {
      setSavingClipId(null);
    }
  };

  const handleBatchUploadShorts = async (files: File[]) => {
    const videoFiles = Array.from(files).filter((f) => f && f.size > 0);
    if (videoFiles.length === 0) return;
    setAnalyzeError(null);
    for (const file of videoFiles) {
      setUploadProgress(`در حال آپلود شورت «${file.name}»...`);
      try {
        const formData = new FormData();
        formData.append('video', file);
        const res = await fetch('/api/source/upload', { method: 'POST', body: formData });
        const data = await res.json();
        if (!res.ok || !data.source) {
          throw new Error(data.error || `آپلود ${file.name} ناموفق بود.`);
        }
        const newItem: UploadedShortItem = {
          id: `short-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          source: data.source as MediaSourceInfo,
          fileName: file.name,
          sizeMb: Math.round((file.size / (1024 * 1024)) * 10) / 10,
          selected: true,
          status: 'ready',
          stageText: 'آماده اجرای اتوپایلت',
        };
        setUploadedShorts((prev) => [...prev, newItem]);
      } catch (err: unknown) {
        setAnalyzeError(
          err instanceof Error ? err.message : `خطا در آپلود شورت ${file.name}`
        );
      }
    }
    setUploadProgress(null);
  };

  const handleToggleUploadedShort = (id: string) => {
    setUploadedShorts((prev) =>
      prev.map((item) => (item.id === id ? { ...item, selected: !item.selected } : item))
    );
  };

  const handleRemoveUploadedShort = (id: string) => {
    setUploadedShorts((prev) => prev.filter((item) => item.id !== id));
  };

  const handleRunBatchUploadedShortsAutopilot = async () => {
    const selectedItems = uploadedShorts.filter((s) => s.selected && s.status !== 'done');
    if (selectedItems.length === 0 || batchShortsRunning) return;
    setBatchShortsRunning(true);
    setAnalyzeError(null);

    const updateItem = (id: string, patch: Partial<UploadedShortItem>) => {
      setUploadedShorts((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
    };

    try {
      for (let idx = 0; idx < selectedItems.length; idx += 1) {
        const item = selectedItems[idx];
        try {
          updateItem(item.id, {
            status: 'analyzing',
            stageText: `(${idx + 1}/${selectedItems.length}) در حال تحلیل شورت و ساخت قلاب...`,
            error: undefined,
          });

          const cleanTitle = item.fileName.replace(/\.[^/.]+$/, '').replace(/_/g, ' ').trim();
          let cand: ClipCandidate | null = null;
          try {
            const mResp = await fetch('/api/analyze/moments', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                sourceId: item.source.sourceId,
                episodeId: `short-${item.id}`,
                episodeTitle: cleanTitle || 'شورت آپلودشده',
                tuning,
              }),
            });
            const mData = await mResp.json().catch(() => ({}));
            if (mResp.ok && Array.isArray(mData.candidates) && mData.candidates.length > 0) {
              const top = mData.candidates[0] as ClipCandidate;
              cand = {
                ...top,
                startSec: 0,
                endSec: Math.max(5, Math.min(item.source.durationSec || 58, top.endSec || item.source.durationSec || 45)),
              };
            }
          } catch {
            // Fall through to full-clip fallback candidate below
          }

          if (!cand) {
            const dur = Math.max(5, Math.min(60, item.source.durationSec || 35));
            const fallbackCues = deriveDefaultEditorCues({
              transcript: cleanTitle || 'نکته کلیدی سهیل اقتصادی',
              hookHeadline: cleanTitle || 'نکته کلیدی شورتس',
              category: 'حکمت و بیزینس',
              durationSec: dur,
              callouts: [],
            });
            cand = {
              id: `short-cand-${item.id}`,
              episodeId: `short-${item.id}`,
              episodeTitle: cleanTitle || 'شورت آماده',
              hookHeadline: cleanTitle || 'نکته کلیدی شورتس',
              category: 'حکمت و بیزینس',
              startSec: 0,
              endSec: dur,
              flashForwardStartSec: Math.min(dur * 0.4, Math.max(0, dur - 3)),
              flashForwardEndSec: Math.min(dur, Math.min(dur * 0.4, Math.max(0, dur - 3)) + 2.5),
              flashForwardQuote: cleanTitle || 'نکته طلایی',
              scores: {
                viralPotential: 86,
                brandSafety: 95,
                verdict: 'PASS',
                hooksScore: 86,
                adviceScore: 85,
                storyScore: 80,
                cleanControversyScore: 78,
              },
              transcriptPreview: cleanTitle || 'نکته کلیدی سهیل اقتصادی',
              reasonSummary: 'تولیدشده از فایل شورت برش‌خورده آپلودی',
              callouts: [],
              visualCues: fallbackCues.visualCues,
              ctaOverlays: fallbackCues.ctaOverlays,
              sfxCues: fallbackCues.sfxCues,
              youtubeSeo: {
                title: `${cleanTitle || 'نکته طلایی سهیل اقتصادی'} #Shorts`,
                pinnedComment: 'نظر شما درباره این نکته چیه؟ 👇',
                tags: ['سهیل اقتصادی', 'بیزینس', 'Shorts'],
              },
              instagramPack: {
                caption: `${cleanTitle || 'نکته کلیدی سهیل اقتصادی'}\nسیو کن تا گمش نکنی!`,
                hashtags: ['#سهیل_اقتصادی', '#شورتس', '#بیزینس'],
                coverTitle: cleanTitle || 'نکته کلیدی',
              },
              status: 'candidate',
            };
          }

          let clipFocusX = settings.subjectFocusX;
          try {
            const afResp = await fetch('/api/source/auto-frame', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                sourceId: item.source.sourceId,
                startSec: cand.startSec,
                endSec: cand.endSec,
              }),
            });
            const afData = await afResp.json().catch(() => ({}));
            if (afResp.ok && Number.isFinite(Number(afData.focusX))) {
              clipFocusX = Math.max(0.15, Math.min(0.85, Number(afData.focusX)));
            }
          } catch {}

          let clipSubs: SubtitleSegment[] = buildSubtitlesFromTranscript(
            cand.transcriptPreview,
            Math.max(5, cand.endSec - cand.startSec),
            settings.flashForwardHook ? cand.flashForwardQuote : undefined
          );
          try {
            const subResp = await fetch('/api/subtitles/extract', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                sourceId: item.source.sourceId,
                startSec: cand.startSec,
                endSec: cand.endSec,
                flashForwardStartSec: cand.flashForwardStartSec,
                flashForwardEndSec: cand.flashForwardEndSec,
                flashForwardHook: settings.flashForwardHook,
                jumpCutSilence: settings.jumpCutSilence,
                contextHint: cand.transcriptPreview,
                flashForwardQuote: cand.flashForwardQuote,
              }),
            });
            const subData = await subResp.json().catch(() => ({}));
            if (subResp.ok && Array.isArray(subData.subtitles) && subData.subtitles.length > 0) {
              clipSubs = subData.subtitles;
            }
          } catch {}

          let itemSettings: EditorSettings = { ...settings, subjectFocusX: clipFocusX };
          try {
            const aiResp = await fetch('/api/edit/ai-enhance', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                candidate: cand,
                durationSec: Math.max(5, cand.endSec - cand.startSec),
                subtitles: clipSubs,
                currentSettings: itemSettings,
                mode: 'full',
              }),
            });
            const aiData = await aiResp.json().catch(() => ({}));
            if (aiResp.ok && aiData.plan) {
              cand = {
                ...cand,
                visualCues: aiData.plan.visualCues ?? cand.visualCues,
                ctaOverlays: aiData.plan.ctaOverlays ?? cand.ctaOverlays,
                sfxCues: aiData.plan.sfxCues ?? cand.sfxCues,
              };
              if (aiData.plan.recommendedBgmTrackId) {
                itemSettings = { ...itemSettings, bgmTrackId: aiData.plan.recommendedBgmTrackId };
              }
            }
          } catch {}

          updateItem(item.id, {
            status: 'rendering',
            stageText: `(${idx + 1}/${selectedItems.length}) در حال رندر ۹:۱۶ با FFmpeg...`,
            candidate: cand,
          });

          const renderResp = await fetch('/api/render', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sourceId: item.source.sourceId,
              clipId: cand.id,
              startSec: cand.startSec,
              endSec: cand.endSec,
              flashForwardStartSec: cand.flashForwardStartSec,
              flashForwardEndSec: cand.flashForwardEndSec,
              hookHeadline: cand.hookHeadline,
              settings: itemSettings,
              subtitles: clipSubs,
              callouts: cand.callouts,
              visualCues: cand.visualCues,
              ctaOverlays: cand.ctaOverlays,
              sfxCues: cand.sfxCues,
            }),
          });
          const renderData = await renderResp.json().catch(() => ({}));
          if (!renderResp.ok || !renderData.job?.jobId) {
            throw new Error(renderData.error || 'شروع رندر ۹:۱۶ ناموفق بود.');
          }

          let job = renderData.job as RenderJobResult;
          const startedPollAt = Date.now();
          while (job.status !== 'done' && job.status !== 'error') {
            if (Date.now() - startedPollAt > 240000) {
              throw new Error('زمان رندر ۹:۱۶ به پایان رسید.');
            }
            await new Promise((r) => setTimeout(r, 2000));
            const jr = await fetch(`/api/jobs/${encodeURIComponent(job.jobId)}`);
            if (!jr.ok) continue;
            const jd = await jr.json().catch(() => null);
            if (jd?.job) {
              job = jd.job as RenderJobResult;
              updateItem(item.id, {
                status: 'rendering',
                stageText: `رندر ۹:۱۶: ${Math.round(job.progress || 0)}٪`,
                renderJob: job,
              });
            }
          }

          if (job.status === 'error') {
            throw new Error(job.error || 'رندر ۹:۱۶ با خطا مواجه شد.');
          }

          updateItem(item.id, {
            status: 'done',
            stageText: 'آماده دانلود و انتشار!',
            candidate: cand,
            renderJob: job,
          });
          setCandidates((prev) => (prev.some((c) => c.id === cand!.id) ? prev : [...prev, cand!]));
          setRecordedSourcesByClipId((prev) => ({ ...prev, [cand!.id]: item.source }));
        } catch (itemErr: unknown) {
          updateItem(item.id, {
            status: 'error',
            stageText: 'خطا در پردازش',
            error: itemErr instanceof Error ? itemErr.message : 'خطای نامشخص',
          });
        }
      }
    } finally {
      setBatchShortsRunning(false);
    }
  };

  const activeChannel = useMemo(
    () => savedChannels.find((c) => c.id === activeChannelId) || savedChannels[0] || null,
    [savedChannels, activeChannelId]
  );

  const savedVideosToEpisodes = useCallback(
    (videos: SavedVideo[]): EpisodeSummary[] =>
      videos.map((v) => ({
        videoId: v.videoId,
        channelTitle: v.channelTitle,
        title: v.title,
        publishedAt: v.publishedAt,
        thumbnailUrl: v.thumbnailUrl,
        url: v.url,
        durationHintSec: v.durationHintSec,
        isLiveFetched: v.isLiveFetched,
      })),
    []
  );

  const handleSyncChannel = useCallback(
    async (channelId: string) => {
      const res = await fetch(`/api/channels/${encodeURIComponent(channelId)}/sync`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'همگام‌سازی کانال انجام نشد.');
      }
      if (Array.isArray(data.savedChannels)) setSavedChannels(data.savedChannels);
      if (Array.isArray(data.savedVideos)) {
        setSavedVideos(data.savedVideos);
        if (activeChannelId === channelId) {
          const chEps = savedVideosToEpisodes(
            (data.savedVideos as SavedVideo[]).filter((v) => v.channelRecordId === channelId)
          );
          if (chEps.length > 0) {
            setEpisodes(chEps);
            setSelectedEpisode(chEps[0]);
            if (chEps[0].url) setYoutubeUrlInput(chEps[0].url);
          }
        }
      }
      if (data.notice) setFeedNotice(String(data.notice));
    },
    [activeChannelId, savedVideosToEpisodes]
  );

  const handleSelectChannel = useCallback(
    (channel: SavedChannel) => {
      setActiveChannelId(channel.id);
      setAnalyzeError(null);
      const cached = savedVideosToEpisodes(
        savedVideos.filter((v) => v.channelRecordId === channel.id)
      );
      if (cached.length > 0) {
        setEpisodes(cached);
        setSelectedEpisode(cached[0]);
        if (cached[0].url) setYoutubeUrlInput(cached[0].url);
        const epYtId = extractClientYouTubeId(cached[0].url) || cached[0].videoId;
        const stored = candidatesByEpisode[epYtId] || [];
        setCandidates(stored);
        setActiveClipId(stored[0]?.id ?? null);
        setFeedNotice(`${cached.length} ویدیوی ذخیره‌شده از «${channel.title}» نمایش داده شد.`);
      } else {
        setEpisodes([]);
        setFeedNotice(`در حال همگام‌سازی ویدیوهای «${channel.title}»...`);
        void handleSyncChannel(channel.id).catch((err) => {
          setFeedNotice(err instanceof Error ? err.message : 'همگام‌سازی انجام نشد.');
        });
      }
    },
    [candidatesByEpisode, handleSyncChannel, savedVideos, savedVideosToEpisodes]
  );

  const handleAddChannelOrVideo = useCallback(
    async (input: { urlOrHandle: string; category?: string }) => {
      const res = await fetch('/api/channels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'ثبت کانال یا ویدیو انجام نشد.');
      }
      const nextChannels = Array.isArray(data.savedChannels)
        ? (data.savedChannels as SavedChannel[])
        : savedChannels;
      const nextVideos = Array.isArray(data.savedVideos)
        ? (data.savedVideos as SavedVideo[])
        : savedVideos;
      setSavedChannels(nextChannels);
      setSavedVideos(nextVideos);

      const created = data.channel as SavedChannel | undefined;
      if (created) {
        setActiveChannelId(created.id);
        const chEps = savedVideosToEpisodes(
          nextVideos.filter((v) => v.channelRecordId === created.id)
        );
        if (chEps.length > 0) {
          setEpisodes(chEps);
          const addedId = data.addedVideo?.videoId;
          const target = (addedId && chEps.find((e) => e.videoId === addedId)) || chEps[0];
          setSelectedEpisode(target);
          if (target.url) setYoutubeUrlInput(target.url);
        }
      }
      if (data.notice) setFeedNotice(String(data.notice));
    },
    [savedChannels, savedVideos, savedVideosToEpisodes]
  );

  const handleDeleteChannel = useCallback(
    async (channelId: string) => {
      const res = await fetch(`/api/channels/${encodeURIComponent(channelId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'حذف کانال انجام نشد.');
      }
      const nextChannels = Array.isArray(data.savedChannels)
        ? (data.savedChannels as SavedChannel[])
        : [];
      const nextVideos = Array.isArray(data.savedVideos)
        ? (data.savedVideos as SavedVideo[])
        : [];
      setSavedChannels(nextChannels);
      setSavedVideos(nextVideos);
      if (activeChannelId === channelId) {
        const fallback = nextChannels[0] || null;
        setActiveChannelId(fallback?.id || null);
        if (fallback) {
          const chEps = savedVideosToEpisodes(
            nextVideos.filter((v) => v.channelRecordId === fallback.id)
          );
          setEpisodes(chEps);
          setSelectedEpisode(chEps[0] || null);
          if (chEps[0]?.url) setYoutubeUrlInput(chEps[0].url);
        } else {
          setEpisodes([]);
          setSelectedEpisode(null);
        }
      }
    },
    [activeChannelId, savedVideosToEpisodes]
  );

  const handleRunTermuxAutopilot = async (file: TermuxStorageFile) => {
    const previousPath = selectedTermuxFile?.path;
    setSelectedTermuxFile(file);
    let list = previousPath === file.path && candidates.length > 0 ? candidates : [];
    if (list.length === 0) {
      list = await handleSelectTermuxFile(file);
    }
    if (list.length > 0) {
      requestAutopilotLaunch('local', { termuxFile: file, initialCandidates: list });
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
    if (typeof patch.targetClipCount === 'number' && patch.targetClipCount > 0) {
      setAutopilotClipCount(patch.targetClipCount);
    }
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
    if (mediaSource.isTermuxRemote) {
      setSubsError('این ویدیو هنوز روی حافظه گوشی (Termux) است. ابتدا برش این کلیپ را از Termux دریافت کنید.');
      return;
    }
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
    if (
      !isMediaSourceAllowedForCandidate({
        candidate: activeCandidate,
        mediaSource,
        recordedSourcesByClipId,
      })
    ) {
      setRenderError(
        'برای رندر این کلیپ، ابتدا فایل MP4 اپیزود یا برش واقعی از Termux را دریافت کنید (فایل تست استودیو مجاز نیست).'
      );
      return;
    }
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
          profanityIntervals: activeCandidate.profanityIntervals,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.job) {
        throw new Error(data.error || 'شروع رندر ناموفق بود.');
      }

      const jobId = data.job.jobId as string;
      setRenderJob(data.job);

      if (renderPollTimerRef.current) {
        clearTimeout(renderPollTimerRef.current);
        renderPollTimerRef.current = null;
      }

      let consecutiveFailures = 0;
      const MAX_POLL_FAILURES = 12;

      const poll = async () => {
        try {
          const jr = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
          if (jr.status === 404) {
            setRenderError('وضعیت رندر روی سرور یافت نشد (احتمالاً سرور ری‌استارت شده است). دوباره رندر را شروع کنید.');
            setRendering(false);
            renderPollTimerRef.current = null;
            return;
          }
          const jdata = await jr.json().catch(() => null);
          if (jr.ok && jdata?.job) {
            consecutiveFailures = 0;
            setRenderJob(jdata.job);
            if (jdata.job.status === 'done') {
              setRendering(false);
              renderPollTimerRef.current = null;
              return;
            }
            if (jdata.job.status === 'error') {
              setRenderError(jdata.job.error || jdata.job.message);
              setRendering(false);
              renderPollTimerRef.current = null;
              return;
            }
          } else {
            consecutiveFailures += 1;
            if (consecutiveFailures >= MAX_POLL_FAILURES) {
              setRenderError('ارتباط با سرور برای دریافت وضعیت رندر قطع شد. لطفاً صفحه لاگ را بررسی کنید.');
              setRendering(false);
              renderPollTimerRef.current = null;
              return;
            }
          }
          renderPollTimerRef.current = setTimeout(poll, 1000);
        } catch {
          consecutiveFailures += 1;
          if (consecutiveFailures >= MAX_POLL_FAILURES) {
            setRenderError('ارتباط شبکه هنگام بررسی وضعیت رندر قطع شد.');
            setRendering(false);
            renderPollTimerRef.current = null;
            return;
          }
          renderPollTimerRef.current = setTimeout(poll, 1500);
        }
      };

      renderPollTimerRef.current = setTimeout(poll, 900);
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
      const selectedClips = candidates.filter(
        (c) =>
          selectedClipIds.includes(c.id) &&
          isMediaSourceAllowedForCandidate({
            candidate: c,
            mediaSource,
            recordedSourcesByClipId,
          })
      );
      if (selectedClips.length === 0) {
        throw new Error('هیچ منبع ویدیویی واقعی متناسب با کلیپ‌های انتخابی آماده نیست.');
      }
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
        const baseVisualCues =
          cand.visualCues && cand.visualCues.length > 0
            ? cand.visualCues
            : deriveDefaultEditorCues({
                transcript: cand.transcriptPreview,
                hookHeadline: cand.hookHeadline,
                category: cand.category,
                durationSec: tl.totalOutputSec,
                callouts: cand.callouts,
              }).visualCues;
        const baseSfxCues =
          cand.sfxCues && cand.sfxCues.length > 0
            ? cand.sfxCues
            : deriveDefaultEditorCues({
                transcript: cand.transcriptPreview,
                hookHeadline: cand.hookHeadline,
                category: cand.category,
                durationSec: tl.totalOutputSec,
                callouts: cand.callouts,
              }).sfxCues;
        const proCtaOverlays =
          cand.ctaOverlays && cand.ctaOverlays.length >= 4
            ? cand.ctaOverlays
            : buildProCtaStickerSchedule({
                durationSec: tl.totalOutputSec,
                callouts: cand.callouts,
                visualCues: baseVisualCues,
                pinnedQuestion: cand.youtubeSeo?.pinnedComment,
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
          visualCues: baseVisualCues,
          ctaOverlays: proCtaOverlays,
          sfxCues: baseSfxCues,
          profanityIntervals: cand.profanityIntervals,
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
    publishedUrl?: string,
    variantLabel?: AbVariantLabel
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
          variantLabel,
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
    if (!recordedSourcesByClipId[activeCandidate.id] && mediaSource?.isTermuxRemote) {
      setAnalyzeError('این ویدیو هنوز در حافظه گوشی (Termux) است. ابتدا برش کلیپ را دریافت کنید تا کادربندی هوشمند انجام شود.');
      return null;
    }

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
    options?:
      | boolean
      | {
          suppressFallbackModal?: boolean;
          signal?: AbortSignal;
          onProgress?: (snap: DownloadProgressSnapshot | null) => void;
          termuxFile?: TermuxStorageFile | null;
        }
  ): Promise<MediaSourceInfo | null> => {
    const opts =
      typeof options === 'boolean' ? { suppressFallbackModal: options } : (options ?? {});
    const suppressFallbackModal = Boolean(opts.suppressFallbackModal);
    const activeTermuxFile = opts.termuxFile !== undefined ? opts.termuxFile : selectedTermuxFile;
    const ytUrl = youtubeUrlInput.trim() || selectedEpisode?.url || '';
    if (!ytUrl && !activeTermuxFile) return null;

    const emitTransfer = (snap: DownloadProgressSnapshot | null) => {
      setAutopilotTransfer(snap);
      opts.onProgress?.(snap);
    };

    setFetchingTermuxClipId(cand.id);
    setAnalyzeError(null);
    latestAnalyzeErrorRef.current = null;
    setUploadProgress(`در حال برش/دریافت دقیق از Termux موبایل برای «${cand.hookHeadline}»...`);
    const tmxLog = beginClientLog({
      source: 'termux',
      stage: 'برش و دریافت از گوشی',
      title: `درخواست برش «${cand.hookHeadline.slice(0, 35)}» از Termux`,
      detail: `بازه ${cand.startSec.toFixed(1)}s تا ${cand.endSec.toFixed(1)}s${activeTermuxFile ? ` · فایل: ${activeTermuxFile.name}` : ''}`,
      endpoint: activeTermuxFile ? '/api/bridge/termux-slice' : '/api/bridge/fetch-section',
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
        const upRes = await uploadFormDataWithProgress<{ source?: MediaSourceInfo; error?: string }>({
          url: '/api/source/upload-recorded',
          formData: form,
          signal: opts.signal,
          onProgress: (snap) =>
            emitTransfer({
              ...snap,
              label: `ارسال «${cand.hookHeadline.slice(0, 28)}» به سرور (${viaLabel})`,
            }),
        });
        if (!upRes.ok || !upRes.data?.source) {
          throw new Error(upRes.data?.error || 'آپلود برش دریافت‌شده از Termux به استودیو ناموفق بود.');
        }
        return upRes.data.source as MediaSourceInfo;
      };

      let fetchedSource: MediaSourceInfo | null = null;
      let usedMode: 'local_direct' | 'browser_tunnel' | 'server_tunnel' = 'server_tunnel';

      if (activeTermuxFile) {
        // Direct local file slicing on phone (zero YouTube requests, zero bot checks)!
        const localProbe = await probeLocalTermuxDirect(1200);
        if (localProbe.reachable) {
          setUploadProgress(`در حال برش مستقیم در Termux گوشی برای «${cand.hookHeadline}»...`);
          emitTransfer({
            phase: 'downloading',
            receivedBytes: 0,
            totalBytes: null,
            percent: null,
            speedBps: 0,
            etaSec: null,
            elapsedSec: 0,
            label: `برش مستقیم «${cand.hookHeadline.slice(0, 28)}» در گوشی`,
          });
          const blob = await fetchTermuxSliceFromPathDirect({
            baseUrl: LOCAL_TERMUX_BRIDGE_URL,
            pairingCode: mobileBridge.pairingCode,
            filePath: activeTermuxFile.path,
            startSec: cand.startSec,
            endSec: cand.endSec,
            signal: opts.signal,
            onProgress: (snap) =>
              emitTransfer({
                ...snap,
                label: `برش «${cand.hookHeadline.slice(0, 28)}» در گوشی`,
              }),
          });
          fetchedSource = await uploadDirectBlob(blob, 'برش مستقیم گوشی');
          usedMode = 'local_direct';
        } else {
          const res = await fetch('/api/bridge/termux-slice', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: opts.signal,
            body: JSON.stringify({
              filePath: activeTermuxFile.path,
              startSec: cand.startSec,
              endSec: cand.endSec,
              clipTitle: cand.hookHeadline,
            }),
          });
          const data = await res.json();
          if (res.ok && data.source) {
            fetchedSource = data.source as MediaSourceInfo;
            usedMode = 'server_tunnel';
          } else if (mobileBridge.tunnelUrl) {
            const blob = await fetchTermuxSliceFromPathDirect({
              baseUrl: mobileBridge.tunnelUrl,
              pairingCode: mobileBridge.pairingCode,
              filePath: activeTermuxFile.path,
              startSec: cand.startSec,
              endSec: cand.endSec,
              signal: opts.signal,
              onProgress: (snap) =>
                emitTransfer({
                  ...snap,
                  label: `برش «${cand.hookHeadline.slice(0, 28)}» از تانل مرورگر`,
                }),
            });
            fetchedSource = await uploadDirectBlob(blob, 'تانل مستقیم مرورگر');
            usedMode = 'browser_tunnel';
          } else {
            throw new Error(data.error || 'برش فایل در Termux انجام نشد.');
          }
        }
      } else {
        // 1) Fastest & most reliable: direct same-phone Termux bridge (127.0.0.1:8787)
        const localProbe = await probeLocalTermuxDirect(1200);
        if (localProbe.reachable) {
          setUploadProgress(`در حال دانلود مستقیم از Termux گوشی (127.0.0.1:8787) برای «${cand.hookHeadline}»...`);
          emitTransfer({
            phase: 'downloading',
            receivedBytes: 0,
            totalBytes: null,
            percent: null,
            speedBps: 0,
            etaSec: null,
            elapsedSec: 0,
            label: `دانلود «${cand.hookHeadline.slice(0, 28)}» از گوشی (127.0.0.1:8787)`,
          });
          const blob = await fetchClipBlobFromTermuxDirect({
            baseUrl: LOCAL_TERMUX_BRIDGE_URL,
            pairingCode: mobileBridge.pairingCode,
            youtubeUrl: ytUrl,
            startSec: cand.startSec,
            endSec: cand.endSec,
            signal: opts.signal,
            onProgress: (snap) =>
              emitTransfer({
                ...snap,
                label: `دانلود «${cand.hookHeadline.slice(0, 28)}» از گوشی (127.0.0.1:8787)`,
              }),
          });
          fetchedSource = await uploadDirectBlob(blob, 'اتصال مستقیم گوشی');
          usedMode = 'local_direct';
        } else {
          // 2) Try server-side tunnel fetch
          const res = await fetch('/api/bridge/fetch-section', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: opts.signal,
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
          } else if (mobileBridge.tunnelUrl && data.technicalCode !== 'CF_1033') {
            // 3) Fallback: browser-direct fetch via Cloudflare tunnel (bypasses server proxy 502)
            const browserTunnelProbe = await probeTermuxEndpointDirect(mobileBridge.tunnelUrl, 3000);
            if (browserTunnelProbe.reachable) {
              setUploadProgress(`در حال دانلود مستقیم از تانل Termux روی مرورگر گوشی برای «${cand.hookHeadline}»...`);
              emitTransfer({
                phase: 'downloading',
                receivedBytes: 0,
                totalBytes: null,
                percent: null,
                speedBps: 0,
                etaSec: null,
                elapsedSec: 0,
                label: `دانلود «${cand.hookHeadline.slice(0, 28)}» از تانل مرورگر`,
              });
              const blob = await fetchClipBlobFromTermuxDirect({
                baseUrl: mobileBridge.tunnelUrl,
                pairingCode: mobileBridge.pairingCode,
                youtubeUrl: ytUrl,
                startSec: cand.startSec,
                endSec: cand.endSec,
                signal: opts.signal,
                onProgress: (snap) =>
                  emitTransfer({
                    ...snap,
                    label: `دانلود «${cand.hookHeadline.slice(0, 28)}» از تانل مرورگر`,
                  }),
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
      emitTransfer(null);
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
      if (err instanceof Error && err.name === 'AbortError') {
        setUploadProgress(null);
        emitTransfer(null);
        tmxLog.warn('دریافت برش از Termux لغو شد.');
        return null;
      }
      const msg =
        err instanceof Error
          ? err.message
          : 'دریافت برش از Termux ناموفق بود.';
      setUploadProgress(null);
      emitTransfer(null);
      tmxLog.fail(msg, {
        cause: 'ممکن است Termux روی گوشی بسته شده باشد یا پروکسی سرور تانل را مسدود کرده باشد.',
        suggestion: 'اسکریپت جدید Termux را اجرا کنید تا اتصال مستقیم 127.0.0.1:8787 فعال شود یا از YTDLnis استفاده کنید.',
        httpStatus: 422,
      });
      void refreshStudioLogs();
      latestAnalyzeErrorRef.current = msg;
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

  const handleAutoKeywordBroll = async () => {
    if (!activeCandidate) return;
    setAutoBrollLoading(true);
    setAiEnhanceError(null);
    setAiEnhanceNote(null);
    try {
      const transcript =
        subtitles.map((s) => s.text).join(' ') || activeCandidate.transcriptPreview;
      const res = await fetch('/api/edit/auto-broll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hookHeadline: activeCandidate.hookHeadline,
          transcript,
          durationSec: Math.max(15, activeCandidate.endSec - activeCandidate.startSec),
          category: activeCandidate.category,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'تولید خودکار ویدیوی کمکی B-Roll ناموفق بود.');
      }
      const nextCues = Array.isArray(data.visualCues) ? data.visualCues : [];
      if (nextCues.length > 0) {
        handleUpdateActiveCandidate({ visualCues: nextCues });
        setSettings((prev) => ({ ...prev, showVisualCues: true }));
      }
      const matchedCount = Number(data.matchedCount || nextCues.length || 0);
      setAiEnhanceNote(
        `${matchedCount} ویدیوی کمکی (B-Roll) هماهنگ با کلمات کلیدی روی تایم‌لاین کلیپ چیده شد.`
      );
    } catch (err) {
      setAiEnhanceError(
        err instanceof Error
          ? err.message
          : 'تولید خودکار ویدیوی کمکی روی کلمات کلیدی انجام نشد.'
      );
    } finally {
      setAutoBrollLoading(false);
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

  const handleCancelAutopilot = () => {
    autopilotAbortRef.current?.abort();
    setAutopilotStatus('در حال متوقف کردن صف دستورات...');
  };

  const executeAutopilotStage3AndRender = async (params: {
    workingSource: MediaSourceInfo;
    primary: ClipCandidate;
    workingClips: ClipCandidate[];
    downloadedSourcesMap: Record<string, MediaSourceInfo>;
    rankedClipsCount: number;
    runController: AbortController;
    autoLog: ReturnType<typeof beginClientLog>;
    settingsOverride?: EditorSettings;
  }) => {
    const {
      workingSource,
      primary,
      workingClips,
      downloadedSourcesMap,
      rankedClipsCount,
      runController,
      autoLog,
      settingsOverride,
    } = params;

    let nextSettings = settingsOverride ?? settings;
    let nextSubs: SubtitleSegment[] | null = null;
    let enhanceVal: {
      visualCues?: ClipCandidate['visualCues'];
      ctaOverlays?: ClipCandidate['ctaOverlays'];
      sfxCues?: ClipCandidate['sfxCues'];
    } | null = null;
    let enrichedTop = workingClips;

    // STRICTLY SEQUENTIAL Stage 3: auto-frame -> subtitles/extract -> edit/ai-enhance -> render/batch
    const prepTasks = [
      { id: 'seq-auto-frame', label: 'کادربندی هوشمند ۹:۱۶ (Auto-Frame)', stage: 'مرحله ۳' },
      { id: 'seq-subtitles', label: 'استخراج زیرنویس دقیق فارسی', stage: 'مرحله ۳' },
      { id: 'seq-ai-enhance', label: 'کارگردانی بصری و صوتی ۲ استاد ادیت', stage: 'مرحله ۳' },
      {
        id: 'seq-render-batch',
        label: `ارسال ${workingClips.length} شورتس به صف رندر MP4`,
        stage: 'مرحله ۴',
      },
    ];

    const baseDoneItems: AutopilotQueueItem[] = [
      {
        id: 'phase-analyze',
        label: `${rankedClipsCount} لحظه وایرال انتخاب شد`,
        stage: 'مرحله ۱',
        status: 'done',
        progressPct: 100,
      },
      ...workingClips.map((c, idx) => ({
        id: `src-${c.id}`,
        label: `منبع آماده: «${c.hookHeadline.slice(0, 26)}» (${idx + 1}/${workingClips.length})`,
        stage: 'مرحله ۲',
        status: 'done' as const,
        progressPct: 100,
      })),
    ];

    const stageRes = await runSequentialQueue(
      prepTasks,
      async (task, ctx) => {
        setAutopilotStatus(`${task.stage}: ${task.label} (ارسال ترتیبی)...`);

        if (task.id === 'seq-auto-frame') {
          ctx.updateProgress(25, 'در حال بررسی موقعیت گوینده...');
          const r = await fetch('/api/source/auto-frame', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: ctx.signal,
            body: JSON.stringify({
              sourceId: workingSource.sourceId,
              startSec: primary.startSec,
              endSec: primary.endSec,
            }),
          });
          if (!r.ok) {
            throw new Error(`خطای HTTP ${r.status} در کادربندی ۹:۱۶`);
          }
          const val = await r.json();
          const focusX = Math.max(0.15, Math.min(0.85, Number(val.focusX ?? 0.5)));
          nextSettings = { ...nextSettings, subjectFocusX: focusX };
          setSettings(nextSettings);
          ctx.updateProgress(95, `کادر روی محور ${Math.round(focusX * 100)}% تنظیم شد.`);
          return val;
        }

        if (task.id === 'seq-subtitles') {
          ctx.updateProgress(25, 'در حال زمان‌بندی زیرنویس...');
          const r = await fetch('/api/subtitles/extract', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: ctx.signal,
            body: JSON.stringify({
              sourceId: workingSource.sourceId,
              startSec: primary.startSec,
              endSec: primary.endSec,
              flashForwardStartSec: primary.flashForwardStartSec,
              flashForwardEndSec: primary.flashForwardEndSec,
              flashForwardHook: nextSettings.flashForwardHook,
              jumpCutSilence: nextSettings.jumpCutSilence,
              contextHint: primary.transcriptPreview,
              flashForwardQuote: primary.flashForwardQuote,
            }),
          });
          if (!r.ok) {
            throw new Error(`خطای HTTP ${r.status} در استخراج زیرنویس`);
          }
          const val = await r.json();
          if (Array.isArray(val.subtitles) && val.subtitles.length > 0) {
            nextSubs = val.subtitles;
            setSubtitles(val.subtitles);
          }
          ctx.updateProgress(95, 'زیرنویس آماده شد.');
          return val;
        }

        if (task.id === 'seq-ai-enhance') {
          ctx.updateProgress(25, 'در حال طراحی B-Roll کلمات کلیدی و افکت صوتی...');
          const r = await fetch('/api/edit/ai-enhance', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: ctx.signal,
            body: JSON.stringify({
              hookHeadline: primary.hookHeadline,
              transcript: primary.transcriptPreview,
              durationSec: Math.max(15, primary.endSec - primary.startSec),
              category: primary.category,
              speakerSide: 'center',
            }),
          });
          if (!r.ok) {
            throw new Error(`خطای HTTP ${r.status} در کارگردانی ۲ استاد ادیت`);
          }
          enhanceVal = await r.json();
          ctx.updateProgress(95, 'تصویرسازی، CTA و SFX آماده شد.');
          return enhanceVal;
        }

        // seq-render-batch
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
          enrichedTop = workingClips.map((c) =>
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

        const batchItems = enrichedTop.map((cand) => {
          const candSourceId = resolveClipMediaSource(
            cand.id,
            downloadedSourcesMap,
            workingSource.sourceId
          );
          const candSource = downloadedSourcesMap[cand.id] || workingSource;
          const tl = buildTimelineSegments({
            clipStartSec: cand.startSec,
            clipEndSec: cand.endSec,
            silences: candSource.silences ?? [],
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
            sourceId: candSourceId,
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

        ctx.updateProgress(40, 'ارسال درخواست رندر سروری...');
        const res = await fetch('/api/render/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctx.signal,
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
        return data.jobs;
      },
      {
        signal: runController.signal,
        retries: 1,
        retryDelayMs: 900,
        timeoutMs: 75000,
        onStateChange: (items) => {
          setAutopilotQueueItems([...baseDoneItems, ...items]);
        },
      }
    );

    if (stageRes.cancelled) {
      setAutopilotStatus('صف دستورات اتوپایلت توسط کاربر متوقف شد.');
      autoLog.warn('صف دستورات اتوپایلت متوقف شد.');
      return;
    }

    const renderStep = stageRes.results.find((r) => r.id === 'seq-render-batch');
    if (!renderStep?.ok) {
      throw new Error(renderStep?.error || 'ارسال به صف رندر MP4 ناموفق بود.');
    }

    clearAutopilotCheckpoint();
    setAutopilotCheckpoint(null);
    setActiveStep('export');
    setAutopilotStatus(
      `تکمیل شد! ${enrichedTop.length} شورتس با صف ترتیبی به مرحله رندر ارسال شدند.`
    );
    autoLog.succeed(
      `اتوپایلت ترتیبی با ${enrichedTop.length} شورتس آماده با موفقیت به مرحله رندر ارسال شد.`
    );
  };

  const requestAutopilotLaunch = (
    mode: 'youtube' | 'local',
    overrideOpts?: { termuxFile?: TermuxStorageFile; initialCandidates?: ClipCandidate[] }
  ) => {
    const title =
      overrideOpts?.termuxFile?.name ||
      selectedEpisode?.title ||
      mediaSource?.originalName ||
      youtubeUrlInput.trim() ||
      'اتوپایلت تولید شورتس ۹:۱۶';
    setTransformConfig((prev) => ({
      ...prev,
      sourceAttributionLabel: prev.sourceAttributionLabel || activeChannel?.handle || '',
    }));
    setPendingAutopilotLaunch({
      mode,
      termuxFile: overrideOpts?.termuxFile,
      initialCandidates: overrideOpts?.initialCandidates,
      title,
    });
  };

  const handleConfirmAutopilotTransform = (cfg: TransformativeEditConfig) => {
    const pending = pendingAutopilotLaunch;
    setPendingAutopilotLaunch(null);
    setTransformConfig(cfg);
    const nextSettings = applyTransformativeConfigToSettings(settings, cfg);
    setSettings(nextSettings);
    if (!pending) return;
    void handleRunAutopilot(pending.mode, {
      termuxFile: pending.termuxFile,
      initialCandidates: pending.initialCandidates,
      settingsOverride: nextSettings,
      clipCount: autopilotClipCount,
    });
  };

  const ensureCopyrightShieldConfig = (): {
    nextConfig: TransformativeEditConfig;
    nextSettings: EditorSettings;
  } => {
    const nextConfig: TransformativeEditConfig = {
      ...DEFAULT_TRANSFORMATIVE_CONFIG,
      ...transformConfig,
      enabled: true,
      autoColorGrade: true,
      dynamicFraming: true,
      subtleFilmTexture: true,
      audioMasterBoost: true,
      audioMicroShift: true,
      antiRepeatMotion: true,
      pacingTrimTight: true,
      forceHookAndCallouts: true,
      sourceAttributionBadge: true,
      sourceAttributionLabel:
        transformConfig.sourceAttributionLabel?.trim() ||
        activeChannel?.handle?.trim() ||
        '@soheileghtesadi',
    };
    const nextSettings: EditorSettings = {
      ...applyTransformativeConfigToSettings(settings, nextConfig),
      flashForwardHook: settings.flashForwardHook ?? true,
      jumpCutSilence: true,
      dynamicPunchZoom: true,
      normalizeLufs: true,
      enableSfx: true,
      showCallouts: true,
      showVisualCues: true,
      showCtaOverlays: true,
      hookVfxPreset: settings.hookVfxPreset || 'zoom_burst',
      hookIntensity: settings.hookIntensity ?? 1.25,
    };
    setTransformConfig(nextConfig);
    setSettings(nextSettings);
    return { nextConfig, nextSettings };
  };

  const handleSliceCandidatesViaTermux = async (
    clipsToSlice: ClipCandidate[],
    epKey: string,
    youtubeUrl: string,
    runController: AbortController
  ): Promise<{
    rebasedClips: ClipCandidate[];
    sourcesMap: Record<string, MediaSourceInfo>;
    firstError: string | null;
    cancelled: boolean;
    partialSuccess: boolean;
  }> => {
    const downloadedSourcesMap: Record<string, MediaSourceInfo> = {
      ...recordedSourcesByClipId,
    };

    let activeCheckpoint: AutopilotCheckpoint<MediaSourceInfo> = {
      episodeId: epKey,
      episodeTitle:
        selectedEpisode?.title || clipsToSlice[0]?.episodeTitle || 'اپیزود یوتیوب',
      youtubeUrl,
      mode: 'termux',
      rankedClips: clipsToSlice as unknown as AutopilotCheckpointClipSnapshot[],
      downloadedSourcesByClipId: { ...downloadedSourcesMap },
      updatedAt: new Date().toISOString(),
    };
    saveAutopilotCheckpoint(activeCheckpoint);
    setAutopilotCheckpoint(activeCheckpoint);

    const dlQueueTasks = clipsToSlice.map((clip, i) => ({
      id: `slice-${clip.id}`,
      label: `«${clip.hookHeadline.slice(0, 28)}» (${i + 1}/${clipsToSlice.length})`,
      stage: 'برش کوتاه',
      clip,
    }));

    setAutopilotStatus(
      `مرحله ۲ از ۳: دریافت برش کوتاه (بدون دانلود کل اپیزود) برای ${clipsToSlice.length} شورت از Termux...`
    );

    const dlResult = await runSequentialQueue(
      dlQueueTasks,
      async (task, ctx) => {
        setAutopilotStatus(
          `مرحله ۲ از ۳: برش ${task.label} — فقط همان ۳۵ تا ۵۵ ثانیه دانلود می‌شود.`
        );
        const tmxSource = await handleFetchTermuxClip(task.clip, {
          suppressFallbackModal: true,
          signal: ctx.signal,
          termuxFile: null,
          onProgress: (snap) => {
            if (snap?.percent != null) {
              ctx.updateProgress(
                snap.phase === 'uploading'
                  ? Math.min(99, 70 + Math.round(snap.percent * 0.29))
                  : Math.round(snap.percent * 0.7),
                snap.label
              );
            } else if (snap) {
              ctx.updateProgress(undefined, snap.label);
            }
          },
        });
        if (!tmxSource) {
          throw new Error(
            latestAnalyzeErrorRef.current || 'دریافت این برش کوتاه از Termux ناموفق بود.'
          );
        }
        downloadedSourcesMap[task.clip.id] = tmxSource;
        activeCheckpoint = {
          ...activeCheckpoint,
          downloadedSourcesByClipId: { ...downloadedSourcesMap },
          updatedAt: new Date().toISOString(),
        };
        saveAutopilotCheckpoint(activeCheckpoint);
        setAutopilotCheckpoint(activeCheckpoint);
        return { clip: task.clip, source: tmxSource };
      },
      {
        signal: runController.signal,
        retries: 1,
        retryDelayMs: 1200,
        backoffFactor: 1.8,
        timeoutMs: 150000,
        circuitBreakerThreshold: 2,
        smartRetryOnlyTransient: true,
        onItemSettled: ({ task, ok, error }) => {
          const prevFailed = new Set(activeCheckpoint.failedClipIds || []);
          const prevErrors = { ...(activeCheckpoint.lastErrorByClipId || {}) };
          if (ok) {
            prevFailed.delete(task.clip.id);
            delete prevErrors[task.clip.id];
          } else {
            prevFailed.add(task.clip.id);
            if (error) prevErrors[task.clip.id] = error;
          }
          activeCheckpoint = {
            ...activeCheckpoint,
            failedClipIds: Array.from(prevFailed),
            lastErrorByClipId: prevErrors,
            updatedAt: new Date().toISOString(),
          };
          saveAutopilotCheckpoint(activeCheckpoint);
          setAutopilotCheckpoint(activeCheckpoint);
        },
        onStateChange: (items) => {
          setAutopilotQueueItems([
            {
              id: 'phase-hunt',
              label: `${clipsToSlice.length} لحظه وایرال توسط شورای ۵ ایجنت انتخاب شد`,
              stage: 'مرحله ۱',
              status: 'done',
              progressPct: 100,
            },
            ...items,
          ]);
        },
      }
    );

    const rebasedClips: ClipCandidate[] = [];
    for (const r of dlResult.results) {
      if (r.ok && r.value) {
        const rebased = rebaseCandidateToRecordedClip(r.value.clip, r.value.source.durationSec);
        const dur = Math.max(10, rebased.endSec - rebased.startSec);
        const ctaOverlays =
          rebased.ctaOverlays && rebased.ctaOverlays.length >= 6
            ? rebased.ctaOverlays
            : buildProCtaStickerSchedule({
                durationSec: dur,
                callouts: rebased.callouts,
                visualCues: rebased.visualCues,
                pinnedQuestion: rebased.youtubeSeo?.pinnedComment,
              });
        rebasedClips.push({ ...rebased, ctaOverlays });
      }
    }

    if (rebasedClips.length > 0) {
      const mergedMap: Record<string, MediaSourceInfo> = { ...recordedSourcesByClipId };
      for (const c of rebasedClips) {
        if (downloadedSourcesMap[c.id]) {
          mergedMap[c.id] = downloadedSourcesMap[c.id];
        }
      }
      setRecordedSourcesByClipId(mergedMap);
      const firstSource = downloadedSourcesMap[rebasedClips[0].id];
      if (firstSource) {
        setMediaSource(firstSource);
      }
      setCandidates(rebasedClips);
      setCandidatesByEpisode((prev) => ({ ...prev, [epKey]: rebasedClips }));
      setActiveClipId(rebasedClips[0].id);
    }

    const firstError = dlResult.results.find((r) => !r.ok)?.error || null;
    return {
      rebasedClips,
      sourcesMap: downloadedSourcesMap,
      firstError,
      cancelled: Boolean(dlResult.cancelled),
      partialSuccess: Boolean(dlResult.partialSuccess),
    };
  };

  const handleSliceExistingCandidates = async () => {
    const targetUrl = (youtubeUrlInput || selectedEpisode?.url || '').trim();
    if (!targetUrl || candidates.length === 0) {
      setAnalyzeError('ابتدا اپیزود و شورت‌های پیشنهادی را انتخاب کنید.');
      return;
    }
    autopilotAbortRef.current?.abort();
    const runController = new AbortController();
    autopilotAbortRef.current = runController;
    setAutopilotRunning(true);
    setAnalyzeError(null);
    latestAnalyzeErrorRef.current = null;
    setAutopilotTransfer(null);

    try {
      const preflight = await runTermuxPreflightCheck({
        pairingCode: mobileBridge.pairingCode,
        tunnelUrl: mobileBridge.tunnelUrl,
        requireCookies: false,
      });
      if (!preflight.ok) {
        setAnalyzeError(preflight.errorFa || 'پل Termux روی گوشی متصل نیست.');
        setAutopilotStatus(`توقف پیش‌بررسی: ${preflight.errorFa || 'اتصال برقرار نیست'}`);
        return;
      }
      ensureCopyrightShieldConfig();
      const epKey = extractClientYouTubeId(targetUrl) || targetUrl;
      const sliced = await handleSliceCandidatesViaTermux(
        candidates,
        epKey,
        targetUrl,
        runController
      );
      if (sliced.cancelled) {
        setAutopilotStatus('برش ویدیوها متوقف شد (قابل ادامه از همین‌جا).');
        return;
      }
      if (sliced.rebasedClips.length === 0) {
        throw new Error(sliced.firstError || 'هیچ برش ویدیویی از Termux دریافت نشد.');
      }
      setAutopilotStatus(
        `${sliced.rebasedClips.length} برش ویدیویی آماده پخش و رندر شد.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'دریافت برش‌های ویدیویی ناموفق بود.';
      setAnalyzeError(msg);
      setAutopilotStatus(`توقف با خطا: ${msg}`);
    } finally {
      setAutopilotRunning(false);
      setAutopilotTransfer(null);
      if (autopilotAbortRef.current === runController) {
        autopilotAbortRef.current = null;
      }
      void refreshStudioLogs();
    }
  };

  const handleUnifiedZenAutopilot = async (overrideUrl?: string) => {
    const targetUrl = (overrideUrl || selectedEpisode?.url || youtubeUrlInput || '').trim();
    const { nextSettings } = ensureCopyrightShieldConfig();
    const effectiveCount = Math.max(3, Math.min(6, Number(tuning.targetClipCount ?? autopilotClipCount ?? 5)));
    setAutopilotClipCount(effectiveCount);

    // Local uploaded MP4 fallback (if no YouTube URL selected)
    if (!targetUrl && mediaSource) {
      await handleRunAutopilot('local', {
        settingsOverride: nextSettings,
        clipCount: effectiveCount,
      });
      return;
    }

    if (!targetUrl) {
      setAnalyzeError('ابتدا یک اپیزود یوتیوب انتخاب کنید.');
      return;
    }

    autopilotAbortRef.current?.abort();
    const runController = new AbortController();
    autopilotAbortRef.current = runController;

    setAutopilotRunning(true);
    setAnalyzeError(null);
    latestAnalyzeErrorRef.current = null;
    setAutopilotTransfer(null);
    setAutopilotQueueItems([
      {
        id: 'phase-preflight',
        label: 'بررسی سریع اتصال Termux و کد جفت‌سازی',
        stage: 'پیش‌بررسی',
        status: 'running',
        progressPct: 15,
      },
      {
        id: 'phase-hunt',
        label: 'شکار صفر-دانلود با زیرنویس/صوت سبک + شورای ۵ ایجنت',
        stage: 'مرحله ۱',
        status: 'pending',
        progressPct: 0,
      },
      {
        id: 'phase-slice',
        label: `برش کوتاه ${effectiveCount} شورتس از Termux (بدون دانلود کل اپیزود)`,
        stage: 'مرحله ۲',
        status: 'pending',
        progressPct: 0,
      },
      {
        id: 'phase-prep',
        label: 'کادربندی هوشمند، زیرنویس متحرک و ۶ استیکر',
        stage: 'مرحله ۳',
        status: 'pending',
        progressPct: 0,
      },
    ]);
    setAutopilotStatus('پیش‌بررسی سریع پل Termux روی گوشی...');

    const unifiedLog = beginClientLog({
      source: 'termux',
      stage: 'مسیر واحد اتوپایلت',
      title: 'شروع مسیر واحد صفر-دانلود اتوپایلت',
      detail: `${targetUrl} (${effectiveCount} شورت · سپر کپی‌رایت فعال)`,
      episodeId: extractClientYouTubeId(targetUrl) || undefined,
    });

    try {
      // 0. Fast Pre-flight check (<2s)
      const preflight = await runTermuxPreflightCheck({
        pairingCode: mobileBridge.pairingCode,
        tunnelUrl: mobileBridge.tunnelUrl,
        requireCookies: false,
      });
      if (!preflight.ok) {
        const msg = preflight.errorFa || 'پل Termux روی گوشی آماده نیست. دستور NO_TUNNEL=1 bash ~/soheil.sh را اجرا کنید.';
        setAnalyzeError(msg);
        setAutopilotStatus(`توقف پیش‌بررسی: ${msg}`);
        unifiedLog.fail(msg);
        return;
      }
      setMobileBridgeOnline(true);
      if (preflight.warnings.length > 0) {
        const warnMsg = preflight.warnings.join(' | ');
        pushClientLog({
          level: 'warning',
          source: 'termux',
          stage: 'پیش‌بررسی Termux',
          title: 'هشدار پیش‌بررسی پل گوشی',
          detail: warnMsg,
        });
      }

      if (runController.signal.aborted) return;

      // 1. Zero-download hunt (/captions -> /light-hunt-audio + 5-agent council)
      setAutopilotStatus('مرحله ۱ از ۳: شکار لحظات وایرال بدون دانلود کل ویدیو (شورای ۵ ایجنت)...');
      setAutopilotQueueItems([
        {
          id: 'phase-preflight',
          label: `Termux متصل (v${preflight.version ?? '?'}) · سپر کپی‌رایت فعال`,
          stage: 'پیش‌بررسی',
          status: 'done',
          progressPct: 100,
        },
        {
          id: 'phase-hunt',
          label: 'شکار صفر-دانلود با زیرنویس/صوت سبک + شورای ۵ ایجنت',
          stage: 'مرحله ۱',
          status: 'running',
          progressPct: 40,
        },
      ]);

      const hunted = await handleLightHuntYoutube(targetUrl);
      if (runController.signal.aborted) return;
      if (hunted.length === 0) {
        throw new Error(
          latestAnalyzeErrorRef.current || 'لحظه وایرالی از این اپیزود شکار نشد.'
        );
      }

      const selectedClips = [...hunted]
        .sort((a, b) => {
          const aCons = a.agentDeliberation?.overallVerdict === 'CONSENSUS_PASS' ? 1 : 0;
          const bCons = b.agentDeliberation?.overallVerdict === 'CONSENSUS_PASS' ? 1 : 0;
          if (aCons !== bCons) return bCons - aCons;
          return b.scores.viralPotential - a.scores.viralPotential;
        })
        .slice(0, effectiveCount);

      // 2. Zero-full-download section slicing via Termux FIFO queue
      const epKey = extractClientYouTubeId(targetUrl) || targetUrl;
      const sliced = await handleSliceCandidatesViaTermux(
        selectedClips,
        epKey,
        targetUrl,
        runController
      );

      if (sliced.cancelled) {
        setAutopilotStatus('صف برش کوتاه توسط کاربر متوقف شد (قابل ادامه از همین‌جا).');
        unifiedLog.warn('صف برش کوتاه متوقف شد.');
        return;
      }

      if (sliced.rebasedClips.length === 0) {
        throw new Error(
          sliced.firstError || 'هیچ برش ویدیویی از Termux دریافت نشد.'
        );
      }

      // 3. Best-effort non-blocking auto-prep on primary clip (auto-frame + kinetic subtitles)
      const primaryClip = sliced.rebasedClips[0];
      const primarySource = sliced.sourcesMap[primaryClip.id];
      if (primarySource && !runController.signal.aborted) {
        setAutopilotStatus('مرحله ۳ از ۳: تنظیم خودکار کادربندی ۹:۱۶، زیرنویس متحرک و ۶ استیکر...');
        try {
          const afResp = await fetch('/api/source/auto-frame', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: runController.signal,
            body: JSON.stringify({
              sourceId: primarySource.sourceId,
              startSec: primaryClip.startSec,
              endSec: primaryClip.endSec,
            }),
          });
          if (afResp.ok) {
            const afJson = (await afResp.json()) as { focusX?: number };
            if (typeof afJson.focusX === 'number') {
              const focusX = Math.max(0.15, Math.min(0.85, afJson.focusX));
              setSettings((prev) => ({ ...prev, subjectFocusX: focusX }));
            }
          }
        } catch {
          // Non-blocking auto-frame fallback
        }

        try {
          const subResp = await fetch('/api/subtitles/extract', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: runController.signal,
            body: JSON.stringify({
              sourceId: primarySource.sourceId,
              startSec: primaryClip.startSec,
              endSec: primaryClip.endSec,
              flashForwardStartSec: primaryClip.flashForwardStartSec,
              flashForwardEndSec: primaryClip.flashForwardEndSec,
              flashForwardHook: nextSettings.flashForwardHook,
              jumpCutSilence: nextSettings.jumpCutSilence,
              contextHint: primaryClip.transcriptPreview,
              flashForwardQuote: primaryClip.flashForwardQuote,
            }),
          });
          if (subResp.ok) {
            const subJson = (await subResp.json()) as { subtitles?: SubtitleSegment[] };
            if (Array.isArray(subJson.subtitles) && subJson.subtitles.length > 0) {
              const cleaned = stripPersianFillerWords(subJson.subtitles).segments;
              setSubtitles(cleaned);
              setCandidates((prev) =>
                prev.map((c) =>
                  c.id === primaryClip.id ? { ...c, subtitles: cleaned } : c
                )
              );
            }
          }
        } catch {
          // Non-blocking subtitle extraction fallback
        }
      }

      setAutopilotStatus(
        `${sliced.rebasedClips.length} شورت برش‌خورده با سپر کپی‌رایت، ۶ استیکر و زیرنویس آماده بازبینی و رندر است!`
      );
      unifiedLog.succeed(
        `مسیر واحد کامل شد: ${sliced.rebasedClips.length} برش آماده در مرحله ۲.`
      );
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setAutopilotStatus('مسیر اتوپایلت متوقف شد.');
        unifiedLog.warn('مسیر اتوپایلت لغو شد.');
        return;
      }
      const msg = err instanceof Error ? err.message : 'اجرای مسیر واحد اتوپایلت ناموفق بود.';
      setAnalyzeError(msg);
      setAutopilotStatus(`توقف با خطا: ${msg}`);
      unifiedLog.fail(msg);
    } finally {
      setAutopilotRunning(false);
      setAutopilotTransfer(null);
      if (autopilotAbortRef.current === runController) {
        autopilotAbortRef.current = null;
      }
      void refreshStudioLogs();
    }
  };

  const handleRunAutopilot = async (
    mode: 'youtube' | 'local',
    overrideOpts?: {
      termuxFile?: TermuxStorageFile;
      initialCandidates?: ClipCandidate[];
      settingsOverride?: EditorSettings;
      clipCount?: number;
    }
  ) => {
    const effectiveClipCount = overrideOpts?.clipCount ?? autopilotClipCount ?? 3;
    const activeTermuxFile: TermuxStorageFile | null =
      overrideOpts?.termuxFile ?? (mode === 'youtube' ? selectedTermuxFile : null) ?? null;
    autopilotAbortRef.current?.abort();
    const runController = new AbortController();
    autopilotAbortRef.current = runController;

    setAutopilotRunning(true);
    setAnalyzeError(null);
    latestAnalyzeErrorRef.current = null;
    setAutopilotTransfer(null);
    setAutopilotQueueItems([
      {
        id: 'phase-analyze',
        label: activeTermuxFile
          ? `آماده‌سازی فایل ${activeTermuxFile.name}`
          : mode === 'youtube'
            ? 'بررسی / دانلود اپیزود ۷۲۰p در Termux'
            : 'تحلیل فایل ویدیویی',
        stage: 'مرحله ۱',
        status: 'running',
        progressPct: 10,
      },
    ]);
    setAutopilotStatus(
      activeTermuxFile
        ? 'مرحله ۱ از ۴: تحلیل کامل تصویر و صدای فایل توسط شورای ۵ ایجنت...'
        : 'مرحله ۱ از ۴: آماده‌سازی منبع و شکار لحظات وایرال...'
    );
    const autoLog = beginClientLog({
      source: activeTermuxFile || mode === 'youtube' ? 'termux' : 'client',
      stage: 'اتوپایلت ترتیبی (صف تک‌به‌تک)',
      title: activeTermuxFile
        ? `اتوپایلت فایل Termux: ${activeTermuxFile.name}`
        : `اجرای اتوپایلت صف‌دار (${mode === 'youtube' ? 'Termux' : 'فایل MP4'})`,
      detail: activeTermuxFile
        ? `فایل گوشی: ${activeTermuxFile.path}`
        : mode === 'youtube'
          ? `شروع پردازش لینک: ${youtubeUrlInput.trim()}`
          : `شروع پردازش فایل: ${mediaSource?.originalName}`,
      episodeId: activeYoutubeId || selectedEpisode?.videoId || mediaSource?.sourceId,
    });

    try {
      // Unified zero-full-download policy: never silently download an entire 720p episode.
      // When in YouTube mode without an explicitly picked local Termux file, hunt via /captions -> /light-hunt-audio
      // and slice only the selected 35-55s MP4 clips from Termux.
      if (runController.signal.aborted) {
        autoLog.warn('صف اتوپایلت توسط کاربر لغو شد.');
        setAutopilotStatus('صف اتوپایلت متوقف شد.');
        return;
      }

      let workingCandidates: ClipCandidate[] = [];
      if (overrideOpts?.initialCandidates && overrideOpts.initialCandidates.length > 0) {
        workingCandidates = overrideOpts.initialCandidates;
      } else {
        const expectedEpId =
          mode === 'local' && mediaSource
            ? mediaSource.isSample
              ? 'sample-studio-ep'
              : selectedEpisode?.videoId || mediaSource.sourceId
            : activeYoutubeId || selectedEpisode?.videoId || '';

        const matchingExisting = expectedEpId
          ? candidates.filter(
              (c) =>
                c.episodeId === expectedEpId ||
                (mode === 'local' && Boolean(mediaSource) && c.episodeId === mediaSource?.sourceId)
            )
          : [];

        workingCandidates =
          matchingExisting.length > 0
            ? matchingExisting
            : activeTermuxFile
              ? await handleSelectTermuxFile(activeTermuxFile)
              : await handleAnalyzeMoments(mode);
      }

      if (runController.signal.aborted) {
        autoLog.warn('صف اتوپایلت توسط کاربر لغو شد.');
        setAutopilotStatus('صف اتوپایلت متوقف شد.');
        return;
      }

      if (workingCandidates.length === 0) {
        throw new Error(
          latestAnalyzeErrorRef.current || 'هیچ کلیپی از این منبع استخراج نشد.'
        );
      }

      const rankedClips = [...workingCandidates]
        .sort((a, b) => {
          const aCons = a.agentDeliberation?.overallVerdict === 'CONSENSUS_PASS' ? 1 : 0;
          const bCons = b.agentDeliberation?.overallVerdict === 'CONSENSUS_PASS' ? 1 : 0;
          if (aCons !== bCons) return bCons - aCons;
          return b.scores.viralPotential - a.scores.viralPotential;
        })
        .slice(0, effectiveClipCount);

      if (rankedClips.length === 0) {
        throw new Error('هیچ لحظه‌ای برای پردازش یافت نشد.');
      }

      let primary = rankedClips[0];
      setActiveClipId(primary.id);

      // Remote Termux full episode MUST be sliced clip-by-clip before server rendering
      let workingSource: MediaSourceInfo | null =
        activeTermuxFile || mediaSource?.isTermuxRemote
          ? null
          : mode === 'youtube'
            ? shouldReuseMediaSourceForYoutube(activeYoutubeId, mediaSource)
              ? mediaSource
              : null
            : mediaSource;
      let workingClips = rankedClips;
      const downloadedSourcesMap: Record<string, MediaSourceInfo> = {
        ...recordedSourcesByClipId,
      };

      if (!workingSource && (activeYoutubeId || activeTermuxFile)) {
        let liveTermuxOnline = mobileBridgeOnline;
        if (!liveTermuxOnline && mobileBridge.termuxEnabled) {
          const quickLocal = await probeLocalTermuxDirect(800);
          if (quickLocal.reachable) {
            liveTermuxOnline = true;
            setMobileBridgeOnline(true);
            setBridgeHealthCheck({
              reachable: true,
              latencyMs: quickLocal.latencyMs,
              mode: 'local_direct',
              checkedAt: new Date().toISOString(),
            });
          }
        }

        let resolvedMethod = activeTermuxFile
          ? 'termux'
          : resolveAutopilotAcquisitionMethod({
              capturePreference: mobileBridge.capturePreference,
              termuxEnabled: mobileBridge.termuxEnabled,
              ytdlnisEnabled: mobileBridge.ytdlnisEnabled,
              termuxOnline: liveTermuxOnline,
            });

        if (resolvedMethod === 'ask') {
          setAutopilotStatus('انتخاب روش سبک دریافت ویدیو روی موبایل...');
          const picked = await new Promise<'termux' | 'ytdlnis' | 'screen_rec' | 'cancel'>((resolve) => {
            autopilotChoiceResolverRef.current = (choice) => resolve(choice);
            setAutopilotChoicePrompt({
              candidateCount: rankedClips.length,
              termuxOnline: liveTermuxOnline,
            });
          });
          if (picked === 'cancel') {
            setAutopilotStatus('اجرای اتوپایلت توسط کاربر لغو شد.');
            autoLog.warn('اتوپایلت در مرحله انتخاب روش دریافت ویدیو متوقف شد.');
            return;
          }
          resolvedMethod = picked;
        }

        if (resolvedMethod === 'termux' && mobileBridge.termuxEnabled) {
          let activeCheckpoint: AutopilotCheckpoint<MediaSourceInfo> = {
            episodeId: activeYoutubeId || rankedClips[0].episodeId,
            episodeTitle:
              activeTermuxFile?.name ||
              selectedEpisode?.title ||
              rankedClips[0].episodeTitle ||
              'اپیزود سهیل اقتصادی',
            youtubeUrl: youtubeUrlInput.trim() || selectedEpisode?.url || '',
            mode: 'termux',
            termuxFile: activeTermuxFile
              ? {
                  name: activeTermuxFile.name,
                  path: activeTermuxFile.path,
                  sizeBytes: activeTermuxFile.sizeBytes,
                  sizeMb: activeTermuxFile.sizeMb,
                  mtime: activeTermuxFile.mtime,
                  folderLabel: activeTermuxFile.folderLabel,
                  isEpisode: activeTermuxFile.isEpisode,
                }
              : undefined,
            rankedClips: rankedClips as unknown as AutopilotCheckpointClipSnapshot[],
            downloadedSourcesByClipId: { ...downloadedSourcesMap },
            updatedAt: new Date().toISOString(),
          };
          saveAutopilotCheckpoint(activeCheckpoint);
          setAutopilotCheckpoint(activeCheckpoint);

          // Strict FIFO slicing/download queue: 1 clip processed & uploaded at a time
          const dlQueueTasks = rankedClips.map((clip, i) => ({
            id: `dl-${clip.id}`,
            label: `«${clip.hookHeadline.slice(0, 30)}» (${i + 1}/${rankedClips.length})`,
            stage: activeTermuxFile ? 'برش Termux' : 'دریافت Termux',
            clip,
          }));
          setAutopilotStatus(
            activeTermuxFile
              ? `مرحله ۲ از ۴: برش یکی‌یکی ${rankedClips.length} شورتس از فایل ${activeTermuxFile.name} داخل گوشی...`
              : `مرحله ۲ از ۴: صف دریافت یکی‌یکی ${rankedClips.length} شورتس از Termux (جلوگیری از تایم‌اوت)...`
          );
          const downloadedRebased: ClipCandidate[] = [];

          const dlResult = await runSequentialQueue(
            dlQueueTasks,
            async (task, ctx) => {
              setAutopilotStatus(
                `مرحله ۲ از ۴: ${activeTermuxFile ? 'برش' : 'دریافت'} ${task.label} — تا پایان این کلیپ، کلیپ بعدی ارسال نمی‌شود.`
              );
              const tmxSource = await handleFetchTermuxClip(task.clip, {
                suppressFallbackModal: true,
                signal: ctx.signal,
                termuxFile: activeTermuxFile || undefined,
                onProgress: (snap) => {
                  if (snap?.percent != null) {
                    ctx.updateProgress(
                      snap.phase === 'uploading'
                        ? Math.min(99, 70 + Math.round(snap.percent * 0.29))
                        : Math.round(snap.percent * 0.7),
                      snap.label
                    );
                  } else if (snap) {
                    ctx.updateProgress(undefined, snap.label);
                  }
                },
              });
              if (!tmxSource) {
                throw new Error(
                  latestAnalyzeErrorRef.current ||
                    'دریافت این برش از Termux ناموفق بود.'
                );
              }
              downloadedSourcesMap[task.clip.id] = tmxSource;
              activeCheckpoint = {
                ...activeCheckpoint,
                downloadedSourcesByClipId: { ...downloadedSourcesMap },
                updatedAt: new Date().toISOString(),
              };
              saveAutopilotCheckpoint(activeCheckpoint);
              setAutopilotCheckpoint(activeCheckpoint);
              return { clip: task.clip, source: tmxSource };
            },
            {
              signal: runController.signal,
              retries: 1,
              retryDelayMs: 1200,
              backoffFactor: 1.8,
              timeoutMs: 150000,
              circuitBreakerThreshold: 2,
              smartRetryOnlyTransient: true,
              onItemSettled: ({ task, ok, error }) => {
                const prevFailed = new Set(activeCheckpoint.failedClipIds || []);
                const prevErrors = { ...(activeCheckpoint.lastErrorByClipId || {}) };
                if (ok) {
                  prevFailed.delete(task.clip.id);
                  delete prevErrors[task.clip.id];
                } else {
                  prevFailed.add(task.clip.id);
                  if (error) prevErrors[task.clip.id] = error;
                }
                activeCheckpoint = {
                  ...activeCheckpoint,
                  failedClipIds: Array.from(prevFailed),
                  lastErrorByClipId: prevErrors,
                  updatedAt: new Date().toISOString(),
                };
                saveAutopilotCheckpoint(activeCheckpoint);
                setAutopilotCheckpoint(activeCheckpoint);
              },
              onStateChange: (items) => {
                setAutopilotQueueItems([
                  {
                    id: 'phase-analyze',
                    label: `${rankedClips.length} لحظه وایرال انتخاب شد`,
                    stage: 'مرحله ۱',
                    status: 'done',
                    progressPct: 100,
                  },
                  ...items,
                ]);
              },
            }
          );

          for (const r of dlResult.results) {
            if (r.ok && r.value) {
              const { clip, source } = r.value;
              downloadedSourcesMap[clip.id] = source;
              downloadedRebased.push(rebaseCandidateToRecordedClip(clip, source.durationSec));
            }
          }

          if (dlResult.cancelled) {
            setAutopilotStatus('صف دانلود Termux توسط کاربر متوقف شد (قابل ادامه از همین کلیپ).');
            autoLog.warn('صف دانلود Termux لغو شد.');
            return;
          }

          if (downloadedRebased.length === 0) {
            const firstErr =
              dlResult.results.find((r) => !r.ok)?.error ||
              'هیچ‌کدام از برش‌ها از Termux دریافت نشد.';
            if (mobileBridge.ytdlnisEnabled) {
              setTermuxFallbackPrompt({ candidate: primary, errorMsg: firstErr });
            }
            throw new Error(firstErr);
          }

          workingSource = downloadedSourcesMap[downloadedRebased[0].id];
          primary = downloadedRebased[0];
          workingClips = downloadedRebased;
          setActiveClipId(primary.id);
        } else if (resolvedMethod === 'ytdlnis' && mobileBridge.ytdlnisEnabled) {
          setAutopilotStatus('باز کردن برش دقیق در اپ YTDLnis...');
          autoLog.succeed('لینک برش به اپ YTDLnis روی گوشی ارسال شد.');
          handleTriggerYtdlnis(primary);
          return;
        } else {
          setAutopilotStatus('شروع ضبط خودکار نوبتی از پخش‌کننده یوتیوب...');
          autoLog.succeed('پنجره ضبط هوشمند مرورگر برای شورتس‌های شکارشده باز شد.');
          setRecorderQueue([...rankedClips].sort((a, b) => a.startSec - b.startSec));
          return;
        }
      }

      if (workingSource) {
        await executeAutopilotStage3AndRender({
          workingSource,
          primary,
          workingClips,
          downloadedSourcesMap,
          rankedClipsCount: rankedClips.length,
          runController,
          autoLog,
          settingsOverride: overrideOpts?.settingsOverride,
        });
      } else {
        setActiveStep('edit');
        autoLog.succeed('لحظات شکارشده در تدوینگر آماده شدند.');
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setAutopilotStatus('صف دستورات اتوپایلت متوقف شد.');
        autoLog.warn('صف دستورات اتوپایلت توسط کاربر لغو شد.');
        return;
      }
      const msg = err instanceof Error ? err.message : 'اجرای اتوپایلت با خطا مواجه شد.';
      setAnalyzeError(msg);
      setAutopilotStatus(`توقف با خطا: ${msg}`);
      autoLog.fail(msg, {
        cause: 'توقف در یکی از مراحل صف اتوپایلت (تحلیل لینک، پل Termux یا صف رندر).',
        suggestion: 'دکمه «بررسی علت خطا با هوش مصنوعی» یا تب «لاگ زنده» را باز کنید.',
      });
    } finally {
      setAutopilotRunning(false);
      setAutopilotTransfer(null);
      if (autopilotAbortRef.current === runController) {
        autopilotAbortRef.current = null;
      }
      void refreshStudioLogs();
    }
  };

  const handleDiscardAutopilotCheckpoint = () => {
    clearAutopilotCheckpoint();
    setAutopilotCheckpoint(null);
  };

  const handleResumeAutopilot = async () => {
    const checkpoint = autopilotCheckpoint ?? loadAutopilotCheckpoint<MediaSourceInfo>();
    if (!checkpoint || checkpoint.rankedClips.length === 0) return;

    autopilotAbortRef.current?.abort();
    const runController = new AbortController();
    autopilotAbortRef.current = runController;

    setAutopilotRunning(true);
    setAnalyzeError(null);
    latestAnalyzeErrorRef.current = null;
    setAutopilotTransfer(null);

    if (checkpoint.youtubeUrl) {
      setYoutubeUrlInput(checkpoint.youtubeUrl);
    }

    const rankedClips = checkpoint.rankedClips as unknown as ClipCandidate[];
    setCandidates((prev) => (prev.length > 0 ? prev : rankedClips));

    const downloadedSourcesMap: Record<string, MediaSourceInfo> = {
      ...recordedSourcesByClipId,
      ...(checkpoint.downloadedSourcesByClipId || {}),
    };
    setRecordedSourcesByClipId((prev) => ({ ...prev, ...downloadedSourcesMap }));

    const { remainingClips, completedClips, totalClips } = computeRemainingAutopilotClips(
      rankedClips,
      downloadedSourcesMap
    );

    const autoLog = beginClientLog({
      source: 'client',
      stage: 'ادامه صف اتوپایلت',
      title: `ادامه صف اتوپایلت برای «${checkpoint.episodeTitle}»`,
      detail: `${completedClips.length} از ${totalClips} کلیپ قبلاً دریافت شده؛ ادامه برای ${remainingClips.length} کلیپ باقی‌مانده`,
      episodeId: checkpoint.episodeId,
    });

    try {
      let activeCheckpoint: AutopilotCheckpoint<MediaSourceInfo> = {
        ...checkpoint,
        downloadedSourcesByClipId: { ...downloadedSourcesMap },
        updatedAt: new Date().toISOString(),
      };

      const doneResumeItems: AutopilotQueueItem[] = [
        {
          id: 'phase-analyze',
          label: `${totalClips} لحظه وایرال بازیابی شد`,
          stage: 'مرحله ۱',
          status: 'done',
          progressPct: 100,
        },
        ...completedClips.map((c, idx) => ({
          id: `prev-dl-${c.id}`,
          label: `قبلاً دریافت شده: «${c.hookHeadline.slice(0, 26)}» (${idx + 1}/${totalClips})`,
          stage: 'مرحله ۲',
          status: 'done' as const,
          progressPct: 100,
        })),
      ];
      setAutopilotQueueItems(doneResumeItems);

      if (remainingClips.length > 0) {
        const resumeTermuxFile: TermuxStorageFile | null = checkpoint.termuxFile
          ? {
              name: checkpoint.termuxFile.name,
              path: checkpoint.termuxFile.path,
              sizeBytes: checkpoint.termuxFile.sizeBytes,
              sizeMb: checkpoint.termuxFile.sizeMb,
              mtime: checkpoint.termuxFile.mtime,
              folderLabel: checkpoint.termuxFile.folderLabel,
              isEpisode: checkpoint.termuxFile.isEpisode,
            }
          : selectedTermuxFile;
        if (resumeTermuxFile) {
          setSelectedTermuxFile(resumeTermuxFile);
        }
        setAutopilotStatus(
          resumeTermuxFile
            ? `ادامه برش از فایل ${resumeTermuxFile.name} در Termux: ${remainingClips.length} کلیپ باقی‌مانده از ${totalClips}...`
            : `ادامه صف Termux: دریافت ${remainingClips.length} کلیپ باقی‌مانده از ${totalClips}...`
        );
        const dlTasks = remainingClips.map((clip, i) => ({
          id: `dl-${clip.id}`,
          label: `«${clip.hookHeadline.slice(0, 30)}» (${completedClips.length + i + 1}/${totalClips})`,
          stage: resumeTermuxFile ? 'برش Termux' : 'دریافت Termux',
          clip,
        }));

        const dlResult = await runSequentialQueue(
          dlTasks,
          async (task, ctx) => {
            setAutopilotStatus(
              `ادامه دریافت ${task.label} از Termux (بدون تکرار کلیپ‌های قبلی)...`
            );
            const tmxSource = await handleFetchTermuxClip(task.clip, {
              suppressFallbackModal: true,
              signal: ctx.signal,
              termuxFile: resumeTermuxFile,
              onProgress: (snap) => {
                if (snap?.percent != null) {
                  ctx.updateProgress(
                    snap.phase === 'uploading'
                      ? Math.min(99, 70 + Math.round(snap.percent * 0.29))
                      : Math.round(snap.percent * 0.7),
                    snap.label
                  );
                } else if (snap) {
                  ctx.updateProgress(undefined, snap.label);
                }
              },
            });
            if (!tmxSource) {
              throw new Error(
                latestAnalyzeErrorRef.current || 'دریافت برش باقی‌مانده از Termux ناموفق بود.'
              );
            }
            downloadedSourcesMap[task.clip.id] = tmxSource;
            activeCheckpoint = {
              ...activeCheckpoint,
              downloadedSourcesByClipId: { ...downloadedSourcesMap },
              updatedAt: new Date().toISOString(),
            };
            saveAutopilotCheckpoint(activeCheckpoint);
            setAutopilotCheckpoint(activeCheckpoint);
            return { clip: task.clip, source: tmxSource };
          },
          {
            signal: runController.signal,
            retries: 1,
            retryDelayMs: 1200,
            backoffFactor: 1.8,
            timeoutMs: 150000,
            circuitBreakerThreshold: 2,
            smartRetryOnlyTransient: true,
            onItemSettled: ({ task, ok, error }) => {
              const prevFailed = new Set(activeCheckpoint.failedClipIds || []);
              const prevErrors = { ...(activeCheckpoint.lastErrorByClipId || {}) };
              if (ok) {
                prevFailed.delete(task.clip.id);
                delete prevErrors[task.clip.id];
              } else {
                prevFailed.add(task.clip.id);
                if (error) prevErrors[task.clip.id] = error;
              }
              activeCheckpoint = {
                ...activeCheckpoint,
                failedClipIds: Array.from(prevFailed),
                lastErrorByClipId: prevErrors,
                updatedAt: new Date().toISOString(),
              };
              saveAutopilotCheckpoint(activeCheckpoint);
              setAutopilotCheckpoint(activeCheckpoint);
            },
            onStateChange: (items) => {
              setAutopilotQueueItems([...doneResumeItems, ...items]);
            },
          }
        );

        if (dlResult.cancelled) {
          setAutopilotStatus('ادامه صف Termux توسط کاربر متوقف شد.');
          autoLog.warn('ادامه صف Termux متوقف شد.');
          return;
        }
      }

      const finalReadyClips: ClipCandidate[] = [];
      for (const clip of rankedClips) {
        const src = downloadedSourcesMap[clip.id];
        if (src) {
          finalReadyClips.push(rebaseCandidateToRecordedClip(clip, src.durationSec));
        }
      }

      if (finalReadyClips.length === 0) {
        throw new Error('هیچ کلیپ دریافت‌شده‌ای برای ادامه رندر آماده نیست.');
      }

      const primary = finalReadyClips[0];
      const workingSource = downloadedSourcesMap[primary.id];
      setMediaSource(workingSource);
      setActiveClipId(primary.id);

      await executeAutopilotStage3AndRender({
        workingSource,
        primary,
        workingClips: finalReadyClips,
        downloadedSourcesMap,
        rankedClipsCount: rankedClips.length,
        runController,
        autoLog,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setAutopilotStatus('ادامه صف اتوپایلت متوقف شد.');
        return;
      }
      const msg = err instanceof Error ? err.message : 'ادامه صف اتوپایلت با خطا مواجه شد.';
      setAnalyzeError(msg);
      setAutopilotStatus(`توقف با خطا: ${msg}`);
      autoLog.fail(msg);
    } finally {
      setAutopilotRunning(false);
      setAutopilotTransfer(null);
      if (autopilotAbortRef.current === runController) {
        autopilotAbortRef.current = null;
      }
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
        const result = await handleTestTermuxBridge();
        if (!result) {
          return 'تست اتصال پل Termux انجام نشد.';
        }
        return result.online
          ? `پل Termux آنلاین است (تاخیر ${result.healthCheck?.latencyMs ?? '?'}ms${result.healthCheck?.mode === 'local_direct' ? ' · اتصال مستقیم 127.0.0.1:8787' : ''}).`
          : `پل Termux در دسترس نیست: ${result.healthCheck?.error || 'تانل پاسخ نداد'}`;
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
    [
      clearStudioLogs,
      handleRunDiagnostics,
      handleTestTermuxBridge,
      handleUpdateBridgePreference,
      refreshBridgeStatus,
    ]
  );

  const chatContextSummary = useMemo(() => {
    const stepLabels: Record<StudioStep, string> = {
      hunt: 'شکار اپیزود و پخش ویدیو',
      edit: 'تدوین ۹:۱۶ و زیرنویس کینتیک',
      export: 'رندر MP4 و کاور ریلز',
      portfolio: 'پورتفولیو و آنالیتیکس ویو',
      logs: 'لاگ زنده و مانیتورینگ سیستم',
    };
    const recordedCount = Object.keys(recordedSourcesByClipId).length;
    const bridgeModeLabel = bridgeHealthCheck?.mode
      ? bridgeHealthCheck.mode === 'local_direct'
        ? 'اتصال مستقیم محلی گوشی (127.0.0.1:8787)'
        : bridgeHealthCheck.mode === 'browser_tunnel'
          ? 'تانل مستقیم مرورگر (Cloudflare)'
          : 'تانل سرور'
      : 'نامشخص';
    return [
      `مرحله فعلی کاربر: ${stepLabels[activeStep]}`,
      `لینک یوتیوب کادر ورودی: ${youtubeUrlInput.trim() || 'خالی'}`,
      selectedEpisode ? `اپیزود انتخابی: ${selectedEpisode.title}` : 'اپیزود لیست انتخاب نشده (لینک مستقیم یا بدون اپیزود)',
      `وضعیت پل Termux موبایل: ${mobileBridgeOnline ? 'آنلاین' : 'آفلاین'} | مسیر: ${bridgeModeLabel} | روش پیش‌فرض: ${mobileBridge.capturePreference}`,
      mediaSource
        ? `فایل ویدیویی فعال: ${mediaSource.originalName} (${Math.round(mediaSource.durationSec)} ثانیه) | نوع: ${mediaSource.isSample ? 'ویدیوی تست استودیو (Sample)' : 'فایل واقعی'}`
        : `فایل MP4 هنوز بارگذاری نشده است (تعداد برش‌های اختصاصی Termux/ضبط آماده: ${recordedCount})`,
      activeCandidate
        ? `کلیپ فعال: «${activeCandidate.hookHeadline}» (${activeCandidate.category}) | امتیاز ویو: ${activeCandidate.scores.viralPotential}`
        : 'کلیپ فعالی انتخاب نشده',
      `تعداد کل کلیپ‌های شکارشده: ${candidates.length} | خطاهای اخیر لاگ: ${errorLogCount}`,
    ].join('\n');
  }, [
    activeStep,
    youtubeUrlInput,
    selectedEpisode,
    mobileBridgeOnline,
    bridgeHealthCheck?.mode,
    mobileBridge.capturePreference,
    mediaSource,
    recordedSourcesByClipId,
    activeCandidate,
    candidates.length,
    errorLogCount,
  ]);

  const completedExportsList = useMemo(() => {
    const map = new Map<string, RenderJobResult>();
    for (const job of batchJobs) {
      if (job.status === 'done' && job.outputUrl) {
        map.set(job.jobId, job);
      }
    }
    if (renderJob && renderJob.status === 'done' && renderJob.outputUrl) {
      map.set(renderJob.jobId, renderJob);
    }
    return Array.from(map.values());
  }, [batchJobs, renderJob]);

  const batchDownloadZipUrl = useMemo(() => {
    const fileNames = completedExportsList
      .map((j) => j.outputUrl?.split('/').pop()?.split('?')[0] || '')
      .filter((n) => Boolean(n));
    if (fileNames.length === 0) return null;
    return `/api/exports/bundle?files=${encodeURIComponent(fileNames.join(','))}`;
  }, [completedExportsList]);

  const hasMediaReady = Boolean(
    (mediaSource && !mediaSource.isSample) || Object.keys(recordedSourcesByClipId).length > 0
  );
  const hasBrollActive = Boolean(
    activeCandidate?.visualCues?.some((c) => Boolean(c.mediaUrl))
  );

  const handleUpdateCandidateById = (clipId: string, patch: Partial<ClipCandidate>) => {
    setCandidates((prev) =>
      prev.map((c) => (c.id === clipId ? { ...c, ...patch } : c))
    );
  };

  return (
    <div className="min-h-screen bg-[#07090E] text-[#F1F5F9]">
      {/* Hidden shared file input available in both Zen and Advanced modes */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,.mp4,.mkv,.webm,.mov"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleUploadFile(f);
          e.target.value = '';
        }}
      />

      {uiMode === 'zen' ? (
        <ZenStudioView
          episodes={episodes}
          feedLoading={feedLoading}
          onRefreshFeed={() => {
            if (activeChannel && activeChannel.id !== 'soheileghtesadi-official') {
              setFeedLoading(true);
              void handleSyncChannel(activeChannel.id)
                .catch((err) => {
                  setFeedNotice(err instanceof Error ? err.message : 'همگام‌سازی انجام نشد.');
                })
                .finally(() => setFeedLoading(false));
            } else {
              void refreshFeed();
            }
          }}
          selectedEpisode={selectedEpisode}
          onSelectEpisode={handleSelectEpisode}
          activeChannel={activeChannel}
          onOpenChannelManager={() => setChannelManagerOpen(true)}
          tuning={tuning}
          onChangeTuning={handleChangeTuning}
          mediaSource={mediaSource}
          recordedSourcesByClipId={recordedSourcesByClipId}
          candidates={candidates}
          activeClipId={activeClipId}
          onSelectActiveClip={setActiveClipId}
          onUpdateCandidate={handleUpdateCandidateById}
          settings={settings}
          onChangeSettings={handleChangeSettings}
          subtitles={subtitles}
          onChangeSubtitles={setSubtitles}
          mobileBridgeOnline={mobileBridgeOnline}
          onOpenMobileCapture={() => {
            void refreshBridgeStatus();
            setMobileCaptureOpen(true);
          }}
          onTriggerUpload={() => fileInputRef.current?.click()}
          onGenerateSample={() => void handleGenerateSample()}
          onStartZenAutopilot={() => {
            void handleUnifiedZenAutopilot(selectedEpisode?.url);
          }}
          onSliceCandidatesNow={() => void handleSliceExistingCandidates()}
          onOpenLogs={() => {
            setActiveStep('logs');
            handleSetUiMode('advanced');
          }}
          errorLogCount={errorLogCount}
          transformShieldEnabled={Boolean(transformConfig.enabled)}
          portfolio={portfolio}
          onSyncYouTubeStats={async () => {
            const res = await handleSyncYouTubePortfolioStats();
            return {
              syncedCount: res.syncedCount,
              message:
                res.notice ||
                `${res.syncedCount.toLocaleString('fa-IR')} ویدیو از یوتیوب همگام‌سازی شد.`,
            };
          }}
          autoUploadPrivateToYouTube={autoUploadPrivateToYouTube}
          onToggleAutoUploadPrivateToYouTube={handleToggleAutoUploadPrivate}
          autoUploadStatusMsg={autoUploadStatusMsg}
          autopilotRunning={autopilotRunning}
          autopilotStatus={autopilotStatus}
          autopilotQueueItems={autopilotQueueItems}
          autopilotTransfer={autopilotTransfer}
          onCancelAutopilot={handleCancelAutopilot}
          analyzeError={analyzeError}
          analyzing={analyzing}
          batchJobs={batchJobs}
          renderJob={renderJob}
          batchSubmitting={batchSubmitting}
          onStartBatchRender={(ids) => void handleStartBatchRender(ids)}
          onUpdateJobPublish={handleUpdateJobPublish}
          onSwitchToAdvanced={() => handleSetUiMode('advanced')}
          autopilotCheckpoint={autopilotCheckpoint}
          onResumeAutopilot={() => void handleResumeAutopilot()}
          onTestTermuxBridge={() => void handleTestTermuxBridge()}
          testingTermux={testingTermux}
        />
      ) : (
        <>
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
            onSwitchToZenMode={() => handleSetUiMode('zen')}
            onOpenRevenueDrawer={() => setRevenueDrawerOpen(true)}
            errorLogCount={errorLogCount}
          />

      <UnifiedMobilePipelineBar
        activeStep={activeStep}
        onSelectStep={setActiveStep}
        hasCandidates={candidates.length > 0}
        hasMediaReady={hasMediaReady}
        hasBrollActive={hasBrollActive}
        completedExportsCount={completedExportsList.length}
        batchDownloadZipUrl={batchDownloadZipUrl}
        autopilotCheckpoint={autopilotCheckpoint}
        autopilotRunning={autopilotRunning}
        onResumeAutopilot={handleResumeAutopilot}
      />

      <main className="mx-auto max-w-[1440px] px-3 sm:px-6 py-4 sm:py-8 pb-24 md:pb-12">
        {activeStep === 'hunt' && (
          <StepHunt
            episodes={episodes}
            feedNotice={feedNotice}
            feedLoading={feedLoading}
            onRefreshFeed={() => {
              if (activeChannel && activeChannel.id !== 'soheileghtesadi-official') {
                setFeedLoading(true);
                void handleSyncChannel(activeChannel.id)
                  .catch((err) => {
                    setFeedNotice(err instanceof Error ? err.message : 'همگام‌سازی انجام نشد.');
                  })
                  .finally(() => setFeedLoading(false));
              } else {
                void refreshFeed();
              }
            }}
            selectedEpisode={selectedEpisode}
            onSelectEpisode={handleSelectEpisode}
            youtubeUrlInput={youtubeUrlInput}
            onChangeYoutubeUrl={handleChangeYoutubeUrl}
            mediaSource={mediaSource}
            uploadProgress={uploadProgress}
            liveProgress={liveProgress}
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
            onRunAutopilot={(mode) => requestAutopilotLaunch(mode)}
            autopilotRunning={autopilotRunning}
            autopilotStatus={autopilotStatus}
            autopilotQueueItems={autopilotQueueItems}
            autopilotTransfer={autopilotTransfer}
            onCancelAutopilot={handleCancelAutopilot}
            onDismissAutopilotQueue={() => {
              setAutopilotQueueItems([]);
              setAutopilotStatus(null);
              setAutopilotTransfer(null);
            }}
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
            autopilotCheckpoint={autopilotCheckpoint}
            onResumeAutopilot={handleResumeAutopilot}
            onDiscardAutopilotCheckpoint={handleDiscardAutopilotCheckpoint}
            selectedTermuxFile={selectedTermuxFile}
            termuxFiles={termuxFiles}
            termuxFilesLoading={termuxFilesLoading}
            termuxFilesError={termuxFilesError}
            onRefreshTermuxFiles={(manual) => refreshTermuxFiles(manual)}
            termuxDownloadJob={termuxDownloadJob}
            onStartTermuxDownload={startTermuxEpisodeDownload}
            onClearTermuxDownloadJob={() => setTermuxDownloadJob(null)}
            onSelectTermuxFile={(file) => {
              void handleSelectTermuxFile(file);
            }}
            onRunTermuxAutopilot={(file) => {
              void handleRunTermuxAutopilot(file);
            }}
            onLightHuntYoutube={(url) => {
              void handleLightHuntYoutube(url);
            }}
            onSaveShortToPhone={(cand, idx) => {
              void handleSaveShortToPhone(cand, idx);
            }}
            savingClipId={savingClipId}
            savedShortNotice={savedShortNotice}
            uploadedShorts={uploadedShorts}
            batchShortsRunning={batchShortsRunning}
            onBatchUploadShorts={(files) => {
              void handleBatchUploadShorts(files);
            }}
            onToggleUploadedShort={handleToggleUploadedShort}
            onRemoveUploadedShort={handleRemoveUploadedShort}
            onRunBatchUploadedShortsAutopilot={() => {
              void handleRunBatchUploadedShortsAutopilot();
            }}
            onOpenMobileCapture={() => setMobileCaptureOpen(true)}
            savedChannels={savedChannels}
            activeChannel={activeChannel}
            onSelectChannel={handleSelectChannel}
            onOpenChannelManager={() => setChannelManagerOpen(true)}
            onOpenRevenueDrawer={() => setRevenueDrawerOpen(true)}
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
            onAutoKeywordBroll={handleAutoKeywordBroll}
            autoBrollLoading={autoBrollLoading}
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
            autoUploadPrivateToYouTube={autoUploadPrivateToYouTube}
            onToggleAutoUploadPrivateToYouTube={handleToggleAutoUploadPrivate}
            autoUploadStatusMsg={autoUploadStatusMsg}
            onUploadJobPrivate={uploadRenderedJobPrivately}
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
            termuxPairingCode={mobileBridge.pairingCode}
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
        </>
      )}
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
      <RevenuePitchDrawer
        open={revenueDrawerOpen}
        onClose={() => setRevenueDrawerOpen(false)}
        defaultClientName={activeChannel?.title || ''}
        defaultChannelUrl={activeChannel?.url || ''}
        defaultSampleTitle={activeCandidate?.hookHeadline || selectedEpisode?.title || ''}
        savedChannels={savedChannels}
      />
      <ChannelManagerModal
        open={channelManagerOpen}
        onClose={() => setChannelManagerOpen(false)}
        savedChannels={savedChannels}
        activeChannelId={activeChannel?.id || null}
        onSelectChannel={handleSelectChannel}
        onAddChannelOrVideo={handleAddChannelOrVideo}
        onSyncChannel={handleSyncChannel}
        onDeleteChannel={handleDeleteChannel}
      />
      <AutopilotTransformModal
        open={Boolean(pendingAutopilotLaunch)}
        title={pendingAutopilotLaunch?.title || ''}
        config={transformConfig}
        defaultSourceLabel={activeChannel?.handle || ''}
        clipCount={autopilotClipCount}
        onChangeClipCount={setAutopilotClipCount}
        onChangeConfig={setTransformConfig}
        onCancel={() => setPendingAutopilotLaunch(null)}
        onConfirm={handleConfirmAutopilotTransform}
      />
    </div>
  );
};

export default App;
