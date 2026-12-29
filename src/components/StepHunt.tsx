import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Film,
  Flame,
  FolderCheck,
  HardDrive,
  Link2,
  ListVideo,
  MonitorPlay,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Terminal,
  Tv,
  UploadCloud,
  Users,
  Video,
  X,
  Zap,
} from 'lucide-react';
import type {
  TermuxStorageFile,
} from '../utils/termuxBridge';
import {
  LOCAL_TERMUX_BRIDGE_URL,
  fetchTermuxFilesDirect,
  probeTermuxWithAutoFallback,
  triggerTermuxDownloadDirect,
} from '../utils/termuxBridge';
import type {
  ClipCandidate,
  ClippedHistoryRecord,
  EpisodeSummary,
  LiveOperationProgress,
  MediaSourceInfo,
  MobileBridgeConfig,
  PromptTuningConfig,
  SavedChannel,
  TermuxDownloadProgress,
  UploadedShortItem,
} from '../shared/types';
import {
  AGENT_ROSTER,
  SHARED_CONSENSUS_SKILLS,
  clampClipRange,
  detectDuplicateWindow,
  extractClientYouTubeId,
  formatTimecode,
  sortCandidatesSmart,
} from '../utils/clipMath';
import { shouldReuseMediaSourceForYoutube } from '../utils/diagnostics';
import { TUNING_PRESETS, clampSensitivity } from '../utils/thumbnailTuning';
import heroBackdropImg from '../assets/images/studio_hero_backdrop_1797389138810.jpg';
import { AutopilotProgressCard } from './AutopilotProgressCard';
import type {
  AutopilotCheckpoint,
  AutopilotQueueItem,
  DownloadProgressSnapshot,
} from '../utils/autopilotQueue';

interface StepHuntProps {
  episodes: EpisodeSummary[];
  feedNotice: string;
  feedLoading: boolean;
  onRefreshFeed: () => void;
  selectedEpisode: EpisodeSummary | null;
  onSelectEpisode: (ep: EpisodeSummary) => void;
  youtubeUrlInput: string;
  onChangeYoutubeUrl: (url: string) => void;
  mediaSource: MediaSourceInfo | null;
  uploadProgress: string | null;
  liveProgress?: LiveOperationProgress | null;
  onUploadFile: (file: File) => void;
  onGenerateSample: () => void;
  analyzing: boolean;
  analyzeError: string | null;
  onAnalyzeMoments: (mode: 'youtube' | 'local') => void;
  candidates: ClipCandidate[];
  clippedHistory: ClippedHistoryRecord[];
  onUpdateCandidateRange: (clipId: string, startSec: number, endSec: number) => void;
  onToggleClipStatus: (candidate: ClipCandidate) => void;
  onOpenInEditor: (candidate: ClipCandidate) => void;
  onOpenRecorder?: (candidate: ClipCandidate) => void;
  onOpenQueueRecorder?: (queue: ClipCandidate[]) => void;
  onImportVideoUrl?: (url: string) => void;
  importingUrl?: boolean;
  tuning: PromptTuningConfig;
  onChangeTuning: (patch: Partial<PromptTuningConfig>) => void;
  onResetTuning: () => void;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onRunAutopilot?: (mode: 'youtube' | 'local') => void;
  autopilotRunning?: boolean;
  autopilotStatus?: string | null;
  autopilotQueueItems?: AutopilotQueueItem[];
  autopilotTransfer?: DownloadProgressSnapshot | null;
  onCancelAutopilot?: () => void;
  onDismissAutopilotQueue?: () => void;
  mobileBridge?: MobileBridgeConfig;
  mobileBridgeOnline?: boolean;
  onTriggerYtdlnis?: (candidate: ClipCandidate) => void;
  onFetchTermuxClip?: (candidate: ClipCandidate) => void;
  fetchingTermuxClipId?: string | null;
  autopilotChoicePrompt?: { candidateCount: number; termuxOnline: boolean } | null;
  onResolveAutopilotChoice?: (choice: 'termux' | 'ytdlnis' | 'screen_rec' | 'cancel') => void;
  termuxFallbackPrompt?: { candidate: ClipCandidate; errorMsg: string } | null;
  onDismissTermuxFallback?: () => void;
  onInspectErrorWithAi?: () => void;
  onOpenLiveLogs?: () => void;
  autopilotCheckpoint?: AutopilotCheckpoint | null;
  onResumeAutopilot?: () => void;
  onDiscardAutopilotCheckpoint?: () => void;
  onSelectTermuxFile?: (file: TermuxStorageFile) => void;
  selectedTermuxFile?: TermuxStorageFile | null;
  termuxFiles?: TermuxStorageFile[];
  termuxFilesLoading?: boolean;
  termuxFilesError?: string | null;
  onRefreshTermuxFiles?: (manual?: boolean) => Promise<TermuxStorageFile[]>;
  termuxDownloadJob?: TermuxDownloadProgress | null;
  onStartTermuxDownload?: (youtubeUrl: string) => Promise<TermuxStorageFile | null>;
  onClearTermuxDownloadJob?: () => void;
  onRunTermuxAutopilot?: (file: TermuxStorageFile) => void;
  onLightHuntYoutube?: (youtubeUrl?: string) => void;
  onSaveShortToPhone?: (candidate: ClipCandidate, index: number) => void;
  savingClipId?: string | null;
  savedShortNotice?: Record<string, string>;
  uploadedShorts?: UploadedShortItem[];
  batchShortsRunning?: boolean;
  onBatchUploadShorts?: (files: File[]) => void;
  onToggleUploadedShort?: (id: string) => void;
  onRemoveUploadedShort?: (id: string) => void;
  onRunBatchUploadedShortsAutopilot?: () => void;
  onOpenMobileCapture?: () => void;
  savedChannels?: SavedChannel[];
  activeChannel?: SavedChannel | null;
  onSelectChannel?: (channel: SavedChannel) => void;
  onOpenChannelManager?: () => void;
  onOpenRevenueDrawer?: () => void;
}

export type IngestTab = 'termux' | 'shorts' | 'youtube' | 'upload' | 'demo';

export const StepHunt: React.FC<StepHuntProps> = ({
  episodes,
  feedNotice,
  feedLoading,
  onRefreshFeed,
  selectedEpisode,
  onSelectEpisode,
  youtubeUrlInput,
  onChangeYoutubeUrl,
  mediaSource,
  uploadProgress,
  liveProgress = null,
  onUploadFile,
  onGenerateSample,
  analyzing,
  analyzeError,
  onAnalyzeMoments,
  candidates,
  clippedHistory,
  onUpdateCandidateRange,
  onToggleClipStatus,
  onOpenInEditor,
  onOpenRecorder,
  onOpenQueueRecorder,
  onImportVideoUrl,
  importingUrl = false,
  tuning,
  onChangeTuning,
  onResetTuning,
  fileInputRef,
  onRunAutopilot,
  autopilotRunning = false,
  autopilotStatus = null,
  autopilotQueueItems = [],
  autopilotTransfer = null,
  onCancelAutopilot,
  onDismissAutopilotQueue,
  mobileBridge,
  mobileBridgeOnline = false,
  onTriggerYtdlnis,
  onFetchTermuxClip,
  fetchingTermuxClipId = null,
  autopilotChoicePrompt = null,
  onResolveAutopilotChoice,
  termuxFallbackPrompt = null,
  onDismissTermuxFallback,
  onInspectErrorWithAi,
  onOpenLiveLogs,
  autopilotCheckpoint = null,
  onResumeAutopilot,
  onDiscardAutopilotCheckpoint,
  onSelectTermuxFile,
  selectedTermuxFile = null,
  termuxFiles: propTermuxFiles,
  termuxFilesLoading: propTermuxFilesLoading,
  termuxFilesError: propTermuxFilesError,
  onRefreshTermuxFiles,
  termuxDownloadJob = null,
  onStartTermuxDownload,
  onClearTermuxDownloadJob,
  onRunTermuxAutopilot,
  onLightHuntYoutube,
  onSaveShortToPhone,
  savingClipId = null,
  savedShortNotice = {},
  uploadedShorts = [],
  batchShortsRunning = false,
  onBatchUploadShorts,
  onToggleUploadedShort,
  onRemoveUploadedShort,
  onRunBatchUploadedShortsAutopilot,
  onOpenMobileCapture,
  savedChannels = [],
  activeChannel = null,
  onSelectChannel,
  onOpenChannelManager,
  onOpenRevenueDrawer,
}) => {
  const [ingestTab, setIngestTab] = useState<IngestTab>(
    selectedTermuxFile
      ? 'termux'
      : mediaSource && !mediaSource.isSample && !mediaSource.isTermuxRemote && !youtubeUrlInput.trim()
        ? 'upload'
        : 'termux'
  );
  const [localTermuxFiles, setLocalTermuxFiles] = useState<TermuxStorageFile[]>([]);
  const [localTermuxFilesLoading, setLocalTermuxFilesLoading] = useState(false);
  const [localTermuxFilesError, setLocalTermuxFilesError] = useState<string | null>(null);
  const [termuxDownloadUrl, setTermuxDownloadUrl] = useState('');
  const [termuxDownloadStatus, setTermuxDownloadStatus] = useState<string | null>(null);
  const [copiedManualCmd, setCopiedManualCmd] = useState(false);
  const [showTuning, setShowTuning] = useState(false);
  const [showAgentRoom, setShowAgentRoom] = useState(false);
  const [expandedConsensusId, setExpandedConsensusId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isShortsDragging, setIsShortsDragging] = useState(false);
  const shortsFileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [directUrlInput, setDirectUrlInput] = useState('');

  const termuxFiles = propTermuxFiles ?? localTermuxFiles;
  const termuxFilesLoading = propTermuxFilesLoading ?? localTermuxFilesLoading;
  const termuxFilesError = propTermuxFilesError ?? localTermuxFilesError;

  const targetDownloadUrl = (termuxDownloadUrl || youtubeUrlInput || selectedEpisode?.url || 'https://www.youtube.com/watch?v=...').trim();
  const manualDownloadCmd = `yt-dlp --cookies /sdcard/Download/cookies.txt -f "bv*[height<=720][filesize<1500M][ext=mp4]+ba[ext=m4a]/bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/best[height<=720]" --merge-output-format mp4 -P "$HOME/storage/shared/Download/SoheilShorts" -o "%(title).90B [%(id)s].%(ext)s" "${targetDownloadUrl}"`;

  const copyManualDownloadCmd = async () => {
    try {
      await navigator.clipboard.writeText(manualDownloadCmd);
      setCopiedManualCmd(true);
      setTimeout(() => setCopiedManualCmd(false), 2000);
    } catch {
      setTermuxDownloadStatus('کپی خودکار انجام نشد — دستور را به‌صورت دستی کپی کنید.');
    }
  };

  const loadTermuxFiles = async (manual = false) => {
    if (onRefreshTermuxFiles) {
      await onRefreshTermuxFiles(manual);
      return;
    }
    setLocalTermuxFilesLoading(true);
    setLocalTermuxFilesError(null);
    try {
      let bridgeBase: string | null = null;
      if (manual || mobileBridgeOnline || mobileBridge?.tunnelUrl) {
        const probe = await probeTermuxWithAutoFallback({
          tunnelUrl: mobileBridge?.tunnelUrl,
          localTimeoutMs: 1200,
          tunnelTimeoutMs: 2500,
        });
        bridgeBase =
          probe.preferredMode === 'local_direct'
            ? LOCAL_TERMUX_BRIDGE_URL
            : probe.preferredMode === 'browser_tunnel' && probe.browserTunnel?.reachable
              ? probe.browserTunnel.baseUrl
              : null;
      }
      if (bridgeBase && mobileBridge?.pairingCode) {
        const files = await fetchTermuxFilesDirect({
          baseUrl: bridgeBase,
          pairingCode: mobileBridge.pairingCode,
        });
        setLocalTermuxFiles(files);
        return;
      }
      if (!mobileBridge?.tunnelUrl) {
        setLocalTermuxFiles([]);
        setLocalTermuxFilesError(
          'پل Termux متصل نیست (ابتدا در Termux گوشی دستور bash ~/soheil.sh را اجرا کنید).'
        );
        return;
      }
      const res = await fetch('/api/bridge/termux-files');
      const data = await res.json();
      if (res.ok && data.offline !== true && Array.isArray(data.files)) {
        setLocalTermuxFiles(data.files);
      } else {
        setLocalTermuxFiles([]);
        setLocalTermuxFilesError(data.error || 'پل Termux متصل نیست یا فایلی در پوشه outputs یافت نشد.');
      }
    } catch (err: unknown) {
      setLocalTermuxFilesError(err instanceof Error ? err.message : 'خطا در ارتباط با پل Termux');
    } finally {
      setLocalTermuxFilesLoading(false);
    }
  };

  useEffect(() => {
    if (ingestTab === 'termux' && (mobileBridgeOnline || Boolean(mobileBridge?.tunnelUrl))) {
      void loadTermuxFiles(false);
    }
  }, [ingestTab, mobileBridgeOnline, mobileBridge?.tunnelUrl]);

  const activeYoutubeId =
    extractClientYouTubeId(youtubeUrlInput) ||
    (selectedEpisode ? extractClientYouTubeId(selectedEpisode.url) : null);
  const youtubeSourceReady = shouldReuseMediaSourceForYoutube(activeYoutubeId, mediaSource);

  const sortedCandidates = sortCandidatesSmart(candidates);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onUploadFile(file);
  };

  return (
    <div className="space-y-4 sm:space-y-5 studio-enter">
      {/* Compact 3D Broadcast Hero */}
      <section className="studio-hero-3d relative overflow-hidden p-4 sm:p-6">
        <img
          src={heroBackdropImg}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover opacity-28 scale-105"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-l from-[#070A12]/96 via-[#080C15]/84 to-[#080C15]/58"
        />
        <div className="relative z-10 flex flex-col gap-3.5 md:flex-row md:items-center md:justify-between">
          <div className="space-y-1.5 max-w-xl">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-slate-400">
              <span className="text-amber-300 font-semibold">استودیو شورتس ۹:۱۶</span>
              <span aria-hidden="true">·</span>
              <span dir="ltr" className="font-mono-num text-slate-300 truncate max-w-[190px]">
                {activeChannel?.handle || '@SoheilEghtesadi-Official'}
              </span>
              {savedChannels.length > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    <span className="font-mono-num">{savedChannels.length}</span> کانال ذخیره‌شده
                  </span>
                </>
              )}
            </div>
            <h1 className="text-lg sm:text-2xl font-black tracking-tight text-slate-50 leading-snug text-balance">
              شکار و تدوین حرفه‌ای شورتس از هر کانال یوتیوب
            </h1>
            <p className="text-xs text-slate-300/90 leading-relaxed line-clamp-2 sm:line-clamp-none">
              کانال مشتری را ثبت کن، بهترین لحظه را از فایل Termux جدا کن و با ۵ ایجنت تحول‌آفرین خروجی ۹:۱۶ بگیر.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (ingestTab === 'termux') {
                  if (selectedTermuxFile && onSelectTermuxFile) {
                    onSelectTermuxFile(selectedTermuxFile);
                  } else {
                    void loadTermuxFiles(true);
                  }
                  return;
                }
                if (ingestTab === 'upload' && mediaSource) {
                  onAnalyzeMoments('local');
                  return;
                }
                if (selectedTermuxFile && onSelectTermuxFile) {
                  setIngestTab('termux');
                  onSelectTermuxFile(selectedTermuxFile);
                  return;
                }
                onAnalyzeMoments(mediaSource ? 'local' : 'youtube');
              }}
              disabled={
                analyzing ||
                autopilotRunning ||
                (ingestTab !== 'termux' && !youtubeUrlInput.trim() && !mediaSource && !selectedTermuxFile)
              }
              className="studio-btn-3d inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#F5A623] px-4 py-2 text-xs sm:text-sm font-black text-slate-950 hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap"
            >
              <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {analyzing
                  ? 'در حال شکار...'
                  : ingestTab === 'termux' && !selectedTermuxFile
                    ? 'اسکن فایل‌های Termux'
                    : 'شکار هوشمند'}
              </span>
            </button>

            {onOpenChannelManager && (
              <button
                type="button"
                data-testid="hero-manage-channels-btn"
                onClick={onOpenChannelManager}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.12] bg-slate-900/75 px-3.5 text-xs font-bold text-slate-100 hover:border-amber-400/55 hover:text-amber-300 transition-colors whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                <span>افزودن کانال</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Main Clean 2-Column Workspace: Multi-Channel Videos + 3D Video Stage */}
      <section className="grid grid-cols-1 gap-4 lg:gap-5 lg:grid-cols-12 items-start">
        {/* Saved Channels & Episodes List */}
        <div className="lg:col-span-5 studio-card p-3.5 sm:p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Radio className="h-4 w-4 text-amber-400 shrink-0" aria-hidden="true" />
              <h2 className="text-xs sm:text-sm font-bold text-slate-100 truncate">
                {activeChannel ? activeChannel.title : 'اپیزودهای کانال'}
              </h2>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {onOpenChannelManager && (
                <button
                  type="button"
                  data-testid="open-channel-manager-btn"
                  onClick={onOpenChannelManager}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/10 px-2.5 text-[11px] font-bold text-amber-300 hover:bg-amber-500/20 transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>کانال</span>
                </button>
              )}
              <button
                type="button"
                onClick={onRefreshFeed}
                disabled={feedLoading}
                aria-label="به‌روزرسانی فید"
                className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-white/[0.1] bg-slate-900/70 text-slate-200 hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${feedLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>

          {/* Saved Channels Horizontal Switcher */}
          {savedChannels.length > 0 && onSelectChannel && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
              {savedChannels.map((ch) => {
                const isActive = activeChannel?.id === ch.id;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => onSelectChannel(ch)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/50'
                        : 'bg-white/[0.04] text-slate-400 hover:bg-white/[0.08] hover:text-slate-200'
                    }`}
                  >
                    <Tv className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span className="max-w-[120px] truncate">{ch.title}</span>
                  </button>
                );
              })}
            </div>
          )}

          {feedNotice && (
            <p className="text-[11px] leading-relaxed text-slate-400 border-b border-white/[0.06] pb-2">
              {feedNotice}
            </p>
          )}

          <div className="max-h-[420px] space-y-2.5 overflow-y-auto pl-1">
            {episodes.length === 0 && !feedLoading && (
              <div className="py-8 text-center text-xs text-slate-400">
                اپیزودی در فید یافت نشد. دکمه به‌روزرسانی را بزنید یا لینک یوتیوب را وارد کنید.
              </div>
            )}

            {episodes.map((ep) => {
              const isSelected = selectedEpisode?.videoId === ep.videoId;
              const clippedCount = clippedHistory.filter(
                (h) => h.episodeId === ep.videoId
              ).length;

              return (
                <button
                  key={ep.videoId}
                  type="button"
                  onClick={() => {
                    onSelectEpisode(ep);
                    setTermuxDownloadUrl(ep.url);
                    setIngestTab('termux');
                  }}
                  className={`w-full text-right rounded-lg border p-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    isSelected
                      ? 'border-amber-500/80 bg-amber-500/10'
                      : 'border-slate-800/80 bg-[#0F131A] hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    {ep.thumbnailUrl ? (
                      <img
                        src={ep.thumbnailUrl}
                        alt={ep.title}
                        referrerPolicy="no-referrer"
                        className="h-14 w-24 shrink-0 rounded-md object-cover bg-slate-900 border border-slate-800"
                      />
                    ) : (
                      <div className="h-14 w-24 shrink-0 rounded-md bg-slate-900 border border-slate-800 flex items-center justify-center">
                        <Video className="h-5 w-5 text-slate-500" aria-hidden="true" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-xs sm:text-sm font-bold text-slate-100 line-clamp-2 leading-snug">
                        {ep.title}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 tabular-nums">
                        <span>{new Date(ep.publishedAt).toLocaleDateString('fa-IR')}</span>
                        <span aria-hidden="true">·</span>
                        <span>{ep.isLiveFetched ? 'فید زنده' : 'آرشیو کانال'}</span>
                        {clippedCount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-emerald-400 font-semibold">
                              {clippedCount} کلیپ
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Real Video Player + Clean Tabbed Input + Collapsible Tuning Drawer */}
        <div className="lg:col-span-7 studio-card p-4 sm:p-5 space-y-4">
          {/* Real Video Stage */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                <Video className="h-4 w-4 text-amber-400" aria-hidden="true" />
                <span>
                  {mediaSource && ingestTab !== 'youtube'
                    ? `پخش فایل واقعی: ${mediaSource.originalName}`
                    : selectedEpisode?.title || 'پیش‌نمایش زنده اپیزود یوتیوب'}
                </span>
              </span>
              {mediaSource && (
                <span className="text-[11px] font-mono-num text-emerald-400">
                  {mediaSource.width}×{mediaSource.height} · {formatTimecode(mediaSource.durationSec)}
                </span>
              )}
            </div>

            <div className="studio-stage-3d aspect-video w-full overflow-hidden bg-black">
              {ingestTab === 'termux' && selectedTermuxFile ? (
                <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center space-y-2 bg-gradient-to-b from-slate-900 via-[#0B0F17] to-black">
                  <HardDrive className="h-10 w-10 text-amber-400 animate-pulse" aria-hidden="true" />
                  <div className="text-sm font-bold text-slate-100" dir="ltr">{selectedTermuxFile.name}</div>
                  <div className="text-xs text-amber-300 font-mono-num">
                    حجم: {selectedTermuxFile.sizeMb} MB
                    {selectedTermuxFile.folderLabel ? ` · ${selectedTermuxFile.folderLabel}` : ' · حافظه Termux گوشی'}
                  </div>
                  <p className="text-[11px] text-slate-400 max-w-sm">
                    آماده شکار هوشمند لحظات و برش مستقیم آفلاین بدون دانلود مجدد و بدون کپچای یوتیوب
                  </p>
                </div>
              ) : ingestTab !== 'youtube' && mediaSource ? (
                <video
                  data-testid="real-local-player"
                  src={mediaSource.streamUrl}
                  controls
                  playsInline
                  className="h-full w-full object-contain"
                />
              ) : activeYoutubeId ? (
                <iframe
                  data-testid="real-youtube-player"
                  title={selectedEpisode?.title || 'پخش ویدیوی یوتیوب سهیل اقتصادی'}
                  src={`https://www.youtube.com/embed/${activeYoutubeId}?rel=0`}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                  className="h-full w-full border-0"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center space-y-2">
                  <Video className="h-8 w-8 text-slate-600" aria-hidden="true" />
                  <p className="text-xs text-slate-400">
                    از تب‌های پایین، فایل دانلودی Termux یا اپیزود یوتیوب را انتخاب کنید تا پخش و تحلیل آغاز شود.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Compact 5-Tab Source Switcher */}
          <div
            role="tablist"
            aria-label="روش ورودی ویدیو"
            className="studio-inset grid grid-cols-5 gap-1 p-1"
          >
            {[
              { id: 'termux', short: 'Termux', full: 'Termux' },
              { id: 'shorts', short: 'شورتس', full: 'شورتس آماده' },
              { id: 'upload', short: 'MP4', full: 'آپلود MP4' },
              { id: 'demo', short: 'نمونه', full: 'نمونه تست' },
              { id: 'youtube', short: 'لینک', full: 'لینک' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                data-testid={`ingest-tab-${tab.id}`}
                aria-selected={ingestTab === tab.id}
                onClick={() => {
                  setIngestTab(tab.id as IngestTab);
                  if (tab.id === 'termux') void loadTermuxFiles(true);
                }}
                className={`min-h-[38px] rounded-lg px-1 py-1 text-[11px] font-bold transition-colors whitespace-nowrap ${
                  ingestTab === tab.id
                    ? 'bg-slate-800 text-amber-300 ring-1 ring-amber-400/45 shadow-inner'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <span className="sm:hidden">{tab.short}</span>
                <span className="hidden sm:inline">{tab.full}</span>
              </button>
            ))}
          </div>

          {/* Tab Panel Content: Only 1 clean panel visible at a time */}
          {ingestTab === 'termux' && (
            <div className="space-y-4">
              {/* Bridge connection banner */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-[#0B0D12] p-3">
                <div className="flex items-center gap-2">
                  <div className={`h-2.5 w-2.5 rounded-full ${mobileBridgeOnline ? 'bg-emerald-400 animate-pulse' : 'bg-rose-500'}`} />
                  <span className="text-xs font-bold text-slate-200">
                    {mobileBridgeOnline
                      ? 'پل Termux متصل است — آماده دسترسی به حافظه گوشی (Download/SoheilShorts)'
                      : 'پل Termux متصل نیست (دستور bash ~/soheil.sh را در ترموکس اجرا کنید)'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!mobileBridgeOnline && onOpenMobileCapture && (
                    <button
                      type="button"
                      onClick={onOpenMobileCapture}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-300 hover:bg-amber-500/25 transition-colors"
                    >
                      <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>اتصال پل Termux</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void loadTermuxFiles(true)}
                    disabled={termuxFilesLoading}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50 transition-colors"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${termuxFilesLoading ? 'animate-spin' : ''}`} />
                    <span>اسکن فایل‌های گوشی</span>
                  </button>
                </div>
              </div>

              {termuxFilesError && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
                  <div className="space-y-1">
                    <div>{termuxFilesError}</div>
                    <div className="text-[11px] text-slate-400">
                      برای فعال‌سازی، در Termux دستور <code className="text-amber-300 font-mono">bash ~/soheil.sh</code> را بزنید.
                    </div>
                  </div>
                </div>
              )}

              {/* Detected files list */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs font-bold text-slate-300 px-1">
                  <span>فایل‌های ویدیویی گوشی (<code dir="ltr" className="text-sky-300 font-mono text-[11px]">Download/SoheilShorts</code>):</span>
                  <span className="text-amber-400 font-mono-num whitespace-nowrap shrink-0">{termuxFiles.length} فایل</span>
                </div>

                {termuxFilesLoading ? (
                  <div className="py-8 text-center text-xs text-slate-400 flex flex-col items-center justify-center gap-2">
                    <RefreshCw className="h-6 w-6 animate-spin text-amber-400" />
                    <span>در حال خواندن فایل‌های حافظه گوشی از Termux...</span>
                  </div>
                ) : termuxFiles.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-700 bg-[#0B0D12] p-6 text-center space-y-2">
                    <FolderCheck className="h-8 w-8 text-slate-500 mx-auto" />
                    <p className="text-xs font-semibold text-slate-300">
                      هنوز فایلی در پوشه Download/SoheilShorts گوشی پیدا نشد یا تانل در دسترس نیست.
                    </p>
                    <p className="text-[11px] text-slate-400 max-w-md mx-auto leading-relaxed">
                      فایل‌های دانلودی در <code className="text-amber-300 font-mono" dir="ltr">Download/SoheilShorts/</code> و شورتس‌های برش‌خورده در <code className="text-amber-300 font-mono" dir="ltr">Download/SoheilShorts/Clips/</code> ذخیره می‌شوند (مسیر قدیمی <code className="text-slate-300 font-mono" dir="ltr">~/outputs/</code> هم اسکن می‌شود).
                    </p>
                  </div>
                ) : (
                  <div className="max-h-[300px] overflow-y-auto space-y-2 pr-1">
                    {termuxFiles.map((file) => {
                      const isSelected = selectedTermuxFile?.path === file.path;
                      const isEpisode = file.isEpisode || file.name.toLowerCase().includes('ep');
                      return (
                        <div
                          key={file.path}
                          className={`rounded-xl border p-3 transition-colors ${
                            isSelected
                              ? 'border-amber-400/80 bg-amber-500/15 ring-1 ring-amber-400/50'
                              : 'border-slate-800 bg-[#0E121A] hover:border-slate-700'
                          }`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="space-y-1 min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <Film className="h-4 w-4 text-amber-400 shrink-0" />
                                <span className="text-xs sm:text-sm font-bold text-slate-100 truncate" dir="ltr">
                                  {file.name}
                                </span>
                                {isEpisode && (
                                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 border border-amber-500/30">
                                    اپیزود کامل
                                  </span>
                                )}
                                {file.folderLabel && (
                                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300 border border-slate-700" dir="ltr">
                                    {file.folderLabel}
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 font-mono-num">
                                <span className="text-emerald-400 font-semibold">{file.sizeMb} MB</span>
                                <span>·</span>
                                <span className="truncate max-w-[240px] text-slate-500" dir="ltr">{file.path}</span>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              {onRunTermuxAutopilot && (
                                <button
                                  type="button"
                                  data-testid="termux-express-autopilot-btn"
                                  disabled={analyzing || autopilotRunning}
                                  onClick={() => onRunTermuxAutopilot(file)}
                                  className="studio-btn-3d inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#F5A623] px-3.5 py-2 text-xs font-black text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors"
                                  title="تبدیل اکسپرس فایل گوشی به چند شورتس ۹:۱۶ با ۱ کلیک"
                                >
                                  <Zap className="h-4 w-4" aria-hidden="true" />
                                  <span>ساخت اکسپرس شورتس (۱-کلیک)</span>
                                </button>
                              )}

                              <button
                                type="button"
                                disabled={analyzing || autopilotRunning}
                                onClick={() => onSelectTermuxFile?.(file)}
                                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-500/12 px-3 py-2 text-xs font-bold text-amber-200 hover:bg-amber-500/22 disabled:opacity-50 transition-colors"
                              >
                                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>{analyzing && isSelected ? 'در حال شکار...' : 'شکار لحظات'}</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Standalone Download Helper inside Termux */}
              <div className="rounded-xl border border-slate-800 bg-[#0B0D12] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-200">
                  <div className="flex items-center gap-2">
                    <Download className="h-4 w-4 text-amber-400" aria-hidden="true" />
                    <span>دانلود ۷۲۰p اپیزود مستقیم داخل Termux (حداکثر تا ۱.۵ گیگابایت):</span>
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="url"
                    dir="ltr"
                    value={termuxDownloadUrl || youtubeUrlInput}
                    onChange={(e) => {
                      setTermuxDownloadUrl(e.target.value);
                      onChangeYoutubeUrl(e.target.value);
                    }}
                    placeholder="https://www.youtube.com/watch?v=..."
                    aria-label="لینک یوتیوب برای دانلود در Termux"
                    className="min-h-[40px] flex-1 rounded-lg border border-slate-700 bg-[#121620] px-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none font-mono-num"
                  />
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {onLightHuntYoutube && (
                      <button
                        type="button"
                        data-testid="termux-light-hunt-btn"
                        disabled={
                          analyzing ||
                          autopilotRunning ||
                          !(termuxDownloadUrl.trim() || youtubeUrlInput.trim() || selectedEpisode?.url)
                        }
                        onClick={() => {
                          const u = (termuxDownloadUrl || youtubeUrlInput || selectedEpisode?.url || '').trim();
                          if (u) onLightHuntYoutube(u);
                        }}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-3 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-45 whitespace-nowrap"
                        title="فقط صوت کم‌حجم را دریافت می‌کند و تایم‌کد شورتس‌ها را بدون دانلود کل ویدیو پیدا می‌کند"
                      >
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>شکار فوق‌سریع (زیرنویس/صدا)</span>
                      </button>
                    )}

                    <button
                      type="button"
                      data-testid="termux-download-btn"
                      disabled={
                        !(termuxDownloadUrl.trim() || youtubeUrlInput.trim()) ||
                        termuxDownloadJob?.status === 'downloading' ||
                        termuxDownloadJob?.status === 'starting' ||
                        termuxDownloadJob?.status === 'merging'
                      }
                      onClick={async () => {
                        const u = (termuxDownloadUrl || youtubeUrlInput || selectedEpisode?.url || '').trim();
                        if (!u) return;
                        setTermuxDownloadStatus(null);
                        try {
                          if (onStartTermuxDownload) {
                            await onStartTermuxDownload(u);
                          } else {
                            const probe = await probeTermuxWithAutoFallback({ tunnelUrl: mobileBridge?.tunnelUrl });
                            const base = probe.preferredMode === 'local_direct' ? LOCAL_TERMUX_BRIDGE_URL : mobileBridge?.tunnelUrl;
                            if (base && mobileBridge?.pairingCode) {
                              await triggerTermuxDownloadDirect({ baseUrl: base, pairingCode: mobileBridge.pairingCode, youtubeUrl: u });
                            } else {
                              const resp = await fetch('/api/bridge/download-termux', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ url: u }),
                              });
                              const data = await resp.json().catch(() => ({}));
                              if (!resp.ok) {
                                throw new Error(data.error || `خطای پل Termux (کد ${resp.status})`);
                              }
                            }
                            setTermuxDownloadStatus('دانلود مستقیم در حافظه گوشی (Download/SoheilShorts) آغاز شد! پس از اتمام، «اسکن فایل‌های گوشی» را بزنید.');
                          }
                        } catch (err: unknown) {
                          setTermuxDownloadStatus(err instanceof Error ? err.message : 'خطا در ارسال دانلود');
                        }
                      }}
                      className="min-h-[40px] rounded-lg bg-amber-500/20 border border-amber-500/45 px-3.5 text-xs font-bold text-amber-300 hover:bg-amber-500/30 disabled:opacity-45 whitespace-nowrap"
                    >
                      {termuxDownloadJob &&
                      ['starting', 'downloading', 'merging'].includes(termuxDownloadJob.status)
                        ? 'در حال دانلود...'
                        : 'دانلود در حافظه گوشی'}
                    </button>

                    {onRunAutopilot && (
                      <button
                        type="button"
                        data-testid="termux-download-autopilot-btn"
                        disabled={
                          analyzing ||
                          autopilotRunning ||
                          !(termuxDownloadUrl.trim() || youtubeUrlInput.trim() || selectedTermuxFile)
                        }
                        onClick={() => {
                          if (selectedTermuxFile && onRunTermuxAutopilot) {
                            onRunTermuxAutopilot(selectedTermuxFile);
                          } else {
                            onRunAutopilot('youtube');
                          }
                        }}
                        className="studio-btn-3d inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#F5A623] px-3.5 text-xs font-black text-slate-950 hover:bg-amber-400 disabled:opacity-45 whitespace-nowrap"
                      >
                        <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>اتوپایلت کامل</span>
                      </button>
                    )}
                  </div>
                </div>

                {termuxDownloadJob && (
                  <div
                    data-testid="termux-download-progress"
                    className={`rounded-lg border p-3 space-y-2 ${
                      termuxDownloadJob.status === 'error'
                        ? 'border-rose-500/40 bg-rose-500/10'
                        : termuxDownloadJob.status === 'completed'
                          ? 'border-emerald-500/40 bg-emerald-500/10'
                          : 'border-amber-500/35 bg-amber-500/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span
                        className={`font-bold ${
                          termuxDownloadJob.status === 'error'
                            ? 'text-rose-300'
                            : termuxDownloadJob.status === 'completed'
                              ? 'text-emerald-300'
                              : 'text-amber-200'
                        }`}
                      >
                        {termuxDownloadJob.stageLabel}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono-num font-black text-slate-100">
                          {Math.round(termuxDownloadJob.percent)}%
                        </span>
                        {onClearTermuxDownloadJob &&
                          (termuxDownloadJob.status === 'completed' || termuxDownloadJob.status === 'error') && (
                            <button
                              type="button"
                              aria-label="بستن وضعیت دانلود"
                              onClick={onClearTermuxDownloadJob}
                              className="text-slate-400 hover:text-slate-200"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                      </div>
                    </div>

                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-900">
                      <div
                        className={`h-full transition-all duration-300 ${
                          termuxDownloadJob.status === 'error'
                            ? 'bg-rose-500'
                            : termuxDownloadJob.status === 'completed'
                              ? 'bg-emerald-400'
                              : 'bg-amber-400'
                        }`}
                        style={{ width: `${Math.max(3, Math.min(100, termuxDownloadJob.percent))}%` }}
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num text-slate-300">
                      <div className="flex flex-wrap items-center gap-2">
                        {termuxDownloadJob.totalSizeText && (
                          <span>حجم: {termuxDownloadJob.totalSizeText}</span>
                        )}
                        {termuxDownloadJob.speedText && (
                          <>
                            <span>·</span>
                            <span>سرعت: {termuxDownloadJob.speedText}</span>
                          </>
                        )}
                        {termuxDownloadJob.etaText && termuxDownloadJob.status !== 'completed' && (
                          <>
                            <span>·</span>
                            <span>باقی‌مانده: {termuxDownloadJob.etaText}</span>
                          </>
                        )}
                      </div>
                      {termuxDownloadJob.fileName && (
                        <span className="truncate max-w-[240px] text-emerald-300" dir="ltr">
                          {termuxDownloadJob.fileName}
                        </span>
                      )}
                    </div>

                    {termuxDownloadJob.error && (
                      <div className="text-[11px] text-rose-300 font-medium">
                        {termuxDownloadJob.error}
                      </div>
                    )}
                  </div>
                )}

                {termuxDownloadStatus && (
                  <div className="text-[11px] text-amber-300 font-medium">
                    {termuxDownloadStatus}
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-slate-800/80 bg-[#121620] px-3 py-2 text-[11px] text-slate-300">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-slate-400">دستور دستی دانلود ۷۲۰p در Termux:</div>
                    <code
                      dir="ltr"
                      className="block overflow-x-auto text-left text-amber-300 font-mono whitespace-nowrap pb-0.5"
                    >
                      {manualDownloadCmd}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyManualDownloadCmd()}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-slate-200 hover:bg-slate-700 shrink-0"
                  >
                    {copiedManualCmd ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedManualCmd ? 'کپی شد' : 'کپی دستور'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {ingestTab === 'shorts' && (
            <div className="space-y-3" data-testid="batch-shorts-panel">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsShortsDragging(true);
                }}
                onDragLeave={() => setIsShortsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsShortsDragging(false);
                  const files = Array.from(e.dataTransfer.files || []);
                  if (files.length > 0 && onBatchUploadShorts) onBatchUploadShorts(files);
                }}
                className={`rounded-xl border border-dashed p-5 text-center transition-colors ${
                  isShortsDragging
                    ? 'border-emerald-400 bg-emerald-500/10'
                    : 'border-slate-700 bg-[#0B0D12]/80 hover:border-slate-600'
                }`}
              >
                <input
                  ref={shortsFileInputRef}
                  type="file"
                  multiple
                  accept=".mp4,.mov,.mkv,.webm,.m4v,video/*"
                  className="sr-only"
                  aria-label="انتخاب گروهی شورتس‌های برش‌خورده"
                  onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    if (files.length > 0 && onBatchUploadShorts) onBatchUploadShorts(files);
                    e.target.value = '';
                  }}
                />
                <ListVideo className="mx-auto mb-2 h-7 w-7 text-emerald-400" aria-hidden="true" />
                <p className="text-sm font-bold text-slate-100">
                  آپلود گروهی شورتس‌های برش‌خورده از <code dir="ltr" className="text-amber-300 font-mono text-xs">Download/SoheilShorts/Clips</code>
                </p>
                <p className="mt-1 text-xs text-slate-400 leading-relaxed max-w-md mx-auto">
                  چند فایل MP4 کوتاه را با هم انتخاب کنید؛ اتوپایلت به ترتیب برای هرکدام کادربندی ۹:۱۶، زیرنویس، موزیک و رندر کامل می‌گیرد.
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    data-testid="batch-shorts-pick-btn"
                    onClick={() => shortsFileInputRef.current?.click()}
                    disabled={batchShortsRunning || Boolean(uploadProgress)}
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-bold text-slate-100 hover:bg-slate-700 disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>انتخاب چند فایل شورت MP4</span>
                  </button>
                  {uploadedShorts.length > 0 && onRunBatchUploadedShortsAutopilot && (
                    <button
                      type="button"
                      data-testid="batch-shorts-run-btn"
                      onClick={onRunBatchUploadedShortsAutopilot}
                      disabled={
                        batchShortsRunning ||
                        uploadedShorts.filter((s) => s.selected && s.status !== 'done').length === 0
                      }
                      className="studio-btn-3d inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-[#F5A623] px-4 py-2 text-xs font-black text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                    >
                      <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {batchShortsRunning
                          ? 'در حال اجرای صف اتوپایلت...'
                          : `اتوپایلت کامل (${uploadedShorts.filter((s) => s.selected && s.status !== 'done').length} شورت انتخاب‌شده)`}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {uploadedShorts.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-300 px-1">
                    <span>صف شورتس‌های آپلودشده</span>
                    <span className="font-mono-num text-amber-400">{uploadedShorts.length} فایل</span>
                  </div>
                  <div className="max-h-[300px] overflow-y-auto space-y-2 pr-1">
                    {uploadedShorts.map((item) => (
                      <div
                        key={item.id}
                        className={`rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                          item.status === 'done'
                            ? 'border-emerald-500/40 bg-emerald-500/10'
                            : item.status === 'error'
                              ? 'border-rose-500/40 bg-rose-500/10'
                              : 'border-slate-800 bg-[#0E121A]'
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={item.selected}
                            disabled={batchShortsRunning || item.status === 'done'}
                            onChange={() => onToggleUploadedShort?.(item.id)}
                            aria-label={`انتخاب ${item.fileName}`}
                            className="mt-1 h-4 w-4 accent-amber-500 shrink-0"
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="text-xs font-bold text-slate-100 truncate" dir="ltr">
                              {item.fileName}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 font-mono-num">
                              <span>{item.sizeMb} MB</span>
                              <span>·</span>
                              <span>{Math.round(item.source.durationSec || 0)}s</span>
                              <span>·</span>
                              <span
                                className={
                                  item.status === 'done'
                                    ? 'text-emerald-300 font-semibold'
                                    : item.status === 'error'
                                      ? 'text-rose-300 font-semibold'
                                      : 'text-amber-300'
                                }
                              >
                                {item.stageText || 'آماده'}
                              </span>
                            </div>
                            {item.error && (
                              <div className="text-[11px] text-rose-300">{item.error}</div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {item.status === 'done' && item.renderJob?.outputUrl && (
                            <a
                              href={item.renderJob.outputUrl}
                              download
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-emerald-500 px-3 text-[11px] font-black text-slate-950 hover:bg-emerald-400"
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>دانلود MP4</span>
                            </a>
                          )}
                          {item.status === 'done' && item.candidate && (
                            <button
                              type="button"
                              onClick={() => onOpenInEditor(item.candidate!)}
                              className="inline-flex min-h-[34px] items-center rounded-lg border border-slate-700 bg-slate-800 px-2.5 text-[11px] font-bold text-slate-200 hover:bg-slate-700"
                            >
                              ویرایش
                            </button>
                          )}
                          {!batchShortsRunning && (
                            <button
                              type="button"
                              aria-label={`حذف ${item.fileName}`}
                              onClick={() => onRemoveUploadedShort?.(item.id)}
                              className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-slate-800 text-slate-400 hover:text-rose-300 hover:border-rose-500/40"
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {ingestTab === 'youtube' && (
            <div className="space-y-3">
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-200 space-y-2.5">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1 leading-relaxed">
                    <div className="font-extrabold text-amber-300">
                      ارسال مستقیم لینک یوتیوب به سرور و جیمینای غیرفعال شده است
                    </div>
                    <p className="text-[11px] text-amber-100/90">
                      به دلیل خطای تأیید ربات یوتیوب (کپچا) و مصرف بی‌دلیل سهمیه جیمینای، دیگر هیچ درخواست مستقیمی از اینجا به یوتیوب ارسال نمی‌شود. همه فایل‌ها را فقط از تب Termux و پوشه <code className="font-mono text-amber-300" dir="ltr">outputs</code> انتخاب یا دانلود کنید.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (youtubeUrlInput.trim()) setTermuxDownloadUrl(youtubeUrlInput.trim());
                      setIngestTab('termux');
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 text-xs font-black text-slate-950 hover:bg-amber-400 transition-colors"
                  >
                    <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>رفتن به فایل‌های Termux</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyManualDownloadCmd()}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-amber-500/40 bg-slate-900/70 px-3 text-xs font-bold text-amber-200 hover:bg-slate-800 transition-colors"
                  >
                    {copiedManualCmd ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedManualCmd ? 'دستور کپی شد' : 'کپی دستور download.py'}</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  id="youtube-url-input"
                  type="url"
                  dir="ltr"
                  value={youtubeUrlInput}
                  onChange={(e) => onChangeYoutubeUrl(e.target.value)}
                  placeholder="https://www.youtube.com/watch?v=..."
                  aria-label="لینک ویدیوی یوتیوب"
                  className="min-h-[44px] flex-1 rounded-lg border border-slate-700 bg-[#0B0D12] px-3.5 py-2 text-sm text-slate-100 placeholder:text-slate-500 font-mono-num focus:border-amber-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (onLightHuntYoutube && youtubeUrlInput.trim()) {
                      onLightHuntYoutube(youtubeUrlInput.trim());
                    } else {
                      onAnalyzeMoments('youtube');
                    }
                  }}
                  disabled={analyzing || autopilotRunning || !youtubeUrlInput.trim()}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-5 py-2 text-xs sm:text-sm font-bold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  <span>{analyzing ? 'در حال شکار سریع...' : 'شکار فوق‌سریع (زیرنویس / صدا)'}</span>
                </button>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                اول زیرنویس را در کمتر از ۲ ثانیه از Termux می‌گیرد (صفر دانلود!)؛ اگر زیرنویس نداشت، فقط صوت کم‌حجم ۳۲kbps را استخراج می‌کند و تایم شروع/پایان شورتس‌ها را پیدا می‌کند.
              </p>
            </div>
          )}

          {ingestTab === 'upload' && (
            <div className="space-y-3">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`rounded-xl border border-dashed p-5 text-center transition-colors ${
                  isDragging
                    ? 'border-amber-400 bg-amber-500/10'
                    : 'border-slate-700 bg-[#0B0D12]/80 hover:border-slate-600'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".mp4,.mov,.mkv,.webm,.m4v,video/*"
                  className="sr-only"
                  aria-label="انتخاب فایل ویدیویی MP4"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onUploadFile(f);
                  }}
                />
                <UploadCloud className="mx-auto mb-2 h-7 w-7 text-slate-400" aria-hidden="true" />
                <p className="text-sm font-bold text-slate-200">
                  فایل MP4 اپیزود (یا اسکرین‌رکورد کوتاه) را اینجا بکشید یا انتخاب کنید
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  پشتیبانی تا ۸۰۰ مگابایت · برای برش، زوم ضربتی و رندر واقعی ۱۰۸۰×۱۹۲۰ با FFmpeg
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={Boolean(uploadProgress)}
                    className="min-h-[42px] rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-bold text-slate-100 hover:bg-slate-700"
                  >
                    انتخاب فایل از سیستم
                  </button>
                  {mediaSource && (
                    <>
                      <button
                        type="button"
                        onClick={() => onAnalyzeMoments('local')}
                        disabled={analyzing || autopilotRunning}
                        className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                      >
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{analyzing ? 'در حال تحلیل ویدیو (تصویر + صدا)...' : 'تحلیل ویدیو با جیمینای'}</span>
                      </button>

                      {onRunAutopilot && (
                        <button
                          type="button"
                          onClick={() => onRunAutopilot('local')}
                          disabled={analyzing || autopilotRunning}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-amber-400/60 bg-amber-500/15 px-4 py-2 text-xs font-extrabold text-amber-300 hover:bg-amber-500/25 disabled:opacity-50"
                        >
                          <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{autopilotRunning ? 'در حال اجرا...' : 'اتوپایلت کامل تا رندر MP4'}</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {onImportVideoUrl && (
                <div className="rounded-xl border border-slate-800 bg-[#0B0D12] p-3.5 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-300">
                    <Link2 className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                    <span>یا لینک مستقیم فایل MP4 (Google Drive / Dropbox / هاست) وارد کنید:</span>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="url"
                      dir="ltr"
                      value={directUrlInput}
                      onChange={(e) => setDirectUrlInput(e.target.value)}
                      placeholder="https://drive.google.com/file/d/... یا لینک مستقیم .mp4"
                      aria-label="لینک مستقیم فایل MP4"
                      className="min-h-[40px] flex-1 rounded-lg border border-slate-700 bg-[#131720] px-3 text-xs font-mono-num text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={importingUrl || !directUrlInput.trim()}
                      onClick={() => onImportVideoUrl(directUrlInput.trim())}
                      className="min-h-[40px] rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 text-xs font-bold text-amber-300 hover:bg-amber-500/20 disabled:opacity-45 whitespace-nowrap shrink-0"
                    >
                      {importingUrl ? 'در حال دریافت...' : 'دریافت از لینک'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {ingestTab === 'demo' && (
            <div className="rounded-xl border border-slate-800 bg-[#0B0D12] p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="space-y-1 text-right">
                <div className="text-sm font-bold text-slate-100">
                  ساخت اپیزود واقعی تست استودیو (بدون نیاز به فایل)
                </div>
                <p className="text-xs text-slate-400">
                  یک ویدیوی ۱۶:۹ واقعی با FFmpeg می‌سازد و ۳ لحظه آماده وایرال می‌سازد تا کل چرخه تدوین و رندر ۹:۱۶ را فوراً امتحان کنید.
                </p>
              </div>
              <button
                type="button"
                onClick={onGenerateSample}
                disabled={Boolean(uploadProgress)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Film className="h-4 w-4" aria-hidden="true" />
                <span>ساخت و بارگذاری نمونه</span>
              </button>
            </div>
          )}

          {/* Quick Clip Count Selector (3-6 Viral Shorts) */}
          <div
            data-testid="target-clip-count-selector"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-[#0B0D12] px-3 py-2"
          >
            <span className="text-[11px] font-bold text-slate-300">
              تعداد شورتس پیشنهادی جیمینای (۳۵ تا ۵۲ ثانیه):
            </span>
            <div className="flex items-center gap-1.5">
              {([3, 4, 5, 6] as const).map((cnt) => {
                const active = (tuning.targetClipCount ?? 5) === cnt;
                return (
                  <button
                    key={cnt}
                    type="button"
                    data-testid={`clip-count-${cnt}`}
                    onClick={() => onChangeTuning({ targetClipCount: cnt })}
                    className={`min-h-[30px] min-w-[36px] rounded-md border px-2 text-xs font-mono-num font-bold transition-colors ${
                      active
                        ? 'border-amber-400 bg-amber-500 text-slate-950'
                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-amber-400/50 hover:text-amber-200'
                    }`}
                  >
                    {cnt}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Collapsed-by-default AI Prompt Tuning & Custom Instructions Drawer */}
          <div className="border-t border-slate-800/80 pt-3">
            <button
              type="button"
              aria-expanded={showTuning}
              onClick={() => setShowTuning((v) => !v)}
              className="flex w-full items-center justify-between rounded-lg border border-slate-800 bg-[#0B0D12] px-3.5 py-2.5 text-xs font-bold text-slate-300 hover:border-slate-700 hover:text-amber-300 transition-colors"
            >
              <span className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-amber-400" aria-hidden="true" />
                <span>تنظیم دقیق پرامپت جیمینای و وزن‌های شکار وایرال</span>
              </span>
              {showTuning ? (
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            {showTuning && (
              <div className="mt-3 rounded-xl border border-slate-800 bg-[#0B0D12] p-4 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-amber-300">
                    تنظیم وزن‌های اولویت شکار و دستورالعمل سفارشی
                  </span>
                  <button
                    type="button"
                    onClick={onResetTuning}
                    className="text-[11px] font-semibold text-slate-400 hover:text-slate-200 underline underline-offset-4"
                  >
                    بازگشت به پیش‌فرض
                  </button>
                </div>

                <div className="space-y-2">
                  <span className="block text-[11px] font-semibold text-slate-400">
                    پریست‌های سریع شکار وایرال:
                  </span>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {TUNING_PRESETS.map((preset) => {
                      const isActive =
                        Math.abs(tuning.hookWeight - preset.config.hookWeight) < 0.05 &&
                        Math.abs(tuning.controversyWeight - preset.config.controversyWeight) < 0.05 &&
                        clampSensitivity(tuning.viralControversyThreshold, 68) ===
                          preset.config.viralControversyThreshold;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          data-testid={`tuning-preset-${preset.id}`}
                          onClick={() => onChangeTuning(preset.config)}
                          className={`rounded-lg border px-3 py-2 text-right transition-colors ${
                            isActive
                              ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                              : 'border-slate-800 bg-[#111621] text-slate-300 hover:border-slate-700'
                          }`}
                        >
                          <div className="text-xs font-extrabold">{preset.label}</div>
                          <div className="mt-0.5 text-[10px] text-slate-400 leading-snug">
                            {preset.description}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {(
                    [
                      { key: 'hookWeight', label: 'وزن قلاب ۳ ثانیه اول' },
                      { key: 'adviceWeight', label: 'وزن حکمت و مشاوره کاربردی' },
                      { key: 'storyWeight', label: 'وزن داستان و شوخی طبیعی' },
                      { key: 'controversyWeight', label: 'وزن تلنگر و بحث تمیز' },
                    ] as const
                  ).map((item) => (
                    <label key={item.key} className="space-y-1 text-xs text-slate-300">
                      <div className="flex justify-between">
                        <span>{item.label}</span>
                        <span className="font-mono-num text-amber-300">
                          {tuning[item.key].toFixed(1)}x
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.5}
                        max={2.0}
                        step={0.1}
                        value={tuning[item.key]}
                        onChange={(e) =>
                          onChangeTuning({ [item.key]: Number(e.target.value) })
                        }
                        className="w-full accent-amber-500"
                      />
                    </label>
                  ))}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 border-t border-slate-800/80 pt-3">
                  <label className="space-y-1 text-xs text-slate-300">
                    <div className="flex justify-between gap-2">
                      <span>آستانه حساسیت تشخیص جنجال</span>
                      <span className="font-mono-num text-emerald-300">
                        {clampSensitivity(tuning.viralControversyThreshold, 68)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      data-testid="controversy-threshold-slider"
                      min={40}
                      max={95}
                      step={1}
                      value={clampSensitivity(tuning.viralControversyThreshold, 68)}
                      onChange={(e) =>
                        onChangeTuning({ viralControversyThreshold: Number(e.target.value) })
                      }
                      className="w-full accent-emerald-500"
                    />
                    <span className="block text-[10px] text-slate-500">
                      عدد کمتر = شکار تهاجمی‌تر تلنگر و بحث‌های چالشی
                    </span>
                  </label>

                  <label className="space-y-1 text-xs text-slate-300">
                    <div className="flex justify-between gap-2">
                      <span>حساسیت قدرت قلاب ۳ ثانیه اول</span>
                      <span className="font-mono-num text-amber-300">
                        {clampSensitivity(tuning.hookSensitivity, 75)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      data-testid="hook-sensitivity-slider"
                      min={40}
                      max={95}
                      step={1}
                      value={clampSensitivity(tuning.hookSensitivity, 75)}
                      onChange={(e) =>
                        onChangeTuning({ hookSensitivity: Number(e.target.value) })
                      }
                      className="w-full accent-amber-500"
                    />
                    <span className="block text-[10px] text-slate-500">
                      عدد بیشتر = سخت‌گیری بالاتر روی شوک و ضربه جمله شروع
                    </span>
                  </label>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="custom-instructions-input"
                    className="block text-xs font-bold text-slate-300"
                  >
                    دستورالعمل سفارشی کلیپر (Custom Instructions)
                  </label>
                  <textarea
                    id="custom-instructions-input"
                    rows={2}
                    value={tuning.customInstructions}
                    onChange={(e) =>
                      onChangeTuning({ customInstructions: e.target.value })
                    }
                    placeholder="مثلاً: فقط داستان‌های واقعی بیزینسی یا نکات مذاکره زیر ۴۰ ثانیه را شکار کن و تیترها را کوتاه بنویس..."
                    className="w-full rounded-lg border border-slate-700 bg-[#131720] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Feedback / Progress Strip */}
          {(Boolean(autopilotCheckpoint && !autopilotRunning) ||
            Boolean(liveProgress?.active) ||
            uploadProgress ||
            autopilotStatus ||
            autopilotRunning ||
            autopilotQueueItems.length > 0 ||
            autopilotTransfer ||
            analyzeError ||
            mediaSource) && (
            <div className="space-y-2.5 border-t border-slate-800/80 pt-3">
              {autopilotCheckpoint && !autopilotRunning && (
                <div
                  data-testid="resume-autopilot-banner"
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-amber-400/45 bg-amber-500/10 p-3.5"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5 text-xs font-extrabold text-amber-200">
                      <RotateCcw className="h-4 w-4 text-amber-400 shrink-0" aria-hidden="true" />
                      <span>
                        صف نیمه‌تمام اتوپایلت برای «{autopilotCheckpoint.episodeTitle || 'اپیزود قبلی'}» ذخیره شده است
                      </span>
                    </div>
                    <p className="text-[11px] text-amber-100/80">
                      {Object.keys(autopilotCheckpoint.downloadedSourcesByClipId || {}).length} از{' '}
                      {autopilotCheckpoint.rankedClips.length} کلیپ دریافت شده است؛ با زدن ادامه فقط کلیپ‌های باقی‌مانده از Termux گرفته می‌شوند.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {onResumeAutopilot && (
                      <button
                        type="button"
                        data-testid="resume-autopilot-btn"
                        onClick={onResumeAutopilot}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-black text-slate-950 hover:bg-amber-400 transition-colors"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>ادامه از کلیپ قطع‌شده</span>
                      </button>
                    )}
                    {onDiscardAutopilotCheckpoint && (
                      <button
                        type="button"
                        data-testid="discard-autopilot-checkpoint-btn"
                        onClick={onDiscardAutopilotCheckpoint}
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/80 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-slate-800 transition-colors"
                      >
                        <span>حذف صف قبلی</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              <AutopilotProgressCard
                running={autopilotRunning}
                statusHeadline={autopilotStatus}
                queueItems={autopilotQueueItems}
                activeTransfer={autopilotTransfer}
                onCancel={onCancelAutopilot}
                onDismiss={onDismissAutopilotQueue}
              />
              {liveProgress?.active && (
                <div
                  role="status"
                  data-testid="live-operation-progress"
                  className={`rounded-xl border p-3.5 space-y-2 ${
                    liveProgress.tone === 'emerald'
                      ? 'border-emerald-500/40 bg-emerald-500/10'
                      : liveProgress.tone === 'sky'
                        ? 'border-sky-500/40 bg-sky-500/10'
                        : liveProgress.tone === 'rose'
                          ? 'border-rose-500/40 bg-rose-500/10'
                          : 'border-amber-500/40 bg-amber-500/10'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-extrabold text-slate-100">{liveProgress.title}</span>
                    <span className="font-mono-num font-black text-amber-300">
                      {Math.max(0, Math.min(100, Math.round(liveProgress.percent)))}%
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-900/90 border border-slate-700/60">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        liveProgress.tone === 'emerald'
                          ? 'bg-emerald-400'
                          : liveProgress.tone === 'sky'
                            ? 'bg-sky-400'
                            : liveProgress.tone === 'rose'
                              ? 'bg-rose-400'
                              : 'bg-amber-400'
                      }`}
                      style={{
                        width: `${Math.max(4, Math.min(100, Math.round(liveProgress.percent)))}%`,
                      }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
                    <span className="truncate">{liveProgress.stage}</span>
                    <div className="flex flex-wrap items-center gap-3 font-mono-num text-[10px] text-slate-200 shrink-0">
                      {liveProgress.bytesText && <span>{liveProgress.bytesText}</span>}
                      {liveProgress.speedText && <span className="text-emerald-300">{liveProgress.speedText}</span>}
                      {liveProgress.etaText && <span>ETA {liveProgress.etaText}</span>}
                      {typeof liveProgress.elapsedSec === 'number' && (
                        <span>{Math.max(0, Math.round(liveProgress.elapsedSec))}s</span>
                      )}
                    </div>
                  </div>
                </div>
              )}
              {uploadProgress && !autopilotTransfer && !liveProgress?.active && (
                <div className="text-xs font-semibold text-amber-300">{uploadProgress}</div>
              )}
              {analyzeError && (
                <div
                  role="alert"
                  data-testid="stephunt-analyze-error"
                  className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200 space-y-2.5"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-400" />
                    <span className="leading-relaxed">{analyzeError}</span>
                  </div>
                  {(onInspectErrorWithAi || onOpenLiveLogs) && (
                    <div className="flex flex-wrap items-center gap-2 pr-6">
                      {onInspectErrorWithAi && (
                        <button
                          type="button"
                          onClick={onInspectErrorWithAi}
                          className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-amber-400/60 bg-amber-500/15 px-2.5 text-[11px] font-bold text-amber-300 hover:bg-amber-500/25"
                        >
                          <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>بررسی علت خطا با هوش مصنوعی</span>
                        </button>
                      )}
                      {onOpenLiveLogs && (
                        <button
                          type="button"
                          onClick={onOpenLiveLogs}
                          className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 text-[11px] font-semibold text-slate-200 hover:border-slate-500"
                        >
                          <span>باز کردن صفحه لاگ زنده</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
              {mediaSource && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                  <CheckCircle2
                    className={`h-4 w-4 shrink-0 ${mediaSource.isSample ? 'text-amber-400' : 'text-emerald-400'}`}
                  />
                  <span className="font-semibold text-slate-100">{mediaSource.originalName}</span>
                  {mediaSource.isSample && (
                    <span className="text-[11px] font-bold text-amber-300">
                      (فایل تست آزمایشی — برای یوتیوب فعال استفاده نمی‌شود)
                    </span>
                  )}
                  <span>·</span>
                  <span className="font-mono-num">
                    {mediaSource.silences.length} بازه سکوت شناسایی شد
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Compact Collapsible Tools Row: Multi-Agent Details */}
      <section className="studio-card p-3 sm:p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Users className="h-4 w-4 text-amber-400 shrink-0" aria-hidden="true" />
            <h2 className="text-xs sm:text-sm font-bold text-slate-100 truncate">
              اتاق مشورت ۵ ایجنت استودیو
            </h2>
            <span className="hidden sm:inline text-[11px] text-slate-400">
              · ۵۰ مهارت تخصصی · ۷ اجماع
            </span>
          </div>

          <button
            type="button"
            data-testid="toggle-agent-room-btn"
            aria-expanded={showAgentRoom}
            onClick={() => setShowAgentRoom((v) => !v)}
            className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0B0F17] px-3 py-1.5 text-xs font-bold text-slate-200 hover:border-amber-400/55 hover:text-amber-300 transition-colors whitespace-nowrap shrink-0"
          >
            <Bot className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
            <span>{showAgentRoom ? 'بستن' : 'مشاهده ایجنت‌ها'}</span>
            {showAgentRoom ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>

        {showAgentRoom && (
          <div data-testid="agent-consensus-room" className="space-y-5 border-t border-slate-800/80 pt-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {AGENT_ROSTER.map((agent) => (
                <div
                  key={agent.id}
                  className="rounded-xl border border-slate-800 bg-[#0B0D12] p-4 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-slate-800/70 pb-2">
                    <div className="text-sm font-extrabold text-amber-300">{agent.name}</div>
                    <span className="text-[11px] font-mono-num text-slate-400">
                      {agent.specialistSkills.length} مهارت تخصصی
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{agent.mission}</p>
                  <ol className="grid grid-cols-1 gap-1 sm:grid-cols-2 text-[11px] text-slate-400 pr-4 list-decimal">
                    {agent.specialistSkills.map((skill) => (
                      <li key={skill} className="leading-snug">
                        {skill}
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-amber-500/30 bg-[#0B0D12] p-4 space-y-3">
              <div className="text-xs sm:text-sm font-extrabold text-slate-100">
                ۷ مهارت مشترک مشورتی (قانون اجماع + مانیتایز ۱K/۱۰M و یک ساعت اول)
              </div>
              <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
                {SHARED_CONSENSUS_SKILLS.map((sk) => (
                  <div
                    key={sk.id}
                    className="rounded-lg border border-slate-800 bg-[#131720] p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-amber-300">{sk.title}</span>
                      <span className="text-[11px] font-mono-num text-slate-400">
                        {sk.participants.length} ایجنت هم‌فکر
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300 leading-relaxed">{sk.description}</p>
                    <p className="text-[11px] text-emerald-400">{sk.ruleSummary}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Golden Moments Results Section */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-100">
              لحظات طلایی شکار‌شده (+100K)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              بازه‌های ۲۵ تا ۵۸ ثانیه‌ای رتبه‌بندی‌شده بر پایه قدرت قلاب ۳ ثانیه اول و پتانسیل وایرال
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {onRunAutopilot &&
              candidates.length > 0 &&
              (youtubeSourceReady || activeYoutubeId || selectedTermuxFile || Boolean(mediaSource)) && (
              <button
                type="button"
                onClick={() =>
                  onRunAutopilot(
                    selectedTermuxFile || (ingestTab === 'demo' && mediaSource?.isSample) || !activeYoutubeId
                      ? 'local'
                      : 'youtube'
                  )
                }
                disabled={autopilotRunning}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-amber-400/60 bg-amber-500/15 px-3.5 py-1.5 text-xs font-extrabold text-amber-300 hover:bg-amber-500/25 disabled:opacity-45 transition-colors"
              >
                <Zap className="h-4 w-4" aria-hidden="true" />
                <span>اتوپایلت تا صف رندر MP4</span>
              </button>
            )}

            {activeYoutubeId && onOpenQueueRecorder && candidates.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const sorted = [...candidates].sort((a, b) => a.startSec - b.startSec);
                  onOpenQueueRecorder(sorted);
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 transition-colors"
              >
                <ListVideo className="h-4 w-4" aria-hidden="true" />
                <span>ضبط خودکار همه کلیپ‌ها ({candidates.length} شورتس)</span>
              </button>
            )}

            <span className="text-xs font-mono-num text-slate-400">
              {candidates.length} لحظه آماده
            </span>
          </div>
        </div>

        {sortedCandidates.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-[#131720] p-8 text-center space-y-2">
            <p className="text-sm font-bold text-slate-200">
              هنوز لحظه‌ای شکار نشده است
            </p>
            <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
              از تب «Termux» فایل دانلودشده داخل پوشه <code dir="ltr" className="font-mono text-amber-300">Download/SoheilShorts</code> گوشی را انتخاب کنید، از «شکار فوق‌سریع (زیرنویس/صدا)» بدون دانلود ویدیو تحلیل بگیرید، یا از تب «شورتس آماده» فایل‌های برش‌خورده را آپلود گروهی کنید.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {sortedCandidates.map((cand, candIdx) => {
              const rangeCheck = clampClipRange(
                cand.startSec,
                cand.endSec,
                mediaSource?.durationSec
              );
              const duplicate = detectDuplicateWindow(
                cand.episodeId,
                cand.startSec,
                cand.endSec,
                clippedHistory
              );
              return (
                <article
                  key={cand.id}
                  data-testid={`candidate-card-${cand.id}`}
                  className="studio-card-3d flex flex-col justify-between p-4 sm:p-5 space-y-3.5"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-4">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                          <span>{cand.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-num text-slate-200">
                            {formatTimecode(cand.startSec)} تا {formatTimecode(cand.endSec)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-num">
                            {rangeCheck.durationSec.toFixed(1)} ثانیه
                          </span>
                        </div>
                        <h3 className="text-base sm:text-lg font-extrabold text-slate-100 leading-snug">
                          «{cand.hookHeadline}»
                        </h3>
                      </div>

                      <div className="inline-flex items-center gap-1.5 text-xs font-bold whitespace-nowrap shrink-0 text-amber-300">
                        <Flame className="h-4 w-4 text-amber-400" aria-hidden="true" />
                        <span className="font-mono-num">{cand.scores.viralPotential}/100</span>
                      </div>
                    </div>

                    <div className="border-y border-slate-800/70 py-3 space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-400 flex items-center gap-1">
                          <Flame className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                          امتیاز ویو (+100K)
                        </span>
                        <span className="font-mono-num font-bold text-amber-300">
                          {cand.scores.viralPotential}/100
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-amber-400"
                          style={{ width: `${cand.scores.viralPotential}%` }}
                        />
                      </div>
                    </div>

                    <p className="text-xs leading-relaxed text-slate-300">
                      {cand.reasonSummary}
                    </p>

                    {duplicate && (
                      <div className="flex items-center gap-2 text-xs text-amber-300">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          هشدار تکرار: با کلیپ قبلی «{duplicate.hookHeadline}» همپوشانی دارد.
                        </span>
                      </div>
                    )}
                    {rangeCheck.durationAlert && (
                      <div className="flex items-center gap-2 text-xs text-amber-300">
                        <Clock className="h-3.5 w-3.5 shrink-0" />
                        <span>{rangeCheck.durationAlert}</span>
                      </div>
                    )}

                    {cand.agentDeliberation && (
                      <div className="rounded-lg border border-slate-800 bg-[#0B0D12] p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs">
                            <Bot className="h-3.5 w-3.5 text-amber-400 shrink-0" aria-hidden="true" />
                            <span
                              className={`font-bold ${
                                cand.agentDeliberation.overallVerdict === 'CONSENSUS_PASS'
                                  ? 'text-emerald-400'
                                  : cand.agentDeliberation.overallVerdict === 'CONSENSUS_VETO'
                                    ? 'text-rose-400'
                                    : 'text-amber-300'
                              }`}
                            >
                              {cand.agentDeliberation.overallVerdict === 'CONSENSUS_PASS'
                                ? 'اجماع ۵ ایجنت: تایید قاطع'
                                : cand.agentDeliberation.overallVerdict === 'CONSENSUS_VETO'
                                  ? 'اجماع ۵ ایجنت: تکراری'
                                  : 'اجماع ۵ ایجنت: نیازمند بازبینی'}
                            </span>
                            <span className="font-mono-num text-slate-400">
                              ({cand.agentDeliberation.consensusRatePct}٪ توافق)
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              setExpandedConsensusId((cur) =>
                                cur === cand.id ? null : cand.id
                              )
                            }
                            aria-expanded={expandedConsensusId === cand.id}
                            className="inline-flex min-h-[32px] items-center gap-1 text-[11px] font-bold text-amber-300 hover:underline"
                          >
                            <span>رای ۷ مهارت مشترک</span>
                            {expandedConsensusId === cand.id ? (
                              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                          </button>
                        </div>

                        {expandedConsensusId === cand.id && (
                          <div className="space-y-2 border-t border-slate-800/80 pt-2.5">
                            <p className="text-[11px] text-slate-300 leading-relaxed">
                              {cand.agentDeliberation.winningSummary}
                            </p>
                            {cand.agentDeliberation.sharedSkills.map((vote) => (
                              <div
                                key={vote.skillId}
                                className="rounded border border-slate-800/80 bg-[#131720] p-2.5 space-y-1.5"
                              >
                                <div className="flex items-center justify-between gap-2 text-[11px]">
                                  <span className="font-bold text-slate-100">{vote.skillTitle}</span>
                                  <span
                                    className={`font-mono-num font-bold ${
                                      vote.consensusVerdict === 'AGREED_PASS'
                                        ? 'text-emerald-400'
                                        : vote.consensusVerdict === 'AGREED_VETO'
                                          ? 'text-rose-400'
                                          : 'text-amber-300'
                                    }`}
                                  >
                                    {vote.finalScore}/100
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-400">
                                  {vote.decisionSummary}
                                </div>
                                <div className="space-y-1 pt-1 border-t border-slate-800/60">
                                  {vote.agentVotes.map((av) => (
                                    <div
                                      key={av.agentId}
                                      className="flex items-start justify-between gap-2 text-[10px] text-slate-400"
                                    >
                                      <span className="text-slate-200 font-semibold shrink-0">
                                        {av.agentName}:
                                      </span>
                                      <span className="flex-1 text-right">{av.note}</span>
                                      <span
                                        className={`font-mono-num shrink-0 ${
                                          av.approved ? 'text-emerald-400' : 'text-rose-400'
                                        }`}
                                      >
                                        {av.score}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <label className="block space-y-1 text-xs text-slate-400">
                        <div className="flex justify-between">
                          <span>شروع</span>
                          <span className="font-mono-num text-slate-200">
                            {cand.startSec.toFixed(1)}s
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(cand.endSec - 5, 1)}
                          step={0.5}
                          value={cand.startSec}
                          onChange={(e) =>
                            onUpdateCandidateRange(
                              cand.id,
                              Number(e.target.value),
                              cand.endSec
                            )
                          }
                          className="w-full accent-amber-500"
                        />
                      </label>

                      <label className="block space-y-1 text-xs text-slate-400">
                        <div className="flex justify-between">
                          <span>پایان</span>
                          <span className="font-mono-num text-slate-200">
                            {cand.endSec.toFixed(1)}s
                          </span>
                        </div>
                        <input
                          type="range"
                          min={cand.startSec + 5}
                          max={Math.max(
                            cand.endSec + 15,
                            mediaSource?.durationSec ?? cand.endSec + 20
                          )}
                          step={0.5}
                          value={cand.endSec}
                          onChange={(e) =>
                            onUpdateCandidateRange(
                              cand.id,
                              cand.startSec,
                              Number(e.target.value)
                            )
                          }
                          className="w-full accent-amber-500"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-800/80 pt-3">
                    <button
                      type="button"
                      onClick={() => onToggleClipStatus(cand)}
                      className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        cand.status !== 'candidate'
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                          : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      {cand.status !== 'candidate'
                        ? 'ثبت‌شده در تاریخچه'
                        : 'نشان‌گذاری کلپ‌شده'}
                    </button>

                    <div className="flex flex-wrap items-center gap-2">
                      {(selectedTermuxFile || activeYoutubeId) && mobileBridge?.termuxEnabled !== false && onSaveShortToPhone && (
                        <button
                          type="button"
                          data-testid={`save-short-phone-btn-${candIdx}`}
                          disabled={savingClipId === cand.id}
                          onClick={() => onSaveShortToPhone(cand, candIdx + 1)}
                          aria-label={`ذخیره در حافظه گوشی برای ${cand.hookHeadline}`}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-sky-500/50 bg-sky-500/10 px-3 py-2 text-xs font-bold text-sky-300 hover:bg-sky-500/20 disabled:opacity-50 transition-colors"
                        >
                          <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {savingClipId === cand.id
                              ? 'در حال ذخیره...'
                              : savedShortNotice[cand.id]
                                ? 'ذخیره شد در گوشی'
                                : 'ذخیره در حافظه گوشی'}
                          </span>
                        </button>
                      )}

                      {(selectedTermuxFile || (activeYoutubeId && !youtubeSourceReady)) && mobileBridge?.termuxEnabled !== false && onFetchTermuxClip && (
                        <button
                          type="button"
                          disabled={fetchingTermuxClipId === cand.id}
                          onClick={() => onFetchTermuxClip(cand)}
                          aria-label={`${selectedTermuxFile ? 'برش از Termux' : 'دریافت خودکار برش از Termux'} برای ${cand.hookHeadline}`}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50 transition-colors"
                        >
                          <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {fetchingTermuxClipId === cand.id
                              ? 'در حال برش در Termux...'
                              : selectedTermuxFile
                                ? 'برش از Termux'
                                : 'دریافت Termux'}
                          </span>
                        </button>
                      )}

                      {activeYoutubeId && !youtubeSourceReady && mobileBridge?.ytdlnisEnabled !== false && onTriggerYtdlnis && (
                        <button
                          type="button"
                          onClick={() => onTriggerYtdlnis(cand)}
                          aria-label={`برش با YTDLnis برای ${cand.hookHeadline}`}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs font-bold text-amber-300 hover:bg-amber-500/20 transition-colors"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>برش با YTDLnis</span>
                        </button>
                      )}

                      {activeYoutubeId && onOpenRecorder && (
                        <button
                          type="button"
                          onClick={() => onOpenRecorder(cand)}
                          aria-label={`ضبط خودکار بازه برای ${cand.hookHeadline}`}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-bold text-slate-200 hover:border-amber-400/50 hover:text-amber-300 transition-colors"
                        >
                          <MonitorPlay className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>ضبط از پخش‌کننده</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onOpenInEditor(cand)}
                        aria-label={`ورود به تدوینگر ۹:۱۶ برای ${cand.hookHeadline}`}
                        className="min-h-[42px] rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 transition-colors"
                      >
                        ورود به تدوینگر ۹:۱۶
                      </button>
                    </div>
                  </div>
                  {savedShortNotice[cand.id] && (
                    <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-[11px] text-emerald-300 font-medium">
                      {savedShortNotice[cand.id]}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Termux Failure -> 1-Tap Fallback Banner to YTDLnis */}
      {termuxFallbackPrompt && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="جایگزین دریافت ویدیو"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-amber-500/50 bg-[#131720] p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-amber-300 font-extrabold text-sm">
                <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>پل Termux گوشی در دسترس نبود</span>
              </div>
              {onDismissTermuxFallback && (
                <button
                  type="button"
                  onClick={onDismissTermuxFallback}
                  aria-label="بستن پیام خطا"
                  className="text-slate-400 hover:text-white"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              {termuxFallbackPrompt.errorMsg}
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {onDismissTermuxFallback && (
                <button
                  type="button"
                  onClick={onDismissTermuxFallback}
                  className="min-h-[40px] rounded-lg border border-slate-700 bg-slate-900 px-3.5 text-xs font-bold text-slate-300"
                >
                  انصراف
                </button>
              )}
              {onTriggerYtdlnis && (
                <button
                  type="button"
                  onClick={() => {
                    const target = termuxFallbackPrompt.candidate;
                    onDismissTermuxFallback?.();
                    onTriggerYtdlnis(target);
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-amber-500 px-4 text-xs font-extrabold text-slate-950 hover:bg-amber-400"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>برش فوری با YTDLnis (جایگزین)</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Clean 2-Button Autopilot Acquisition Chooser Modal */}
      {autopilotChoicePrompt && onResolveAutopilotChoice && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="autopilot-chooser-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#131720] p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 id="autopilot-chooser-title" className="text-sm sm:text-base font-extrabold text-slate-100">
                  دریافت ویدیو برای {autopilotChoicePrompt.candidateCount} شورتس تاییدشده
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  فایل MP4 در سرور موجود نیست. اتوپایلت کدام روش سبک موبایلی را اجرا کند؟
                </p>
              </div>
              <button
                type="button"
                onClick={() => onResolveAutopilotChoice('cancel')}
                aria-label="بستن انتخابگر روش اتوپایلت"
                className="text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => onResolveAutopilotChoice('termux')}
                className="w-full min-h-[48px] flex items-center justify-between gap-3 rounded-xl border border-emerald-500/50 bg-emerald-500/15 px-4 py-3 text-right hover:bg-emerald-500/25 transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <Terminal className="h-5 w-5 text-emerald-400 shrink-0" aria-hidden="true" />
                  <div>
                    <div className="text-xs font-extrabold text-emerald-200">
                      دریافت خودکار از پل Termux
                    </div>
                    <div className="text-[11px] text-emerald-100/75">
                      {autopilotChoicePrompt.termuxOnline
                        ? 'متصل است · برش دقیق و ارسال خودکار تا رندر'
                        : 'اگر پل آماده باشد مستقیم می‌گیرد (با جایگزین YTDLnis)'}
                    </div>
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onResolveAutopilotChoice('ytdlnis')}
                className="w-full min-h-[48px] flex items-center justify-between gap-3 rounded-xl border border-amber-500/50 bg-amber-500/15 px-4 py-3 text-right hover:bg-amber-500/25 transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <Download className="h-5 w-5 text-amber-400 shrink-0" aria-hidden="true" />
                  <div>
                    <div className="text-xs font-extrabold text-amber-200">
                      برش با YTDLnis و اشتراک به اپ
                    </div>
                    <div className="text-[11px] text-amber-100/75">
                      بدون نیاز به ترموکس · باز شدن برش دقیق در اپ YTDLnis
                    </div>
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onResolveAutopilotChoice('screen_rec')}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-[#0B0D12] px-4 py-2 text-xs font-bold text-slate-300 hover:text-white"
              >
                <MonitorPlay className="h-4 w-4" aria-hidden="true" />
                <span>ضبط از پخش‌کننده داخلی مرورگر</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
