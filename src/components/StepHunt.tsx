import React, { useState } from 'react';
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Film,
  Flame,
  AlertTriangle,
  Link2,
  ListVideo,
  MonitorPlay,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  UploadCloud,
  Users,
  Video,
  X,
  Zap,
} from 'lucide-react';
import type {
  ClipCandidate,
  ClippedHistoryRecord,
  EpisodeSummary,
  MediaSourceInfo,
  MobileBridgeConfig,
  PromptTuningConfig,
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
import heroBackdropImg from '../assets/images/studio_hero_backdrop_1797389138810.jpg';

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
}

type IngestTab = 'youtube' | 'upload' | 'demo';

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
}) => {
  const [ingestTab, setIngestTab] = useState<IngestTab>(
    mediaSource ? 'upload' : 'youtube'
  );
  const [showTuning, setShowTuning] = useState(false);
  const [showAgentRoom, setShowAgentRoom] = useState(false);
  const [expandedConsensusId, setExpandedConsensusId] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<'all' | 'pass' | 'rejected'>('all');
  const [isDragging, setIsDragging] = useState(false);
  const [directUrlInput, setDirectUrlInput] = useState('');

  const activeYoutubeId =
    extractClientYouTubeId(youtubeUrlInput) ||
    (selectedEpisode ? extractClientYouTubeId(selectedEpisode.url) : null);

  const sortedCandidates = sortCandidatesSmart(candidates).filter((c) => {
    if (filterMode === 'pass') return c.scores.verdict === 'PASS';
    if (filterMode === 'rejected') return c.scores.verdict === 'REJECT';
    return true;
  });

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onUploadFile(file);
  };

  return (
    <div className="space-y-6 studio-enter">
      {/* Obsidian Broadcast Hero Banner */}
      <section className="relative overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0B0F17] p-5 sm:p-7 shadow-2xl">
        <img
          src={heroBackdropImg}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover opacity-35 scale-105"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-l from-[#07090E]/95 via-[#07090E]/82 to-[#07090E]/60"
        />
        <div className="relative z-10 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="space-y-2 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-amber-300/95">
              <span>اتاق کنترل شورتس +100K</span>
              <span aria-hidden="true" className="text-slate-500">·</span>
              <span dir="ltr" className="font-mono-num text-slate-300">
                @SoheilEghtesadi-Official
              </span>
              <span aria-hidden="true" className="text-slate-500">·</span>
              <span className="text-emerald-400">۶ ایجنت + پردازش سرور</span>
            </div>
            <h1 className="text-xl sm:text-3xl font-black tracking-tight text-slate-50 leading-tight">
              شکار لحظات وایرال پادکست سهیل اقتصادی
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              اپیزود را انتخاب کنید، بهترین بازه‌های ۲۵ تا ۵۸ ثانیه‌ای را با شورای ۶ ایجنت شکار کنید و با رندر سروری ۹:۱۶ آماده انتشار ساعت اول تحویل بگیرید.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                onAnalyzeMoments(mediaSource && ingestTab === 'upload' ? 'local' : 'youtube')
              }
              disabled={analyzing || autopilotRunning || (!youtubeUrlInput.trim() && !mediaSource)}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#F5A623] px-4 py-2 text-xs sm:text-sm font-black text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors"
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span>{analyzing ? 'در حال شکار...' : 'شروع شکار هوشمند'}</span>
            </button>
          </div>
        </div>
      </section>

      {/* Main Clean 2-Column Workspace: Channel List + Real Video Player & Source Tabs */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Channel Live Episodes List */}
        <div className="lg:col-span-5 studio-card p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <h2 className="text-sm sm:text-base font-bold text-slate-100">
                اپیزودهای کانال رسمی
              </h2>
            </div>
            <button
              type="button"
              onClick={onRefreshFeed}
              disabled={feedLoading}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${feedLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>به‌روزرسانی</span>
            </button>
          </div>

          {feedNotice && (
            <p className="text-[11px] leading-relaxed text-slate-400 border-b border-slate-800/70 pb-2.5">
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
                    setIngestTab('youtube');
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

            <div className="aspect-video w-full overflow-hidden rounded-xl border border-slate-800 bg-black">
              {ingestTab !== 'youtube' && mediaSource ? (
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
                    از لیست سمت راست یک اپیزود انتخاب کنید یا لینک یوتیوب / فایل MP4 وارد کنید تا ویدیو اینجا پخش شود.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* 3-Tab Clean Source Switcher */}
          <div
            role="tablist"
            aria-label="روش ورودی ویدیو"
            className="grid grid-cols-3 gap-1.5 rounded-lg border border-slate-800 bg-[#0B0D12] p-1"
          >
            {[
              { id: 'youtube', label: '۱. یوتیوب (سریع)' },
              { id: 'upload', label: '۲. آپلود MP4 (خروجی نهایی)' },
              { id: 'demo', label: '۳. تست فوری استودیو' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={ingestTab === tab.id}
                onClick={() => setIngestTab(tab.id as IngestTab)}
                className={`min-h-[40px] rounded-md px-2 py-1.5 text-xs font-bold transition-colors ${
                  ingestTab === tab.id
                    ? 'bg-slate-800 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Tab Panel Content: Only 1 clean panel visible at a time */}
          {ingestTab === 'youtube' && (
            <div className="space-y-3">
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
                  onClick={() => onAnalyzeMoments('youtube')}
                  disabled={analyzing || autopilotRunning || !youtubeUrlInput.trim()}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-amber-500 px-5 py-2 text-sm font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  <span>{analyzing ? 'در حال شکار لحظات...' : 'شکار لحظات وایرال'}</span>
                </button>
              </div>

              {onRunAutopilot && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3.5 py-2.5">
                  <span className="text-xs text-slate-300">
                    اجرای یک‌کلیکی اتوپایلت: شکار با اجماع ۶ ایجنت ← کارگردانی ۲ استاد ادیت ← رندر/دریافت
                  </span>
                  <button
                    type="button"
                    data-testid="autopilot-run-btn"
                    onClick={() => onRunAutopilot('youtube')}
                    disabled={analyzing || autopilotRunning || !youtubeUrlInput.trim()}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-amber-400/60 bg-amber-500/15 px-3.5 py-1.5 text-xs font-extrabold text-amber-300 hover:bg-amber-500/25 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{autopilotRunning ? 'اتوپایلت در حال اجرا...' : 'اتوپایلت کامل (۱ کلیک)'}</span>
                  </button>
                </div>
              )}

              <p className="text-[11px] text-slate-400 leading-relaxed">
                نکته: ویدیو همین بالا از یوتیوب پخش می‌شود و جیمینای مستقیماً بهترین تایم‌کدها را شکار می‌کند. برای ساخت فایل نهایی MP4 در مرحله خروجی، کافیست در تب دوم فایل MP4 را بارگذاری کنید.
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
                        <span>{analyzing ? 'در حال تحلیل صوت...' : 'تحلیل فایل با جیمینای'}</span>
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
                  یک ویدیوی ۱۶:۹ واقعی با FFmpeg می‌سازد و ۳ لحظه نمونه (۲ تایید و ۱ رد Bad PR) آماده می‌کند تا کل چرخه تدوین و رندر ۹:۱۶ را فوراً امتحان کنید.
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
                <span>تنظیم دقیق پرامپت جیمینای، حساسیت ضد Bad PR و دستورالعمل سفارشی</span>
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
                    سخت‌گیری فیلتر برند محمد و سهیل: حداقل {tuning.minBrandSafety}/100
                  </span>
                  <button
                    type="button"
                    onClick={onResetTuning}
                    className="text-[11px] font-semibold text-slate-400 hover:text-slate-200 underline underline-offset-4"
                  >
                    بازگشت به پیش‌فرض
                  </button>
                </div>

                <input
                  type="range"
                  min={50}
                  max={90}
                  step={5}
                  value={tuning.minBrandSafety}
                  aria-label="حداقل امتیاز سلامت برند Anti-Bad-PR"
                  onChange={(e) =>
                    onChangeTuning({ minBrandSafety: Number(e.target.value) })
                  }
                  className="w-full accent-amber-500"
                />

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
          {(uploadProgress || autopilotStatus || analyzeError || mediaSource) && (
            <div className="space-y-2 border-t border-slate-800/80 pt-3">
              {autopilotStatus && (
                <div
                  role="status"
                  data-testid="autopilot-status-banner"
                  className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-bold text-amber-300"
                >
                  <Zap className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{autopilotStatus}</span>
                </div>
              )}
              {uploadProgress && (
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
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span className="font-semibold text-slate-100">{mediaSource.originalName}</span>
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

      {/* Collapsible Multi-Agent Consensus Room (6 Agents x 10 Specialist Skills + 7 Shared Skills) */}
      <section className="studio-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <Users className="h-5 w-5 text-amber-400 shrink-0" aria-hidden="true" />
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-100">
                تیم ۶ ایجنت مشورتی استودیو (۴۰+۲۰ مهارت · ۲ استاد ادیت شورتس + ۷ مهارت اجماع)
              </h2>
              <p className="text-xs text-slate-400">
                هر ۶ ایجنت ۱۰ مهارت اختصاصی دارند و در ۷ مهارت مشترک (شامل استاندارد مانیتایز ۱K/۱۰M و ساعت اول) پیش از تایید با هم مشورت می‌کنند.
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="toggle-agent-room-btn"
            aria-expanded={showAgentRoom}
            onClick={() => setShowAgentRoom((v) => !v)}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-[#0B0D12] px-4 py-2 text-xs font-bold text-slate-200 hover:border-amber-400/60 hover:text-amber-300 transition-colors whitespace-nowrap shrink-0"
          >
            <Bot className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <span>{showAgentRoom ? 'بستن اتاق مشورت ایجنت‌ها' : 'نمایش اتاق مشورت ایجنت‌ها'}</span>
            {showAgentRoom ? (
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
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
              لحظات طلایی شکار‌شده و فیلتر ضد Bad PR
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              بازه‌های ۲۵ تا ۵۸ ثانیه‌ای بر پایه قلاب ۳ ثانیه اول و استاندارد برند شخصی سهیل اقتصادی
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {onRunAutopilot && mediaSource && candidates.filter((c) => c.scores.verdict === 'PASS').length > 0 && (
              <button
                type="button"
                onClick={() => onRunAutopilot('local')}
                disabled={autopilotRunning}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-amber-400/60 bg-amber-500/15 px-3.5 py-1.5 text-xs font-extrabold text-amber-300 hover:bg-amber-500/25 disabled:opacity-45 transition-colors"
              >
                <Zap className="h-4 w-4" aria-hidden="true" />
                <span>اتوپایلت تا صف رندر MP4</span>
              </button>
            )}

            {activeYoutubeId &&
              onOpenQueueRecorder &&
              candidates.filter((c) => c.scores.verdict === 'PASS').length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const passSorted = [...candidates]
                      .filter((c) => c.scores.verdict === 'PASS')
                      .sort((a, b) => a.startSec - b.startSec);
                    onOpenQueueRecorder(passSorted);
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 transition-colors"
                >
                  <ListVideo className="h-4 w-4" aria-hidden="true" />
                  <span>
                    ضبط خودکار همه تاییدشده‌ها ({candidates.filter((c) => c.scores.verdict === 'PASS').length} شورتس)
                  </span>
                </button>
              )}

            <div
              role="group"
              aria-label="فیلتر وضعیت برند"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-[#131720] p-1 self-start"
            >
              {[
                { id: 'all', label: `همه (${candidates.length})` },
                {
                  id: 'pass',
                  label: `تایید برند (${
                    candidates.filter((c) => c.scores.verdict === 'PASS').length
                  })`,
                },
                {
                  id: 'rejected',
                  label: `رد Bad PR (${
                    candidates.filter((c) => c.scores.verdict === 'REJECT').length
                  })`,
                },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterMode(tab.id as typeof filterMode)}
                  className={`min-h-[36px] rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                    filterMode === tab.id
                      ? 'bg-slate-800 text-amber-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {sortedCandidates.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-[#131720] p-8 text-center space-y-2">
            <p className="text-sm font-bold text-slate-200">
              هنوز لحظه‌ای شکار نشده است
            </p>
            <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
              اپیزود انتخاب‌شده را در بالا پخش کنید و دکمه «شکار لحظات وایرال» را بزنید تا جیمینای کلیپ‌های +100K را استخراج کند.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {sortedCandidates.map((cand) => {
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
              const isPass = cand.scores.verdict === 'PASS';

              return (
                <article
                  key={cand.id}
                  data-testid={`candidate-card-${cand.id}`}
                  className={`flex flex-col justify-between rounded-xl border p-5 space-y-4 transition-colors ${
                    isPass
                      ? 'border-white/[0.08] bg-[#0E131D]'
                      : 'border-rose-500/30 bg-[#150E14]'
                  }`}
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

                      <div
                        className={`inline-flex items-center gap-1.5 text-xs font-bold whitespace-nowrap shrink-0 ${
                          isPass ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {isPass ? (
                          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                        )}
                        <span>{isPass ? 'تایید برند سهیل' : 'رد Bad PR'}</span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4 border-y border-slate-800/70 py-3">
                      <div className="space-y-1">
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

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-400">سلامت برند</span>
                          <span
                            className={`font-mono-num font-bold ${
                              isPass ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {cand.scores.brandSafety}/100
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full ${isPass ? 'bg-emerald-500' : 'bg-rose-500'}`}
                            style={{ width: `${cand.scores.brandSafety}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    {!isPass && cand.scores.rejectionReason ? (
                      <div className="rounded-lg border border-rose-500/30 bg-rose-950/30 p-3 text-xs leading-relaxed text-rose-200">
                        <strong className="font-bold">دلیل رد فیلتر محمد و سهیل: </strong>
                        {cand.scores.rejectionReason}
                      </div>
                    ) : (
                      <p className="text-xs leading-relaxed text-slate-300">
                        {cand.reasonSummary}
                      </p>
                    )}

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
                                ? 'اجماع ۶ ایجنت: تایید قاطع'
                                : cand.agentDeliberation.overallVerdict === 'CONSENSUS_VETO'
                                  ? 'اجماع ۶ ایجنت: وتو شد'
                                  : 'اجماع ۶ ایجنت: نیازمند بازبینی'}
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
                      {activeYoutubeId && !mediaSource && isPass && mobileBridge?.termuxEnabled !== false && onFetchTermuxClip && (
                        <button
                          type="button"
                          disabled={fetchingTermuxClipId === cand.id}
                          onClick={() => onFetchTermuxClip(cand)}
                          aria-label={`دریافت خودکار برش از Termux برای ${cand.hookHeadline}`}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50 transition-colors"
                        >
                          <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {fetchingTermuxClipId === cand.id ? 'دریافت از Termux...' : 'دریافت Termux'}
                          </span>
                        </button>
                      )}

                      {activeYoutubeId && !mediaSource && isPass && mobileBridge?.ytdlnisEnabled !== false && onTriggerYtdlnis && (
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
