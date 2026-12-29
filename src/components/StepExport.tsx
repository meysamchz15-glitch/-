import React, { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Film,
  Globe,
  Image as ImageIcon,
  Layers,
  ListChecks,
  Lock,
  LogOut,
  MessageSquare,
  Package,
  Play,
  Share2,
  ShieldCheck,
  Sparkles,
  Trophy,
  Upload,
  UploadCloud,
  Users,
  Video,
} from 'lucide-react';
import type {
  AbVariantLabel,
  ClipCandidate,
  CoverStyleTemplate,
  EditableCoverLayerState,
  EditorSettings,
  MediaSourceInfo,
  RenderJobResult,
  YouTubeChannelInfo,
  YouTubePublishRecord,
} from '../shared/types';
import {
  buildBilingualYouTubeSeo,
  buildEditableCoverSvg,
  formatScheduledPublishIso,
  formatTimecode,
  getIranPeakWindowInfo,
  resolveClipMediaSource,
} from '../utils/clipMath';
import { isMediaSourceAllowedForCandidate } from '../utils/diagnostics';
import {
  clearInMemoryYouTubeToken,
  connectYouTubeWithGoogle,
  disconnectYouTubeAccount,
  fetchActiveChannelIfTokenExists,
  getInMemoryYouTubeToken,
  subscribeYouTubeAuthUser,
  switchYouTubeAccount,
} from '../lib/youtubeAuth';
import { BilingualSeoPanel } from './BilingualSeoPanel';

interface StepExportProps {
  candidate: ClipCandidate | null;
  allCandidates: ClipCandidate[];
  mediaSource: MediaSourceInfo | null;
  recordedSourcesByClipId?: Record<string, MediaSourceInfo>;
  settings: EditorSettings;
  onChangeSettings: (patch: Partial<EditorSettings>) => void;
  renderJob: RenderJobResult | null;
  rendering: boolean;
  renderError: string | null;
  onStartRender: () => void;
  batchJobs: RenderJobResult[];
  batchSubmitting: boolean;
  onStartBatchRender: (selectedClipIds: string[]) => void;
  generatingSocial: boolean;
  onRegenerateSocialPack: () => void;
  onLogToPortfolio: (
    platform: 'YouTube Shorts' | 'Instagram Reels' | 'TikTok',
    publishedUrl?: string,
    variantLabel?: AbVariantLabel
  ) => void;
  onUpdateJobPublish: (jobId: string, publish: YouTubePublishRecord) => void;
  autoUploadPrivateToYouTube?: boolean;
  onToggleAutoUploadPrivateToYouTube?: (nextVal: boolean) => void;
  autoUploadStatusMsg?: string | null;
  onUploadJobPrivate?: (job: RenderJobResult) => Promise<{ ok: boolean; error?: string }>;
  onBackToHunt: () => void;
}

type ExportTab = 'single' | 'batch' | 'cover';
type PublishTimingMode = 'now' | 'schedule';
type ConfirmDialogAction =
  | {
      kind: 'upload';
      job: RenderJobResult;
      privacyStatus: 'private' | 'unlisted' | 'public';
      publishAt?: string;
    }
  | {
      kind: 'privacy';
      job: RenderJobResult;
      videoId: string;
      nextPrivacy: 'private' | 'unlisted' | 'public';
    };

const COVER_PRESETS: Record<
  CoverStyleTemplate,
  { label: string; accent: string; top: string; bot: string }
> = {
  shock_amber: {
    label: 'شوک طلایی (CTR بالا)',
    accent: '#F59E0B',
    top: '#17120A',
    bot: '#090B10',
  },
  studio_dark: {
    label: 'استودیو تیره لوکس',
    accent: '#38BDF8',
    top: '#0D1626',
    bot: '#07090E',
  },
  split_neon: {
    label: 'نئون دوگانه مدرن',
    accent: '#10B981',
    top: '#091A16',
    bot: '#090B10',
  },
};

export const StepExport: React.FC<StepExportProps> = ({
  candidate,
  allCandidates,
  mediaSource,
  recordedSourcesByClipId = {},
  settings,
  onChangeSettings,
  renderJob,
  rendering,
  renderError,
  onStartRender,
  batchJobs,
  batchSubmitting,
  onStartBatchRender,
  generatingSocial,
  onRegenerateSocialPack,
  onLogToPortfolio,
  onUpdateJobPublish,
  autoUploadPrivateToYouTube = true,
  onToggleAutoUploadPrivateToYouTube,
  autoUploadStatusMsg,
  onUploadJobPrivate,
  onBackToHunt,
}) => {
  const [activeTab, setActiveTab] = useState<ExportTab>(
    batchJobs.length > 0 ? 'batch' : 'single'
  );
  useEffect(() => {
    if (batchJobs.length > 0) {
      setActiveTab('batch');
    }
  }, [batchJobs.length]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [loggedMsg, setLoggedMsg] = useState<string | null>(null);
  const [showInstagramSection, setShowInstagramSection] = useState(false);

  // Completed jobs for unified Final Review Player
  const completedJobs = useMemo(() => {
    const map = new Map<string, RenderJobResult>();
    if (renderJob && renderJob.status === 'done' && renderJob.outputUrl) {
      map.set(renderJob.jobId, renderJob);
    }
    for (const j of batchJobs) {
      if (j.status === 'done' && j.outputUrl) {
        map.set(j.jobId, j);
      }
    }
    return Array.from(map.values());
  }, [renderJob, batchJobs]);

  const [reviewJobId, setReviewJobId] = useState<string | null>(null);
  const activeReviewJob =
    completedJobs.find((j) => j.jobId === reviewJobId) ??
    completedJobs[0] ??
    null;

  useEffect(() => {
    if (completedJobs.length > 0 && !completedJobs.some((j) => j.jobId === reviewJobId)) {
      setReviewJobId(completedJobs[0].jobId);
    }
  }, [completedJobs, reviewJobId]);

  const activeReviewCandidate = useMemo(() => {
    if (activeReviewJob) {
      const found = allCandidates.find((c) => c.id === activeReviewJob.clipId);
      if (found) return found;
    }
    return candidate;
  }, [activeReviewJob, allCandidates, candidate]);

  // Persistent Google/YouTube Connection state
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [ytChannel, setYtChannel] = useState<YouTubeChannelInfo | null>(null);
  const [ytAuthLoading, setYtAuthLoading] = useState(false);
  const [ytAuthError, setYtAuthError] = useState<string | null>(null);

  // YouTube Direct Publish & Schedule state
  const [publishMode, setPublishMode] = useState<PublishTimingMode>('now');
  const [immediatePrivacy, setImmediatePrivacy] = useState<'private' | 'unlisted' | 'public'>(
    'private'
  );
  const [scheduleDate, setScheduleDate] = useState(() => {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    return tomorrow.toISOString().slice(0, 10);
  });
  const [scheduleTime, setScheduleTime] = useState('19:30');
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [postFirstComment, setPostFirstComment] = useState(true);
  const [portfolioVariant, setPortfolioVariant] = useState<AbVariantLabel | ''>('A_HOOK');
  const [seqDownloading, setSeqDownloading] = useState(false);
  const [batchUploadingPrivate, setBatchUploadingPrivate] = useState(false);
  const [batchUploadProgressText, setBatchUploadProgressText] = useState<string | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogAction | null>(null);
  const [iranPeak, setIranPeak] = useState(() => getIranPeakWindowInfo());

  const handleBatchUploadAllPrivate = async () => {
    if (!onUploadJobPrivate || batchUploadingPrivate) return;
    if (!getInMemoryYouTubeToken()) {
      setPublishError('ابتدا دکمه «اتصال به کانال یوتیوب» را بزنید تا آپلود خصوصی انجام شود.');
      return;
    }
    const pending = completedJobs.filter((j) => !j.youtubePublish);
    if (pending.length === 0) return;
    setBatchUploadingPrivate(true);
    setPublishError(null);
    let okCount = 0;
    for (let i = 0; i < pending.length; i++) {
      setBatchUploadProgressText(`آپلود خصوصی ${i + 1} از ${pending.length}...`);
      const res = await onUploadJobPrivate(pending[i]);
      if (res.ok) okCount += 1;
    }
    setBatchUploadProgressText(
      okCount === pending.length
        ? `${okCount} شورتس با موفقیت به‌صورت خصوصی در یوتیوب ذخیره شد!`
        : `${okCount} از ${pending.length} شورتس آپلود شد.`
    );
    setBatchUploadingPrivate(false);
  };

  const batchZipDownloadUrl = useMemo(() => {
    const names = completedJobs
      .flatMap((j) => [j.outputUrl, j.coverUrl])
      .filter((u): u is string => Boolean(u))
      .map((u) => u.split('/').pop()?.split('?')[0] || '')
      .filter(Boolean);
    if (names.length === 0) return null;
    return `/api/exports/bundle?files=${encodeURIComponent(names.join(','))}`;
  }, [completedJobs]);

  const handleSequentialDownloadAllMp4 = () => {
    if (completedJobs.length === 0 || seqDownloading) return;
    setSeqDownloading(true);
    completedJobs.forEach((job, idx) => {
      if (!job.outputUrl) return;
      setTimeout(() => {
        const a = document.createElement('a');
        a.href = `${job.outputUrl}?download=1`;
        a.download = `${job.jobId}_9x16.mp4`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        if (idx === completedJobs.length - 1) {
          setSeqDownloading(false);
        }
      }, idx * 450);
    });
  };

  useEffect(() => {
    const timer = setInterval(() => {
      setIranPeak(getIranPeakWindowInfo());
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeYouTubeAuthUser((user) => {
      setFirebaseUser(user);
      if (!user) {
        setYtChannel(null);
      } else if (getInMemoryYouTubeToken()) {
        void fetchActiveChannelIfTokenExists().then((ch) => {
          if (ch) setYtChannel(ch);
        });
      }
    });
    return () => unsubscribe();
  }, []);

  const passCandidates = useMemo(
    () => allCandidates.filter((c) => c.scores.verdict === 'PASS'),
    [allCandidates]
  );

  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>(() =>
    passCandidates.slice(0, 4).map((c) => c.id)
  );
  useEffect(() => {
    if (passCandidates.length > 0 && selectedBatchIds.length === 0) {
      setSelectedBatchIds(passCandidates.slice(0, 4).map((c) => c.id));
    }
  }, [passCandidates, selectedBatchIds.length]);

  const [coverLayers, setCoverLayers] = useState<EditableCoverLayerState>(() => ({
    template: 'shock_amber',
    headline:
      candidate?.instagramPack?.coverTitle ||
      candidate?.hookHeadline ||
      'راز تصمیم‌گیری در ۹۰ ثانیه',
    subBadge: 'نکته کلیدی سهیل اقتصادی',
    handle: settings.watermarkHandle || '@soheil_eghtesadi',
    accentColor: '#F59E0B',
    bgTopColor: '#17120A',
    bgBottomColor: '#090B10',
    headlineSize: 64,
    headlineOffsetY: 0,
    badgeOffsetY: 0,
    showPortraitFrame: true,
  }));
  const [aiCoverLoading, setAiCoverLoading] = useState(false);
  const [pngCoverLoading, setPngCoverLoading] = useState(false);
  const [generatedCoverUrl, setGeneratedCoverUrl] = useState<string | null>(null);
  const [coverError, setCoverError] = useState<string | null>(null);

  const [aiThumbLoading, setAiThumbLoading] = useState(false);
  const [aiThumbUrl, setAiThumbUrl] = useState<string | null>(null);
  const [aiThumbPrompt, setAiThumbPrompt] = useState<string | null>(null);
  const [aiThumbWarning, setAiThumbWarning] = useState<string | null>(null);
  const [aiThumbMeta, setAiThumbMeta] = useState<{ usedAi: boolean; modelUsed: string; frameSec: number } | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const liveCoverSvg = useMemo(() => buildEditableCoverSvg(coverLayers), [coverLayers]);

  if (!candidate) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#131720] p-12 text-center space-y-4">
        <p className="text-base font-bold text-slate-200">
          ابتدا یک کلیپ را از شکارچی اپیزود انتخاب کنید
        </p>
        <button
          type="button"
          onClick={onBackToHunt}
          className="min-h-[44px] rounded-lg bg-amber-500 px-5 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400"
        >
          رفتن به شکار اپیزود
        </button>
      </div>
    );
  }

  const seoCandidate = activeReviewCandidate || candidate;
  const ytTitle =
    seoCandidate.youtubeSeo?.title || `${seoCandidate.hookHeadline} | سهیل اقتصادی #Shorts`;
  const ytHashtags = (
    seoCandidate.youtubeSeo?.hashtags || [
      '#Shorts',
      '#سهیل_اقتصادی',
      '#پادکست_فارسی',
      '#توسعه_فردی',
    ]
  ).join(' ');
  const ytDescription = (
    seoCandidate.youtubeSeo?.description ||
    `${seoCandidate.hookHeadline}\n\n${seoCandidate.reasonSummary}`
  ).trim();
  const descriptionHasHashtags = ytDescription.includes('#');
  const ytAudience =
    seoCandidate.youtubeSeo?.targetAudience ||
    'جوانان، کارآفرینان و علاقه‌مندان به مهارت‌های زندگی و بیزینس (۱۸ تا ۴۵ سال)';
  const ytComment =
    seoCandidate.youtubeSeo?.pinnedComment ||
    'نظر شما درباره این صحبت سهیل اقتصادی چیه؟ تو کامنت بنویسید 👇';
  const ytTags = (
    seoCandidate.youtubeSeo?.tags || [
      'سهیل اقتصادی',
      'پادکست فارسی',
      'توسعه فردی',
      'موفقیت',
      'Shorts',
    ]
  );

  const igCaption =
    seoCandidate.instagramPack?.caption ||
    `${seoCandidate.hookHeadline}\n\nاین تیکه از صحبت‌های سهیل اقتصادی ارزش چند بار شنیدن داره.`;
  const igHashtags = (
    seoCandidate.instagramPack?.hashtags || [
      '#سهیل_اقتصادی',
      '#پادکست_فارسی',
      '#موفقیت',
      '#ریلز',
    ]
  ).join(' ');

  const copyText = (key: string, value: string) => {
    void navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const toggleBatchClip = (id: string) => {
    setSelectedBatchIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleConnectYouTube = async (forceConsent = false) => {
    setYtAuthLoading(true);
    setYtAuthError(null);
    try {
      const { user, channel } = await connectYouTubeWithGoogle(forceConsent);
      setFirebaseUser(user);
      setYtChannel(channel);
    } catch (err) {
      setYtAuthError(
        err instanceof Error ? err.message : 'اتصال به حساب گوگل ناموفق بود.'
      );
    } finally {
      setYtAuthLoading(false);
    }
  };

  const handleDisconnectYouTube = async () => {
    await disconnectYouTubeAccount();
    setFirebaseUser(null);
    setYtChannel(null);
  };

  const handleSwitchYouTubeAccount = async () => {
    setYtAuthLoading(true);
    setYtAuthError(null);
    try {
      const { user, channel } = await switchYouTubeAccount();
      setFirebaseUser(user);
      setYtChannel(channel);
    } catch (err) {
      setYtAuthError(
        err instanceof Error ? err.message : 'تغییر حساب گوگل ناموفق بود.'
      );
    } finally {
      setYtAuthLoading(false);
    }
  };

  const openPublishConfirmation = (job: RenderJobResult) => {
    setPublishError(null);
    if (!getInMemoryYouTubeToken()) {
      setPublishError('ابتدا دکمه اتصال به کانال یوتیوب را بزنید تا مجوز آپلود صادر شود.');
      return;
    }

    if (publishMode === 'schedule') {
      const check = formatScheduledPublishIso(scheduleDate, scheduleTime);
      if (!check.ok) {
        setPublishError(check.error);
        return;
      }
      setConfirmDialog({
        kind: 'upload',
        job,
        privacyStatus: 'private',
        publishAt: check.isoUtc,
      });
    } else {
      setConfirmDialog({
        kind: 'upload',
        job,
        privacyStatus: immediatePrivacy,
      });
    }
  };

  const executeConfirmedYouTubeAction = async () => {
    if (!confirmDialog) return;
    const token = getInMemoryYouTubeToken();
    if (!token) {
      setConfirmDialog(null);
      setPublishError('نشست گوگل منقضی شده است؛ لطفاً دوباره متصل شوید.');
      return;
    }

    setPublishing(true);
    setPublishError(null);
    try {
      if (confirmDialog.kind === 'upload') {
        const bilingualPack = seoCandidate ? buildBilingualYouTubeSeo(seoCandidate) : null;
        const combinedCommentText = bilingualPack
          ? [bilingualPack.pinnedComment, bilingualPack.pinnedCommentEn]
              .filter(Boolean)
              .join('\n\n')
          : ytComment;
        const res = await fetch('/api/youtube/publish', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            jobId: confirmDialog.job.jobId,
            outputUrl: confirmDialog.job.outputUrl,
            coverUrl: confirmDialog.job.coverUrl,
            title: bilingualPack ? bilingualPack.bilingualCombinedTitle : ytTitle,
            description: bilingualPack
              ? bilingualPack.bilingualCombinedDescription
              : `${ytDescription}\n\n${ytHashtags}`,
            tags: bilingualPack ? bilingualPack.allTags : ytTags,
            categoryId: seoCandidate.youtubeSeo?.categoryId || '22',
            madeForKids: false,
            privacyStatus: confirmDialog.privacyStatus,
            publishAt: confirmDialog.publishAt,
            postFirstComment,
            firstCommentText: postFirstComment ? combinedCommentText : undefined,
          }),
        });
        const data = await res.json();
        if (res.status === 401) {
          clearInMemoryYouTubeToken();
          setYtChannel(null);
          throw new Error(data.error || 'مجوز گوگل منقضی شده؛ دوباره متصل شوید.');
        }
        if (!res.ok || !data.publish) {
          throw new Error(data.error || 'ارسال ویدیو به یوتیوب ناموفق بود.');
        }
        const record = data.publish as YouTubePublishRecord;
        onUpdateJobPublish(confirmDialog.job.jobId, record);
        onLogToPortfolio(
          'YouTube Shorts',
          record.url,
          settings.flashForwardHook ? 'A_HOOK' : 'B_ORIGINAL'
        );
      } else {
        const res = await fetch('/api/youtube/privacy', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            jobId: confirmDialog.job.jobId,
            videoId: confirmDialog.videoId,
            privacyStatus: confirmDialog.nextPrivacy,
          }),
        });
        const data = await res.json();
        if (res.status === 401) {
          clearInMemoryYouTubeToken();
          setYtChannel(null);
          throw new Error(data.error || 'مجوز گوگل منقضی شده؛ دوباره متصل شوید.');
        }
        if (!res.ok || !data.status) {
          throw new Error(data.error || 'تغییر وضعیت ویدیو ناموفق بود.');
        }
        if (confirmDialog.job.youtubePublish) {
          onUpdateJobPublish(confirmDialog.job.jobId, {
            ...confirmDialog.job.youtubePublish,
            privacyStatus: data.status.privacyStatus,
            publishAt: data.status.publishAt,
          });
        }
      }
      setConfirmDialog(null);
    } catch (err) {
      setPublishError(
        err instanceof Error ? err.message : 'عملیات یوتیوب با خطا مواجه شد.'
      );
      setConfirmDialog(null);
    } finally {
      setPublishing(false);
    }
  };

  const applyCoverTemplate = (tpl: CoverStyleTemplate) => {
    const p = COVER_PRESETS[tpl];
    setCoverLayers((prev) => ({
      ...prev,
      template: tpl,
      accentColor: p.accent,
      bgTopColor: p.top,
      bgBottomColor: p.bot,
    }));
  };

  const handleSuggestCoverWithGemini = async () => {
    setAiCoverLoading(true);
    setCoverError(null);
    try {
      const res = await fetch('/api/cover/ai-layers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hookHeadline: candidate.hookHeadline,
          category: candidate.category,
          transcript: candidate.transcriptPreview,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.design) {
        throw new Error(data.error || 'تولید طرح کاور با جیمینای انجام نشد.');
      }
      setCoverLayers((prev) => ({
        ...prev,
        headline: data.design.headline || prev.headline,
        subBadge: data.design.subBadge || prev.subBadge,
        accentColor: data.design.accentColor || prev.accentColor,
      }));
    } catch (err) {
      setCoverError(
        err instanceof Error ? err.message : 'خطا در پیشنهاد طرح کاور.'
      );
    } finally {
      setAiCoverLoading(false);
    }
  };

  const handleRenderCoverPng = async () => {
    setPngCoverLoading(true);
    setCoverError(null);
    try {
      const res = await fetch('/api/cover/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceId:
            resolveClipMediaSource(
              candidate.id,
              recordedSourcesByClipId,
              mediaSource?.sourceId
            ) || undefined,
          sampleTimeSec: Math.min(candidate.endSec - 1, candidate.startSec + 3),
          hookHeadline: coverLayers.headline,
          subBadge: coverLayers.subBadge,
          watermarkHandle: coverLayers.handle,
          template: coverLayers.template,
          customSvgOverride: liveCoverSvg,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.coverUrl) {
        throw new Error(data.error || 'ساخت فایل PNG کاور انجام نشد.');
      }
      setGeneratedCoverUrl(data.coverUrl);
    } catch (err) {
      setCoverError(
        err instanceof Error ? err.message : 'خطا در رندر فایل PNG کاور.'
      );
    } finally {
      setPngCoverLoading(false);
    }
  };

  const handleDownloadSvgForFigma = () => {
    const blob = new Blob([liveCoverSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `soheil_cover_${candidate.id}.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleGenerateAiThumbnail = async () => {
    setAiThumbLoading(true);
    setCoverError(null);
    setAiThumbWarning(null);
    try {
      const resolvedSrc =
        resolveClipMediaSource(
          candidate.id,
          recordedSourcesByClipId,
          mediaSource?.sourceId
        ) || undefined;
      const res = await fetch('/api/cover/ai-thumbnail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceId: resolvedSrc,
          startSec: candidate.startSec,
          endSec: candidate.endSec,
          hookTitleFa: coverLayers.headline || candidate.hookHeadline,
          clipTopic: `${candidate.category || 'finance'} — ${candidate.reasonSummary || candidate.hookHeadline}`,
          subBadge: coverLayers.subBadge,
          watermarkHandle: coverLayers.handle,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.thumbnailUrl) {
        throw new Error(data.error || 'تولید تامبنیل هوش مصنوعی انجام نشد.');
      }
      setAiThumbUrl(data.thumbnailUrl);
      setAiThumbPrompt(data.prompt || null);
      setAiThumbWarning(data.warning || null);
      setAiThumbMeta({
        usedAi: Boolean(data.usedAi),
        modelUsed: String(data.modelUsed || ''),
        frameSec: Number(data.speakerFrameTimeSec || 0),
      });
      setGeneratedCoverUrl(data.thumbnailUrl);
    } catch (err) {
      setCoverError(
        err instanceof Error ? err.message : 'خطا در تولید تامبنیل هوش مصنوعی.'
      );
    } finally {
      setAiThumbLoading(false);
    }
  };

  const handleCopyAiPrompt = async () => {
    if (!aiThumbPrompt) return;
    try {
      await navigator.clipboard.writeText(aiThumbPrompt);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 1800);
    } catch {
      // Clipboard fallback ignored safely
    }
  };

  const activeSourceReady =
    Boolean(
      resolveClipMediaSource(
        candidate.id,
        recordedSourcesByClipId,
        mediaSource?.sourceId
      )
    ) &&
    isMediaSourceAllowedForCandidate({
      candidate,
      mediaSource,
      recordedSourcesByClipId,
    });
  const anyBatchSourceReady = selectedBatchIds.some((id) => {
    const itemCand = allCandidates.find((c) => c.id === id);
    return (
      Boolean(
        resolveClipMediaSource(id, recordedSourcesByClipId, mediaSource?.sourceId)
      ) &&
      isMediaSourceAllowedForCandidate({
        candidate: itemCand,
        mediaSource,
        recordedSourcesByClipId,
      })
    );
  });

  return (
    <div className="space-y-6 studio-enter">
      {/* Header */}
      <div className="flex flex-col gap-2 border-b border-white/[0.08] pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-100">
            رندر ۹:۱۶، بازبینی نهایی و انتشار مستقیم یوتیوب شورتس
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="font-semibold text-slate-200">{seoCandidate.hookHeadline}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-num">
              {formatTimecode(seoCandidate.startSec)} تا {formatTimecode(seoCandidate.endSec)}
            </span>
          </div>
        </div>
      </div>

      {/* Main 2-Column Decluttered Layout */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Column 1: Render Engine + Final Review Player + YouTube Direct Publish */}
        <div className="lg:col-span-7 space-y-6">
          {/* Render Controls Box */}
          <section className="studio-card p-5 space-y-4">
            <div
              role="tablist"
              aria-label="ابزارهای خروجی و کاور"
              className="grid grid-cols-3 gap-1.5 rounded-lg border border-slate-800 bg-[#0B0D12] p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'single'}
                onClick={() => setActiveTab('single')}
                className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-md px-2 text-xs font-bold transition-colors ${
                  activeTab === 'single'
                    ? 'bg-slate-800 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Film className="h-3.5 w-3.5" aria-hidden="true" />
                <span>رندر تکی MP4</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'batch'}
                onClick={() => setActiveTab('batch')}
                className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-md px-2 text-xs font-bold transition-colors ${
                  activeTab === 'batch'
                    ? 'bg-slate-800 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
                <span>صف رندر گروهی ({batchJobs.length})</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'cover'}
                onClick={() => setActiveTab('cover')}
                className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-md px-2 text-xs font-bold transition-colors ${
                  activeTab === 'cover'
                    ? 'bg-slate-800 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                <span>ویرایش کاور SVG</span>
              </button>
            </div>

            {activeTab === 'single' && (
              <div className="space-y-4">
                {!activeSourceReady && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-200">
                    برای رندر فایل MP4 با صدای واقعی سهیل، فایل اپیزود را آپلود کنید یا از پنجره «ضبط از پخش‌کننده» در مرحله شکار استفاده کنید.
                  </div>
                )}

                <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#0B0D12] px-4 py-3 cursor-pointer">
                  <div>
                    <div className="text-xs font-bold text-slate-100">
                      تولید هم‌زمان نسخه تست A/B Hook
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      علاوه بر کلیپ اصلی، یک نسخه جایگزین بدون پرش قلاب نیز می‌سازد
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.exportAbVariant}
                    onChange={(e) =>
                      onChangeSettings({ exportAbVariant: e.target.checked })
                    }
                    className="h-4 w-4 accent-amber-500"
                  />
                </label>

                <button
                  type="button"
                  onClick={onStartRender}
                  disabled={rendering || !activeSourceReady}
                  data-testid="start-ffmpeg-render-btn"
                  className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-lg bg-amber-500 px-5 py-3 text-sm font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-45 transition-colors"
                >
                  <Play className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {rendering
                      ? 'در حال رندر واقعی FFmpeg...'
                      : 'رندر MP4 عمودی ۹:۱۶ با کاور اختصاصی'}
                  </span>
                </button>

                {renderError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200"
                  >
                    {renderError}
                  </div>
                )}

                {renderJob && renderJob.status !== 'done' && (
                  <div className="space-y-1.5 border-t border-slate-800/80 pt-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-200">{renderJob.message}</span>
                      <span className="font-mono-num font-bold text-amber-300">
                        {renderJob.progress}%
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${
                          renderJob.status === 'error' ? 'bg-rose-500' : 'bg-amber-400'
                        }`}
                        style={{ width: `${renderJob.progress}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'batch' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-200">
                    صف رندر خودکار کلیپ‌های تاییدشده:
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedBatchIds(
                        selectedBatchIds.length === passCandidates.length
                          ? []
                          : passCandidates.map((c) => c.id)
                      )
                    }
                    className="text-xs font-semibold text-amber-300 hover:underline"
                  >
                    {selectedBatchIds.length === passCandidates.length
                      ? 'لغو انتخاب همه'
                      : 'انتخاب همه'}
                  </button>
                </div>

                {passCandidates.length === 0 ? (
                  <p className="rounded-lg border border-slate-800 bg-[#0B0D12] p-4 text-xs text-slate-400">
                    کلیپ تاییدشده‌ای یافت نشد.
                  </p>
                ) : (
                  <div className="max-h-[210px] space-y-2 overflow-y-auto pl-1">
                    {passCandidates.map((item) => {
                      const checked = selectedBatchIds.includes(item.id);
                      const hasOwnRec = Boolean(recordedSourcesByClipId[item.id]);
                      return (
                        <label
                          key={item.id}
                          className={`flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 cursor-pointer transition-colors ${
                            checked
                              ? 'border-amber-500/60 bg-amber-500/10'
                              : 'border-slate-800 bg-[#0B0D12]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleBatchClip(item.id)}
                              className="h-4 w-4 accent-amber-500 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-slate-100 truncate">
                                {item.hookHeadline}
                              </div>
                              <div className="text-[11px] font-mono-num text-slate-400">
                                {formatTimecode(item.startSec)} – {formatTimecode(item.endSec)}
                                {hasOwnRec ? ' · ضبط اختصاصی آماده' : ''}
                              </div>
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}

                <button
                  type="button"
                  data-testid="start-batch-render-btn"
                  disabled={
                    batchSubmitting ||
                    !anyBatchSourceReady ||
                    selectedBatchIds.length === 0
                  }
                  onClick={() => onStartBatchRender(selectedBatchIds)}
                  className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-45 transition-colors"
                >
                  <ListChecks className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {batchSubmitting
                      ? 'در حال ارسال به صف...'
                      : `شروع رندر هم‌زمان ${selectedBatchIds.length} شورتس`}
                  </span>
                </button>

                {batchJobs.some((j) => j.status !== 'done') && (
                  <div className="space-y-2 border-t border-slate-800/80 pt-3">
                    {batchJobs
                      .filter((j) => j.status !== 'done')
                      .map((job) => (
                        <div
                          key={job.jobId}
                          data-testid={`batch-job-${job.clipId}`}
                          className="rounded-lg border border-slate-800 bg-[#0B0D12] p-3 space-y-1.5"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-slate-100 truncate">
                              {job.clipTitle || job.clipId}
                            </span>
                            <span className="font-mono-num text-amber-300">
                              {job.progress}%
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full ${
                                job.status === 'error' ? 'bg-rose-500' : 'bg-amber-400'
                              }`}
                              style={{ width: `${job.progress}%` }}
                            />
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'cover' && (
              <div className="space-y-4">
                {/* AI Real-Face Clickbait Thumbnail Studio (Nano Banana) */}
                <div
                  data-testid="ai-thumbnail-panel"
                  className="rounded-xl border border-emerald-500/35 bg-gradient-to-b from-emerald-950/35 to-[#0B0D12] p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="text-xs font-extrabold text-emerald-300 flex items-center gap-1.5">
                        <Sparkles className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                        <span>تامبنیل کلیک‌بیت ۹:۱۶ با چهره واقعی (Nano Banana)</span>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        استخراج بهترین فریم گوینده (۲۵٪ / ۵۰٪ / ۷۵٪)، نورپردازی زمردی/طلایی و تایپوگرافی فوق‌ضخیم فارسی
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="generate-ai-thumbnail-btn"
                      onClick={handleGenerateAiThumbnail}
                      disabled={aiThumbLoading}
                      className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 text-xs font-extrabold text-slate-950 hover:bg-emerald-400 disabled:opacity-50 transition-colors"
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {aiThumbLoading ? 'در حال ساخت تامبنیل...' : 'ساخت تامبنیل هوش مصنوعی'}
                      </span>
                    </button>
                  </div>

                  {/* Optional 0.2s lead cover frame injection toggle */}
                  <label
                    data-testid="prepend-cover-frame-toggle"
                    className="flex items-start gap-2.5 rounded-lg border border-slate-800 bg-[#080B11] px-3 py-2.5 cursor-pointer hover:border-amber-500/40 transition-colors"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(settings.prependCoverFrame02s)}
                      onChange={(e) =>
                        onChangeSettings({ prependCoverFrame02s: e.target.checked })
                      }
                      className="mt-0.5 h-4 w-4 accent-amber-500 shrink-0"
                    />
                    <div className="space-y-0.5">
                      <span className="block text-xs font-bold text-slate-100">
                        تزریق کاور تامبنیل در فریم اول ویدیو (برای انتخاب کاور در موبایل یوتیوب)
                      </span>
                      <span className="block text-[10px] text-slate-400">
                        هنگام رندر نهایی، یک فریم ۰.۲ ثانیه‌ای از کاور ۹:۱۶ به ابتدای فایل MP4 اضافه می‌شود تا در اپ یوتیوب به‌راحتی انتخاب شود.
                      </span>
                    </div>
                  </label>

                  {aiThumbWarning && (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-950/25 p-2.5 text-[11px] text-amber-200">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-400" aria-hidden="true" />
                      <span>{aiThumbWarning}</span>
                    </div>
                  )}

                  {(aiThumbUrl || aiThumbPrompt) && (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-12 items-start pt-1">
                      {aiThumbUrl && (
                        <div className="sm:col-span-5 space-y-2">
                          <img
                            src={aiThumbUrl}
                            alt="تامبنیل ۹:۱۶ هوش مصنوعی"
                            data-testid="ai-thumbnail-preview-img"
                            className="mx-auto aspect-[9/16] w-full max-w-[200px] rounded-xl border border-emerald-500/50 object-cover shadow-2xl"
                          />
                          <a
                            href={`${aiThumbUrl}?download=1`}
                            download
                            data-testid="download-ai-thumbnail-btn"
                            className="mx-auto max-w-[200px] flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 text-xs font-extrabold text-slate-950 hover:bg-emerald-400"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>دانلود تامبنیل ۹:۱۶ (PNG)</span>
                          </a>
                          {aiThumbMeta && (
                            <p className="text-center text-[10px] text-slate-400 font-mono-num">
                              {aiThumbMeta.usedAi
                                ? `AI: ${aiThumbMeta.modelUsed}`
                                : 'Studio Grade Fallback'}
                              {aiThumbMeta.frameSec > 0 ? ` · ${formatTimecode(aiThumbMeta.frameSec)}` : ''}
                            </p>
                          )}
                        </div>
                      )}

                      {aiThumbPrompt && (
                        <div className={`${aiThumbUrl ? 'sm:col-span-7' : 'sm:col-span-12'} space-y-1.5`}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-slate-300">
                              پرامپت آماده کلیک‌بیت (قابل کپی)
                            </span>
                            <button
                              type="button"
                              onClick={handleCopyAiPrompt}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-[10px] font-bold text-slate-200 hover:bg-slate-700"
                            >
                              {copiedPrompt ? (
                                <>
                                  <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                                  <span>کپی شد</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" aria-hidden="true" />
                                  <span>کپی پرامپت</span>
                                </>
                              )}
                            </button>
                          </div>
                          <pre
                            dir="ltr"
                            className="max-h-[180px] overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-slate-800 bg-[#06090F] p-2.5 text-[10px] leading-relaxed font-mono-num text-slate-300"
                          >
                            {aiThumbPrompt}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-xs font-bold text-slate-200">
                    سفارشی‌سازی کاور اختصاصی ۹:۱۶ (لایه‌باز SVG / PNG)
                  </span>
                  <button
                    type="button"
                    onClick={handleSuggestCoverWithGemini}
                    disabled={aiCoverLoading}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-1 text-xs font-bold text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{aiCoverLoading ? 'در حال طراحی...' : 'پیشنهاد جیمینای'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-5 sm:grid-cols-12 items-start">
                  <div className="sm:col-span-5 space-y-2">
                    <div
                      data-testid="editable-svg-cover-preview"
                      className="mx-auto aspect-[9/16] max-w-[210px] overflow-hidden rounded-xl border border-slate-700 bg-black shadow-lg"
                      dangerouslySetInnerHTML={{ __html: liveCoverSvg }}
                    />
                    {generatedCoverUrl && (
                      <a
                        href={`${generatedCoverUrl}?download=1`}
                        download
                        className="mx-auto max-w-[210px] flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-emerald-400"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>دانلود کاور PNG</span>
                      </a>
                    )}
                  </div>

                  <div className="sm:col-span-7 space-y-3">
                    <div className="grid grid-cols-3 gap-1.5">
                      {(Object.keys(COVER_PRESETS) as CoverStyleTemplate[]).map((tpl) => (
                        <button
                          key={tpl}
                          type="button"
                          onClick={() => applyCoverTemplate(tpl)}
                          className={`min-h-[34px] rounded-lg border px-2 py-1 text-[11px] font-bold ${
                            coverLayers.template === tpl
                              ? 'border-amber-400 bg-amber-500/15 text-amber-300'
                              : 'border-slate-800 bg-[#0B0D12] text-slate-300'
                          }`}
                        >
                          {COVER_PRESETS[tpl].label}
                        </button>
                      ))}
                    </div>

                    <label className="block space-y-1 text-xs">
                      <span className="text-slate-300">تیتر کاور</span>
                      <input
                        type="text"
                        value={coverLayers.headline}
                        onChange={(e) =>
                          setCoverLayers((p) => ({ ...p, headline: e.target.value }))
                        }
                        className="min-h-[38px] w-full rounded-lg border border-slate-700 bg-[#0B0D12] px-3 text-xs font-bold text-slate-100"
                      />
                    </label>

                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="block space-y-1 text-xs">
                        <span className="text-slate-300">بج بالایی</span>
                        <input
                          type="text"
                          value={coverLayers.subBadge}
                          onChange={(e) =>
                            setCoverLayers((p) => ({ ...p, subBadge: e.target.value }))
                          }
                          className="min-h-[36px] w-full rounded-lg border border-slate-700 bg-[#0B0D12] px-3 text-xs text-slate-100"
                        />
                      </label>
                      <label className="block space-y-1 text-xs">
                        <span className="text-slate-300">رنگ تاکید</span>
                        <input
                          type="color"
                          value={coverLayers.accentColor}
                          onChange={(e) =>
                            setCoverLayers((p) => ({ ...p, accentColor: e.target.value }))
                          }
                          className="h-[36px] w-full rounded-lg border border-slate-700 bg-[#0B0D12] p-1 cursor-pointer"
                        />
                      </label>
                    </div>

                    {coverError && (
                      <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-2.5 text-xs text-rose-200">
                        {coverError}
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 pt-1">
                      <button
                        type="button"
                        onClick={handleDownloadSvgForFigma}
                        className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs font-bold text-slate-100 hover:bg-slate-700"
                      >
                        <Layers className="h-4 w-4" aria-hidden="true" />
                        <span>دانلود SVG فیگما</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleRenderCoverPng}
                        disabled={pngCoverLoading}
                        className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                      >
                        <ImageIcon className="h-4 w-4" aria-hidden="true" />
                        <span>{pngCoverLoading ? 'در حال رندر...' : 'رندر کاور PNG'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Final Full Review Player & Rendered Video Cards with Paired Thumbnails */}
          {completedJobs.length > 0 && activeReviewJob && (
            <section
              data-testid="final-review-player-section"
              className="rounded-xl border border-emerald-500/35 bg-[#131720] p-5 space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-extrabold text-slate-100">
                    بازبینی نهایی با صدا و انتشار مستقیم یوتیوب شورتس
                  </h2>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    ویدیوی نهایی را کامل تماشا کنید؛ کاور اختصاصی داخل فایل MP4 نیز تعبیه شده است.
                  </p>
                </div>
                <span className="shrink-0 whitespace-nowrap rounded-md bg-emerald-500/15 border border-emerald-500/40 px-2.5 py-1 text-[11px] font-bold text-emerald-300">
                  {completedJobs.length} ویدیو آماده
                </span>
              </div>

              {/* Auto Private YouTube Backup & 1-Tap Upload All Bar */}
              <div
                data-testid="auto-private-yt-bar"
                className="rounded-xl border border-rose-500/35 bg-[#0B0D12] p-3.5 space-y-2.5"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <label className="flex items-start gap-2.5 cursor-pointer text-xs">
                    <input
                      type="checkbox"
                      data-testid="auto-upload-private-yt-toggle"
                      checked={autoUploadPrivateToYouTube}
                      onChange={(e) => onToggleAutoUploadPrivateToYouTube?.(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-rose-500 shrink-0"
                    />
                    <span className="space-y-0.5">
                      <span className="block font-extrabold text-slate-100">
                        آپلود خودکار و خصوصی همه شورتس‌ها در یوتیوب بلافاصله بعد از رندر
                      </span>
                      <span className="block text-[11px] text-slate-400">
                        با سئوی زنده دوزبانه به‌صورت Private ذخیره می‌شود تا در صورت رفرش یا بستن اپ هیچ ویدیویی پاک نشود.
                      </span>
                    </span>
                  </label>
                  {onUploadJobPrivate && completedJobs.some((j) => !j.youtubePublish) && (
                    <button
                      type="button"
                      data-testid="batch-upload-private-yt-btn"
                      disabled={batchUploadingPrivate}
                      onClick={() => void handleBatchUploadAllPrivate()}
                      className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3.5 text-xs font-extrabold text-white hover:bg-rose-500 disabled:opacity-50"
                    >
                      <UploadCloud className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {batchUploadingPrivate
                          ? batchUploadProgressText || 'در حال آپلود...'
                          : `آپلود خصوصی همه (${completedJobs.filter((j) => !j.youtubePublish).length})`}
                      </span>
                    </button>
                  )}
                </div>
                {(autoUploadStatusMsg || batchUploadProgressText) && (
                  <p className="text-[11px] font-semibold text-emerald-300">
                    {batchUploadProgressText || autoUploadStatusMsg}
                  </p>
                )}
              </div>

              {/* 1-Tap Batch Download All Ready Shorts Bar */}
              <div
                data-testid="batch-download-all-bar"
                className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-emerald-500/30 bg-[#0B0D12] p-3"
              >
                <div className="text-xs font-bold text-slate-200">
                  دانلود سریع همه خروجی‌های آماده ({completedJobs.length} شورتس + کاور)
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {batchZipDownloadUrl && (
                    <a
                      href={batchZipDownloadUrl}
                      download="soheil_shorts_bundle.zip"
                      data-testid="batch-download-zip-btn"
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-black text-slate-950 hover:bg-emerald-400 transition-colors"
                    >
                      <Package className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>دانلود یکجای همه (ZIP)</span>
                    </a>
                  )}
                  <button
                    type="button"
                    data-testid="batch-download-mp4-btn"
                    disabled={seqDownloading}
                    onClick={handleSequentialDownloadAllMp4}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {seqDownloading ? 'در حال شروع دانلودها...' : 'دانلود ترتیبی همه MP4ها'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Video List Selector with Paired Thumbnail */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {completedJobs.map((job) => {
                  const selected = job.jobId === activeReviewJob.jobId;
                  return (
                    <button
                      key={job.jobId}
                      type="button"
                      onClick={() => setReviewJobId(job.jobId)}
                      className={`flex items-center gap-3 rounded-xl border p-2.5 text-right transition-colors ${
                        selected
                          ? 'border-amber-400 bg-amber-500/10'
                          : 'border-slate-800 bg-[#0B0D12] hover:border-slate-700'
                      }`}
                    >
                      {job.coverUrl ? (
                        <img
                          src={job.coverUrl}
                          alt={job.clipTitle || 'کاور شورتس'}
                          className="h-16 w-9 shrink-0 rounded-md object-cover border border-slate-700 bg-black"
                        />
                      ) : (
                        <div className="h-16 w-9 shrink-0 rounded-md bg-slate-900 border border-slate-800 flex items-center justify-center">
                          <Film className="h-4 w-4 text-slate-500" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-xs font-bold text-slate-100 line-clamp-1">
                          {job.clipTitle || job.clipId}
                        </div>
                        <div className="flex items-center gap-2 text-[10px] font-mono-num text-slate-400">
                          <span>{job.finalDurationSec?.toFixed(1) || '--'}s</span>
                          {job.youtubePublish && (
                            <span className="text-emerald-400 font-sans font-bold">
                              · آپلودشده ({job.youtubePublish.privacyStatus})
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Dedicated Full Review Video Player + Thumbnail + Download */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 items-start border-t border-slate-800/80 pt-4">
                <div className="sm:col-span-6 space-y-2">
                  <div className="mx-auto max-w-[250px] overflow-hidden rounded-xl border border-slate-700 bg-black shadow-xl">
                    <video
                      key={activeReviewJob.outputUrl}
                      src={activeReviewJob.outputUrl}
                      poster={activeReviewJob.coverUrl}
                      controls
                      playsInline
                      className="aspect-[9/16] w-full"
                    />
                  </div>
                </div>

                <div className="sm:col-span-6 space-y-3">
                  {activeReviewJob.coverUrl && (
                    <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-[#0B0D12] p-2.5">
                      <img
                        src={activeReviewJob.coverUrl}
                        alt="کاور متصل به ویدیو"
                        className="h-20 w-12 rounded-md object-cover border border-slate-700"
                      />
                      <div className="text-xs space-y-1">
                        <div className="font-bold text-slate-100">کاور و تامبنیل متصل</div>
                        <p className="text-[11px] text-slate-400">
                          به‌صورت خودکار داخل فایل MP4 قرار گرفت و همراه آپلود یوتیوب ارسال می‌شود.
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-2">
                    <a
                      href={`${activeReviewJob.outputUrl}?download=1`}
                      download
                      className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-emerald-400 transition-colors"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      <span>دانلود MP4 نهایی (با کاور تعبیه‌شده)</span>
                    </a>
                    {activeReviewJob.coverUrl && (
                      <a
                        href={`${activeReviewJob.coverUrl}?download=1`}
                        download
                        className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-bold text-slate-100 hover:bg-slate-700"
                      >
                        <ImageIcon className="h-4 w-4" aria-hidden="true" />
                        <span>دانلود جداگانه کاور PNG</span>
                      </a>
                    )}
                    {activeReviewJob.abOutputUrl && (
                      <a
                        href={`${activeReviewJob.abOutputUrl}?download=1`}
                        download
                        className="inline-flex min-h-[38px] items-center justify-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-bold text-amber-300 hover:bg-amber-500/20"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>دانلود نسخه A/B Hook</span>
                      </a>
                    )}
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* One-Time Persistent YouTube Channel Connection & Direct Publish / Schedule Card */}
          <section
            data-testid="youtube-direct-publish-card"
            className="studio-card p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Video className="h-4 w-4 text-rose-400" aria-hidden="true" />
                <h2 className="text-base font-bold text-slate-100">
                  اتصال کانال یوتیوب و انتشار / زمان‌بندی مستقیم
                </h2>
              </div>

              {ytChannel ? (
                <button
                  type="button"
                  onClick={handleDisconnectYouTube}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#090C12] px-3 text-xs font-semibold text-slate-300 hover:text-rose-300"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>قطع اتصال کانال</span>
                </button>
              ) : null}
            </div>

            {/* Live Asia/Tehran Peak Publish Window Bar */}
            <div
              data-testid="iran-peak-window-bar"
              className="studio-inset p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Clock className="h-3.5 w-3.5 text-amber-400 shrink-0" aria-hidden="true" />
                  <span className="font-bold text-slate-100">
                    ساعت تهران:{' '}
                    <span dir="ltr" className="font-mono-num text-amber-300">
                      {iranPeak.tehranTimeLabel}
                    </span>
                  </span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span
                    className={`font-semibold ${
                      iranPeak.inPeakNow ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {iranPeak.activeWindowLabel}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400">
                  پیک بعدی ایران: <strong className="text-slate-200">{iranPeak.nextPeakLabel}</strong>
                </div>
              </div>

              <button
                type="button"
                data-testid="schedule-iran-peak-btn"
                onClick={() => {
                  setPublishMode('schedule');
                  setScheduleDate(iranPeak.nextPeakDateStr);
                  setScheduleTime(iranPeak.nextPeakTimeStr);
                }}
                className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-amber-500/45 bg-amber-500/12 px-3 py-1.5 text-xs font-bold text-amber-300 hover:bg-amber-500/22 shrink-0"
              >
                <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>زمان‌بندی روی پیک بعدی ایران</span>
              </button>
            </div>

            {/* Unlisted-First 15m HD Pre-Flight Checklist */}
            <div
              data-testid="unlisted-first-checklist"
              className="studio-inset p-3.5 space-y-2 border-emerald-500/20"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                  <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>روتین طلایی ساعت اول (آپلود Unlisted پیش از Public)</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setPublishMode('now');
                    setImmediatePrivacy('unlisted');
                  }}
                  className="text-[11px] font-bold text-amber-300 hover:underline underline-offset-4"
                >
                  انتخاب حالت Unlisted
                </button>
              </div>
              <ol className="grid grid-cols-1 gap-1.5 sm:grid-cols-3 text-[11px] text-slate-300">
                <li className="rounded-md bg-[#0E131D] border border-white/[0.06] px-2.5 py-1.5">
                  ۱. آپلود <strong className="text-slate-100">Unlisted</strong> و صبر ۱۵ دقیقه‌ای برای رندر HD یوتیوب
                </li>
                <li className="rounded-md bg-[#0E131D] border border-white/[0.06] px-2.5 py-1.5">
                  ۲. ارسال و پین کردن <strong className="text-slate-100">کامنت سوالی</strong> پیش از انتشار
                </li>
                <li className="rounded-md bg-[#0E131D] border border-white/[0.06] px-2.5 py-1.5">
                  ۳. تغییر وضعیت به <strong className="text-emerald-300">Public</strong> در پیک ایران
                </li>
              </ol>
            </div>

            {ytAuthError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{ytAuthError}</span>
              </div>
            )}

            {!ytChannel ? (
              <div className="rounded-xl border border-slate-800 bg-[#0B0D12] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-xs font-bold text-slate-100">
                    {firebaseUser
                      ? `حساب ${firebaseUser.email || firebaseUser.displayName} شناسایی شد`
                      : 'اتصال یک‌باره با حساب گوگل'}
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    {firebaseUser
                      ? 'برای ارسال ویدیو روی کانال یوتیوب، مجوز دسترسی نشست فعلی را یک‌بار تایید کنید.'
                      : 'فقط یک بار به کانال یوتیوب خود وصل شوید تا شورتس‌ها را مستقیم همین‌جا آپلود، زمان‌بندی یا عمومی کنید.'}
                  </p>
                </div>

                {/* Official Google Sign-In Button Styling */}
                <button
                  type="button"
                  onClick={() => handleConnectYouTube(!firebaseUser)}
                  disabled={ytAuthLoading}
                  data-testid="google-youtube-signin-btn"
                  className="inline-flex min-h-[44px] items-center justify-center gap-2.5 rounded-lg border border-[#747775] bg-[#131314] px-4 py-2 text-xs font-bold text-[#E3E3E3] hover:bg-[#1F1F23] disabled:opacity-50 shrink-0 transition-colors"
                >
                  <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    />
                  </svg>
                  <span>
                    {ytAuthLoading
                      ? 'در حال اتصال...'
                      : firebaseUser
                        ? 'تمدید دسترسی کانال یوتیوب'
                        : 'اتصال با Google به کانال یوتیوب'}
                  </span>
                </button>
                {firebaseUser && (
                  <button
                    type="button"
                    onClick={() => void handleSwitchYouTubeAccount()}
                    disabled={ytAuthLoading}
                    data-testid="switch-google-account-btn"
                    className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-amber-500/45 bg-amber-500/10 px-3 text-[11px] font-bold text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                  >
                    ورود با جیمیل / کانال دیگر
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {/* Connected Channel Pill */}
                <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/35 bg-emerald-950/15 p-3.5">
                  <div className="flex items-center gap-3 min-w-0">
                    {ytChannel.thumbnailUrl && (
                      <img
                        src={ytChannel.thumbnailUrl}
                        alt={ytChannel.title}
                        referrerPolicy="no-referrer"
                        className="h-10 w-10 rounded-full border border-emerald-500/40 object-cover"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-extrabold text-slate-100 truncate">
                        {ytChannel.title}
                      </div>
                      <div className="text-[11px] text-emerald-300 font-mono-num">
                        {ytChannel.customUrl || 'متصل'} ·{' '}
                        {Number(ytChannel.subscriberCount || 0).toLocaleString('fa-IR')} سابسکرایبر
                      </div>
                    </div>
                  </div>
                  <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0" />
                </div>

                {/* Upload / Schedule / Privacy Controls for Active Rendered Video */}
                {!activeReviewJob ? (
                  <p className="text-xs text-slate-400">
                    پس از پایان رندر هر شورتس در بالا، دکمه‌های آپلود و زمان‌بندی دقیق همین‌جا فعال می‌شوند.
                  </p>
                ) : activeReviewJob.youtubePublish ? (
                  <div className="rounded-xl border border-emerald-500/40 bg-[#0B0D12] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-extrabold text-emerald-300">
                        ویدیو روی کانال شما ثبت شد!
                      </div>
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-bold text-slate-200">
                        وضعیت فعلی:{' '}
                        {activeReviewJob.youtubePublish.privacyStatus === 'public'
                          ? 'عمومی (Public)'
                          : activeReviewJob.youtubePublish.publishAt
                            ? `زمان‌بندی‌شده (${new Date(
                                activeReviewJob.youtubePublish.publishAt
                              ).toLocaleString('fa-IR')})`
                            : activeReviewJob.youtubePublish.privacyStatus === 'unlisted'
                              ? 'غیرفهرست (Unlisted)'
                              : 'خصوصی (Private)'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={activeReviewJob.youtubePublish.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-rose-500"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>مشاهده در یوتیوب شورتس</span>
                      </a>

                      {activeReviewJob.youtubePublish.privacyStatus !== 'public' && (
                        <button
                          type="button"
                          disabled={publishing}
                          onClick={() =>
                            setConfirmDialog({
                              kind: 'privacy',
                              job: activeReviewJob,
                              videoId: activeReviewJob.youtubePublish!.videoId,
                              nextPrivacy: 'public',
                            })
                          }
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-3.5 py-1.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25"
                        >
                          <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>انتشار عمومی همین الان (Public)</span>
                        </button>
                      )}

                      {activeReviewJob.youtubePublish.privacyStatus === 'private' && (
                        <button
                          type="button"
                          disabled={publishing}
                          onClick={() =>
                            setConfirmDialog({
                              kind: 'privacy',
                              job: activeReviewJob,
                              videoId: activeReviewJob.youtubePublish!.videoId,
                              nextPrivacy: 'unlisted',
                            })
                          }
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700"
                        >
                          <span>تغییر به غیرفهرست (Unlisted)</span>
                        </button>
                      )}
                    </div>

                    {activeReviewJob.youtubePublish.firstCommentPosted ? (
                      <div className="flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-[11px] font-bold text-emerald-300">
                        <MessageSquare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          کامنت اول تعاملی دوزبانه به‌صورت خودکار زیر ویدیو ثبت شد (در استودیو یوتیوب آن را Pin کنید).
                        </span>
                      </div>
                    ) : activeReviewJob.youtubePublish.firstCommentError ? (
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                        <span>{activeReviewJob.youtubePublish.firstCommentError}</span>
                        <button
                          type="button"
                          onClick={() =>
                            copyText(
                              'first-comment-retry',
                              activeReviewJob.youtubePublish?.firstCommentText || ytComment
                            )
                          }
                          className="shrink-0 rounded border border-amber-400/50 px-2 py-0.5 font-bold hover:bg-amber-500/20"
                        >
                          کپی کامنت
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className="space-y-3 rounded-xl border border-slate-800 bg-[#0B0D12] p-4">
                    <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-800 bg-[#131720] p-1">
                      <button
                        type="button"
                        onClick={() => setPublishMode('now')}
                        className={`min-h-[36px] rounded-md text-xs font-bold transition-colors ${
                          publishMode === 'now'
                            ? 'bg-slate-800 text-amber-300'
                            : 'text-slate-400'
                        }`}
                      >
                        آپلود فوری (خصوصی / عمومی)
                      </button>
                      <button
                        type="button"
                        onClick={() => setPublishMode('schedule')}
                        className={`min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-md text-xs font-bold transition-colors ${
                          publishMode === 'schedule'
                            ? 'bg-slate-800 text-amber-300'
                            : 'text-slate-400'
                        }`}
                      >
                        <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>زمان‌بندی تاریخ و ساعت</span>
                      </button>
                    </div>

                    {publishMode === 'now' ? (
                      <div className="grid grid-cols-3 gap-2">
                        {(
                          [
                            { id: 'private', label: 'خصوصی (Private)', icon: Lock },
                            { id: 'unlisted', label: 'غیرفهرست', icon: Video },
                            { id: 'public', label: 'عمومی (Public)', icon: Globe },
                          ] as const
                        ).map((opt) => {
                          const Icon = opt.icon;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setImmediatePrivacy(opt.id)}
                              className={`min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg border px-2 text-xs font-bold ${
                                immediatePrivacy === opt.id
                                  ? 'border-amber-400 bg-amber-500/15 text-amber-300'
                                  : 'border-slate-800 bg-[#131720] text-slate-300'
                              }`}
                            >
                              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{opt.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="block space-y-1 text-xs">
                          <span className="text-slate-300">تاریخ انتشار خودکار</span>
                          <input
                            type="date"
                            dir="ltr"
                            value={scheduleDate}
                            onChange={(e) => setScheduleDate(e.target.value)}
                            className="min-h-[40px] w-full rounded-lg border border-slate-700 bg-[#131720] px-3 text-xs font-mono-num text-slate-100"
                          />
                        </label>
                        <label className="block space-y-1 text-xs">
                          <span className="text-slate-300">ساعت انتشار</span>
                          <input
                            type="time"
                            dir="ltr"
                            value={scheduleTime}
                            onChange={(e) => setScheduleTime(e.target.value)}
                            className="min-h-[40px] w-full rounded-lg border border-slate-700 bg-[#131720] px-3 text-xs font-mono-num text-slate-100"
                          />
                        </label>
                      </div>
                    )}

                    {publishError && (
                      <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-2.5 text-xs text-rose-200">
                        {publishError}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => openPublishConfirmation(activeReviewJob)}
                      disabled={publishing}
                      className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-xs sm:text-sm font-extrabold text-white hover:bg-rose-500 disabled:opacity-50 transition-colors"
                    >
                      <Upload className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {publishing
                          ? 'در حال ارسال ویدیو و کاور به یوتیوب...'
                          : publishMode === 'schedule'
                            ? 'ارسال و زمان‌بندی انتشار در یوتیوب'
                            : 'آپلود مستقیم شورتس و کاور در یوتیوب'}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>

        {/* Column 2: Bilingual (FA + EN) Algorithm-Tuned YouTube Shorts SEO */}
        <div className="lg:col-span-5 space-y-4">
          <BilingualSeoPanel
            candidate={seoCandidate}
            settings={settings}
            generatingSocial={generatingSocial}
            onRegenerateSocialPack={onRegenerateSocialPack}
          />

          {/* Collapsible Instagram Reels & Portfolio Tracker */}
          <section className="studio-card p-4 space-y-3">
            <button
              type="button"
              onClick={() => setShowInstagramSection((v) => !v)}
              aria-expanded={showInstagramSection}
              className="flex w-full items-center justify-between rounded-lg border border-slate-800 bg-[#0B0D12] px-3 py-2 text-xs font-bold text-slate-300 hover:text-amber-300"
            >
              <span className="flex items-center gap-2">
                <Share2 className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                <span>کپشن اینستاگرام ریلز و ثبت پورتفولیو</span>
              </span>
              {showInstagramSection ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </button>

            {showInstagramSection && (
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2 rounded-lg border border-slate-800 bg-[#0B0D12] p-3">
                  <div className="min-w-0 space-y-1.5">
                    <p className="text-xs leading-relaxed text-slate-200 whitespace-pre-line">
                      {igCaption}
                    </p>
                    <p className="text-[11px] text-sky-300/90">{igHashtags}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText('ig-cap', `${igCaption}\n\n${igHashtags}`)}
                    aria-label="کپی کپشن اینستاگرام ریلز"
                    className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded border border-slate-700 text-slate-300 hover:bg-slate-800 shrink-0"
                  >
                    {copiedKey === 'ig-cap' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-400">
                      <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>ثبت در تاریخچه کلیپر</span>
                    </div>
                    <select
                      value={portfolioVariant}
                      onChange={(e) => setPortfolioVariant(e.target.value as AbVariantLabel | '')}
                      aria-label="نوع تست A/B برای ثبت در پورتفولیو"
                      className="rounded border border-slate-700 bg-[#0B0D12] px-2 py-1 text-[11px] text-slate-200"
                    >
                      <option value="A_HOOK">نسخه A (قلاب Flash-Forward)</option>
                      <option value="B_ORIGINAL">نسخه B (اصلی بدون پرش)</option>
                      <option value="">بدون برچسب A/B</option>
                    </select>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {(['YouTube Shorts', 'Instagram Reels', 'TikTok'] as const).map((plat) => (
                      <button
                        key={plat}
                        type="button"
                        onClick={() => {
                          onLogToPortfolio(plat, undefined, portfolioVariant || undefined);
                          setLoggedMsg(`کلیپ برای ${plat} ثبت شد.`);
                        }}
                        className="min-h-[36px] rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-semibold text-slate-200 hover:border-emerald-500/50"
                      >
                        {plat}
                      </button>
                    ))}
                  </div>
                  {loggedMsg && <p className="text-xs font-medium text-emerald-400">{loggedMsg}</p>}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Explicit Confirmation Modal before uploading or changing YouTube privacy */}
      {confirmDialog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="تایید انتشار در یوتیوب"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#131720] p-5 space-y-4 shadow-2xl">
            <h3 className="text-base font-extrabold text-slate-100">
              {confirmDialog.kind === 'upload'
                ? 'تایید آپلود ویدیو روی کانال یوتیوب'
                : 'تایید تغییر وضعیت انتشار ویدیو'}
            </h3>
            <div className="rounded-xl border border-slate-800 bg-[#0B0D12] p-3.5 space-y-2 text-xs text-slate-300 leading-relaxed">
              <div>
                <strong className="text-slate-100">کانال مقصد: </strong>
                {ytChannel?.title || 'کانال متصل'}
              </div>
              <div>
                <strong className="text-slate-100">عنوان: </strong>
                {seoCandidate ? buildBilingualYouTubeSeo(seoCandidate).bilingualCombinedTitle : ytTitle}
              </div>
              <div>
                <strong className="text-slate-100">وضعیت انتشار: </strong>
                {confirmDialog.kind === 'upload'
                  ? confirmDialog.publishAt
                    ? `خصوصی تا تاریخ زمان‌بندی (${new Date(
                        confirmDialog.publishAt
                      ).toLocaleString('fa-IR')})`
                    : confirmDialog.privacyStatus === 'public'
                      ? 'عمومی (بلافاصله قابل مشاهده برای همه)'
                      : confirmDialog.privacyStatus === 'unlisted'
                        ? 'غیرفهرست (فقط با لینک)'
                        : 'خصوصی (پیش‌نویس در استودیو)'
                  : confirmDialog.nextPrivacy === 'public'
                    ? 'عمومی شدن فوری ویدیو برای کل کاربران یوتیوب'
                    : 'غیرفهرست (Unlisted)'}
              </div>
            </div>

            {confirmDialog.kind === 'upload' && (
              <label className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-950/15 p-3 cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="youtube-first-comment-checkbox"
                  checked={postFirstComment}
                  onChange={(e) => setPostFirstComment(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-emerald-500 shrink-0"
                />
                <div className="text-xs leading-relaxed">
                  <div className="font-bold text-emerald-300">
                    ثبت خودکار کامنت اول تعاملی دوزبانه زیر ویدیو
                  </div>
                  <div className="text-[11px] text-slate-400">
                    بلافاصله پس از آپلود (در حالت عمومی یا غیرفهرست) اولین کامنت نظرسنجی برای جذب تعامل ارسال می‌شود.
                  </div>
                </div>
              </label>
            )}

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmDialog(null)}
                disabled={publishing}
                className="min-h-[42px] rounded-lg border border-slate-700 bg-slate-900 px-4 text-xs font-bold text-slate-300 hover:bg-slate-800"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={executeConfirmedYouTubeAction}
                disabled={publishing}
                className="min-h-[42px] rounded-lg bg-rose-600 px-5 text-xs font-extrabold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {publishing ? 'در حال انجام...' : 'تایید و ارسال'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
