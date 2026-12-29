import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  BarChart3,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Upload,
  UploadCloud,
  Video,
  X,
} from 'lucide-react';
import type {
  ClipCandidate,
  EditorSettings,
  EpisodeSummary,
  MediaSourceInfo,
  PortfolioEntry,
  PromptTuningConfig,
  RenderJobResult,
  SavedChannel,
  SubtitleSegment,
  YouTubeChannelInfo,
  YouTubePublishRecord,
} from '../shared/types';
import {
  buildAbTitlePair,
  buildBilingualYouTubeSeo,
  buildIranTehranPublishPlan,
  buildProCtaStickerSchedule,
  buildRelatedVideoHelper,
  buildZenQuickEditPresetPatch,
  computeRetentionWeightRecommendation,
  extractClientYouTubeId,
  formatTimecode,
  stripPersianFillerWords,
  type ZenQuickEditPresetId,
} from '../utils/clipMath';
import { TUNING_PRESETS } from '../utils/thumbnailTuning';
import {
  connectYouTubeWithGoogle,
  disconnectYouTubeAccount,
  fetchActiveChannelIfTokenExists,
  getInMemoryYouTubeToken,
  subscribeYouTubeAuthUser,
  switchYouTubeAccount,
} from '../lib/youtubeAuth';
import { VerticalPreviewCanvas } from './VerticalPreviewCanvas';
import { TermuxRecoveryCard } from './TermuxRecoveryCard';
import { buildNoTunnelRecoveryGuide } from '../utils/termuxBridge';
import {
  buildPartialRecoveryPlan,
  type AutopilotCheckpoint,
  type AutopilotQueueItem,
  type DownloadProgressSnapshot,
} from '../utils/autopilotQueue';

export interface ZenStudioViewProps {
  episodes: EpisodeSummary[];
  feedLoading: boolean;
  onRefreshFeed: () => void;
  selectedEpisode: EpisodeSummary | null;
  onSelectEpisode: (ep: EpisodeSummary) => void;
  activeChannel: SavedChannel | null;
  onOpenChannelManager: () => void;
  tuning: PromptTuningConfig;
  onChangeTuning: (patch: Partial<PromptTuningConfig>) => void;
  mediaSource: MediaSourceInfo | null;
  recordedSourcesByClipId: Record<string, MediaSourceInfo>;
  candidates: ClipCandidate[];
  activeClipId: string | null;
  onSelectActiveClip: (clipId: string) => void;
  onUpdateCandidate: (clipId: string, patch: Partial<ClipCandidate>) => void;
  settings: EditorSettings;
  onChangeSettings: (patch: Partial<EditorSettings>) => void;
  subtitles: SubtitleSegment[];
  onChangeSubtitles: (next: SubtitleSegment[]) => void;
  mobileBridgeOnline: boolean;
  onOpenMobileCapture: () => void;
  onTriggerUpload: () => void;
  onGenerateSample: () => void;
  onStartZenAutopilot: () => void;
  autopilotRunning: boolean;
  autopilotStatus: string | null;
  autopilotQueueItems: AutopilotQueueItem[];
  autopilotTransfer: DownloadProgressSnapshot | null;
  onCancelAutopilot: () => void;
  analyzeError: string | null;
  analyzing: boolean;
  batchJobs: RenderJobResult[];
  renderJob: RenderJobResult | null;
  batchSubmitting: boolean;
  onStartBatchRender: (selectedClipIds: string[]) => void;
  onUpdateJobPublish: (jobId: string, publish: YouTubePublishRecord) => void;
  onSwitchToAdvanced: () => void;
  autopilotCheckpoint?: AutopilotCheckpoint | null;
  onResumeAutopilot?: () => void;
  onTestTermuxBridge?: () => void;
  testingTermux?: boolean;
  onSliceCandidatesNow?: () => void;
  onOpenLogs?: () => void;
  errorLogCount?: number;
  transformShieldEnabled?: boolean;
  portfolio?: PortfolioEntry[];
  onSyncYouTubeStats?: () => Promise<{ syncedCount: number; message: string }>;
  autoUploadPrivateToYouTube?: boolean;
  onToggleAutoUploadPrivateToYouTube?: (nextVal: boolean) => void;
  autoUploadStatusMsg?: string | null;
}

type ZenStage = 'pick' | 'review' | 'publish';

interface AbCoverVariant {
  variant: 'A' | 'B';
  title: string;
  thumbnailUrl: string;
  usedAi?: boolean;
  modelUsed?: string;
}

interface AbCoverPack {
  variantA?: AbCoverVariant;
  variantB?: AbCoverVariant;
  selected: 'A' | 'B';
}

interface InlineChatItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

const LOCAL_CMD = 'NO_TUNNEL=1 bash ~/soheil.sh';

export const ZenStudioView: React.FC<ZenStudioViewProps> = ({
  episodes,
  feedLoading,
  onRefreshFeed,
  selectedEpisode,
  onSelectEpisode,
  activeChannel,
  onOpenChannelManager,
  tuning,
  onChangeTuning,
  mediaSource,
  recordedSourcesByClipId,
  candidates,
  activeClipId,
  onSelectActiveClip,
  onUpdateCandidate,
  settings,
  onChangeSettings,
  subtitles,
  onChangeSubtitles,
  mobileBridgeOnline,
  onOpenMobileCapture,
  onTriggerUpload,
  onGenerateSample,
  onStartZenAutopilot,
  autopilotRunning,
  autopilotStatus,
  autopilotQueueItems,
  autopilotTransfer,
  onCancelAutopilot,
  analyzeError,
  analyzing,
  batchJobs,
  renderJob,
  batchSubmitting,
  onStartBatchRender,
  onUpdateJobPublish,
  onSwitchToAdvanced,
  autopilotCheckpoint,
  onResumeAutopilot,
  onTestTermuxBridge,
  testingTermux = false,
  onSliceCandidatesNow,
  onOpenLogs,
  errorLogCount = 0,
  transformShieldEnabled = true,
  portfolio = [],
  onSyncYouTubeStats,
  autoUploadPrivateToYouTube = false,
  onToggleAutoUploadPrivateToYouTube,
  autoUploadStatusMsg = null,
}) => {
  const allRenderedJobs = useMemo(() => {
    const map = new Map<string, RenderJobResult>();
    if (renderJob) map.set(renderJob.jobId, renderJob);
    for (const j of batchJobs) map.set(j.jobId, j);
    return Array.from(map.values());
  }, [renderJob, batchJobs]);

  const completedJobs = useMemo(
    () => allRenderedJobs.filter((j) => j.status === 'done' && j.outputUrl),
    [allRenderedJobs]
  );

  const [stage, setStage] = useState<ZenStage>(() =>
    completedJobs.length > 0 ? 'publish' : candidates.length > 0 ? 'review' : 'pick'
  );
  const prevCandCountRef = useRef(candidates.length);
  const prevJobCountRef = useRef(allRenderedJobs.length);

  // Auto-advance calmly as autopilot produces shorts / renders
  useEffect(() => {
    if (prevCandCountRef.current === 0 && candidates.length > 0 && stage === 'pick') {
      setStage('review');
    }
    prevCandCountRef.current = candidates.length;
  }, [candidates.length, stage]);

  useEffect(() => {
    if (prevJobCountRef.current === 0 && allRenderedJobs.length > 0 && stage === 'review') {
      setStage('publish');
    }
    prevJobCountRef.current = allRenderedJobs.length;
  }, [allRenderedJobs.length, stage]);

  const activeCandidate = useMemo(
    () => candidates.find((c) => c.id === activeClipId) ?? candidates[0] ?? null,
    [candidates, activeClipId]
  );

  const activeSource = useMemo(
    () => (activeCandidate && recordedSourcesByClipId[activeCandidate.id]) || mediaSource,
    [activeCandidate, recordedSourcesByClipId, mediaSource]
  );

  const activeYoutubeId = useMemo(
    () => (selectedEpisode ? extractClientYouTubeId(selectedEpisode.url) : null),
    [selectedEpisode]
  );

  const [copiedCmd, setCopiedCmd] = useState(false);
  const [showNoTunnelHelp, setShowNoTunnelHelp] = useState(false);
  const [seekSec, setSeekSec] = useState<number | null>(null);

  const partialRecovery = useMemo(() => {
    if (!autopilotCheckpoint) return null;
    const plan = buildPartialRecoveryPlan({
      rankedClips: autopilotCheckpoint.rankedClips,
      downloadedSourcesByClipId: autopilotCheckpoint.downloadedSourcesByClipId,
      failedClipIds: autopilotCheckpoint.failedClipIds,
      lastErrorByClipId: autopilotCheckpoint.lastErrorByClipId,
    });
    return plan.canRecover ? plan : null;
  }, [autopilotCheckpoint]);

  const noTunnelGuide = useMemo(
    () =>
      buildNoTunnelRecoveryGuide({
        localDirect: mobileBridgeOnline
          ? { reachable: true, baseUrl: 'http://127.0.0.1:8787', latencyMs: 18 }
          : { reachable: false, baseUrl: 'http://127.0.0.1:8787', latencyMs: 0 },
        lastErrorText: analyzeError,
      }),
    [mobileBridgeOnline, analyzeError]
  );

  // Per-clip inline chat-to-edit state
  const [chatByClip, setChatByClip] = useState<Record<string, InlineChatItem[]>>({});
  const [chatInput, setChatInput] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const activeChat = useMemo<InlineChatItem[]>(() => {
    if (!activeCandidate) return [];
    return (
      chatByClip[activeCandidate.id] || [
        {
          id: `welcome-${activeCandidate.id}`,
          role: 'assistant',
          text: 'هر تغییری برای این شورت می‌خوای بنویس؛ مثلاً: «تیتر بالا رو کوتاه‌تر کن»، «رنگ زیرنویس فیروزه‌ای بشه»، «۶ استیکر خودکار بچین» یا «این جمله رو اصلاح کن».',
        },
      ]
    );
  }, [activeCandidate, chatByClip]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeChat.length]);

  // Multi-Gmail YouTube Auth state
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [ytChannel, setYtChannel] = useState<YouTubeChannelInfo | null>(null);
  const [ytAuthBusy, setYtAuthBusy] = useState(false);
  const [ytError, setYtError] = useState<string | null>(null);
  const [uploadingJobId, setUploadingJobId] = useState<string | null>(null);
  const [coverBusyClipId, setCoverBusyClipId] = useState<string | null>(null);
  const [coverUrlByClipId, setCoverUrlByClipId] = useState<Record<string, string>>({});
  const [abCoversByClipId, setAbCoversByClipId] = useState<Record<string, AbCoverPack>>({});
  const [coverIdeaByClipId, setCoverIdeaByClipId] = useState<Record<string, string>>({});
  const [coverNotice, setCoverNotice] = useState<string | null>(null);
  const [quickEditPreset, setQuickEditPreset] = useState<ZenQuickEditPresetId>('viral_energy');
  const [quickHookPreset, setQuickHookPreset] = useState<'viral_balanced' | 'max_controversy' | 'deep_advice'>('viral_balanced');
  const [syncingStats, setSyncingStats] = useState(false);
  const [statsSyncNotice, setStatsSyncNotice] = useState<string | null>(null);
  const [copiedSchedule, setCopiedSchedule] = useState(false);
  const [copiedRelated, setCopiedRelated] = useState(false);
  const [appliedRetention, setAppliedRetention] = useState(false);
  const [titleChoiceByClipId, setTitleChoiceByClipId] = useState<Record<string, 'A' | 'B'>>({});

  const tehranPlan = useMemo(
    () => buildIranTehranPublishPlan(Math.max(allRenderedJobs.length, candidates.length, 3)),
    [allRenderedJobs.length, candidates.length]
  );

  const retentionRec = useMemo(
    () => computeRetentionWeightRecommendation(portfolio, tuning),
    [portfolio, tuning]
  );

  const relatedVideo = useMemo(
    () => buildRelatedVideoHelper(selectedEpisode?.url, selectedEpisode?.title),
    [selectedEpisode]
  );

  const growthSummary = useMemo(() => {
    const totalViews = portfolio.reduce((sum, p) => sum + (Number(p.views) || 0), 0);
    const retentionItems = portfolio.filter(
      (p) => typeof p.avgPercentViewed === 'number' && p.avgPercentViewed > 0
    );
    const avgRetention =
      retentionItems.length > 0
        ? Math.round(
            retentionItems.reduce((sum, p) => sum + (Number(p.avgPercentViewed) || 0), 0) /
              retentionItems.length
          )
        : 0;
    const publishedCount = allRenderedJobs.filter((j) => Boolean(j.youtubePublish)).length;
    return { totalViews, avgRetention, publishedCount };
  }, [portfolio, allRenderedJobs]);

  useEffect(() => {
    const unsub = subscribeYouTubeAuthUser((user) => {
      setFirebaseUser(user);
      if (!user) {
        setYtChannel(null);
      } else if (getInMemoryYouTubeToken()) {
        void fetchActiveChannelIfTokenExists().then((ch) => {
          if (ch) setYtChannel(ch);
        });
      }
    });
    return () => unsub();
  }, []);

  const handleCopyLocalCmd = async () => {
    try {
      await navigator.clipboard.writeText(LOCAL_CMD);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSendChatEdit = async (presetText?: string) => {
    const text = (presetText ?? chatInput).trim();
    if (!text || !activeCandidate || chatSending) return;
    const clipId = activeCandidate.id;

    const userMsg: InlineChatItem = { id: `u-${Date.now()}`, role: 'user', text };
    setChatByClip((prev) => ({
      ...prev,
      [clipId]: [...(prev[clipId] || activeChat), userMsg],
    }));
    if (!presetText) setChatInput('');
    setChatSending(true);

    try {
      const res = await fetch('/api/clip/chat-edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instruction: text,
          currentTimeSec: 0,
          hookHeadline: activeCandidate.hookHeadline,
          startSec: activeCandidate.startSec,
          endSec: activeCandidate.endSec,
          subtitles,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.edit) {
        throw new Error(data.error || 'ویرایش هوشمند انجام نشد.');
      }
      const edit = data.edit;
      const candPatch: Partial<ClipCandidate> = {};
      if (typeof edit.hookHeadline === 'string' && edit.hookHeadline.trim()) {
        candPatch.hookHeadline = edit.hookHeadline.trim();
      }
      if (typeof edit.startSec === 'number') {
        candPatch.startSec = edit.startSec;
      }
      if (typeof edit.endSec === 'number') {
        candPatch.endSec = edit.endSec;
      }
      if (edit.addCallout) {
        candPatch.callouts = [
          ...(activeCandidate.callouts || []),
          {
            id: `co-ai-${Date.now()}`,
            startSec: edit.addCallout.startSec,
            endSec: edit.addCallout.endSec,
            text: edit.addCallout.text,
            subtext: edit.addCallout.subtext,
            style: 'accent',
          },
        ];
      }
      if (edit.applySixProStickers) {
        const dur = Math.max(20, activeCandidate.endSec - activeCandidate.startSec);
        candPatch.ctaOverlays = buildProCtaStickerSchedule({
          durationSec: dur,
          callouts: activeCandidate.callouts,
          visualCues: activeCandidate.visualCues,
        });
      }
      if (Object.keys(candPatch).length > 0) {
        onUpdateCandidate(clipId, candPatch);
      }
      if (edit.settingsPatch && typeof edit.settingsPatch === 'object') {
        onChangeSettings(edit.settingsPatch);
      }
      if (Array.isArray(edit.subtitleEdits) && edit.subtitleEdits.length > 0) {
        const editMap = new Map<string, string>(
          edit.subtitleEdits.map((e: { id: string; text: string }) => [e.id, e.text])
        );
        const nextSubs = subtitles.map((s) => {
          const nextText = editMap.get(s.id);
          if (!nextText) return s;
          const wordsArr = nextText.split(/\s+/).filter(Boolean);
          const segDur = Math.max(0.4, s.endSec - s.startSec);
          const wordDur = segDur / Math.max(1, wordsArr.length);
          return {
            ...s,
            text: nextText,
            words: wordsArr.map((word, idx) => ({
              word,
              startSec: Math.round((s.startSec + idx * wordDur) * 100) / 100,
              endSec: Math.round((s.startSec + (idx + 1) * wordDur) * 100) / 100,
            })),
          };
        });
        onChangeSubtitles(nextSubs);
      }

      setChatByClip((prev) => ({
        ...prev,
        [clipId]: [
          ...(prev[clipId] || []),
          { id: `a-${Date.now()}`, role: 'assistant', text: edit.replyFa || 'اعمال شد!' },
        ],
      }));
    } catch (err) {
      setChatByClip((prev) => ({
        ...prev,
        [clipId]: [
          ...(prev[clipId] || []),
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            text: err instanceof Error ? err.message : 'اجرای تغییر با خطا مواجه شد.',
          },
        ],
      }));
    } finally {
      setChatSending(false);
    }
  };

  const handleConfirmAndRenderAll = () => {
    const ids = candidates.map((c) => c.id);
    if (ids.length === 0) return;
    onStartBatchRender(ids);
    setStage('publish');
  };

  const handleConnectYouTube = async (switchAcct = false) => {
    setYtAuthBusy(true);
    setYtError(null);
    try {
      const res = switchAcct
        ? await switchYouTubeAccount()
        : await connectYouTubeWithGoogle(false, true);
      setFirebaseUser(res.user);
      setYtChannel(res.channel);
    } catch (err) {
      setYtError(err instanceof Error ? err.message : 'اتصال به حساب گوگل انجام نشد.');
    } finally {
      setYtAuthBusy(false);
    }
  };

  const handleDisconnectYouTube = async () => {
    await disconnectYouTubeAccount();
    setFirebaseUser(null);
    setYtChannel(null);
  };

  const handleUploadJob = async (
    job: RenderJobResult,
    privacyStatus: 'private' | 'public',
    publishAtIso?: string
  ) => {
    const token = getInMemoryYouTubeToken();
    if (!token) {
      setYtError('ابتدا با دکمه «اتصال / تغییر کانال یوتیوب» وارد جیمیل کانال مقصد شوید.');
      return;
    }
    const cand = candidates.find((c) => c.id === job.clipId) ?? activeCandidate;
    if (!cand || !job.outputUrl) return;
    setUploadingJobId(job.jobId);
    setYtError(null);
    try {
      const seo = buildBilingualYouTubeSeo(cand);
      const pack = abCoversByClipId[cand.id];
      const titlePair = buildAbTitlePair({
        hookHeadline: cand.hookHeadline || job.clipTitle || cand.id,
        youtubeSeo: cand.youtubeSeo,
      });
      const pickedTitleVer: 'A' | 'B' = titleChoiceByClipId[cand.id] || pack?.selected || 'A';
      const chosenCoverVariant = pack ? (pack.selected === 'B' ? pack.variantB : pack.variantA) : undefined;
      const chosenTitleVariant = pack ? (pickedTitleVer === 'B' ? pack.variantB : pack.variantA) : undefined;
      const chosenCoverUrl = chosenCoverVariant?.thumbnailUrl || coverUrlByClipId[cand.id] || job.coverUrl;
      const chosenTitle =
        chosenTitleVariant?.title ||
        (pickedTitleVer === 'B' ? titlePair.titleB : titlePair.titleA) ||
        seo.bilingualCombinedTitle;
      const res = await fetch('/api/youtube/publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          jobId: job.jobId,
          outputUrl: job.outputUrl,
          coverUrl: chosenCoverUrl,
          title: chosenTitle,
          description: seo.bilingualCombinedDescription,
          tags: seo.allTags,
          categoryId: cand.youtubeSeo?.categoryId || '22',
          madeForKids: false,
          privacyStatus: publishAtIso ? 'private' : privacyStatus,
          publishAt: publishAtIso || undefined,
          postFirstComment: true,
          firstCommentText: [seo.pinnedComment, seo.pinnedCommentEn].filter(Boolean).join('\n\n'),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.publish) {
        throw new Error(data.error || 'آپلود به یوتیوب ناموفق بود.');
      }
      onUpdateJobPublish(job.jobId, data.publish as YouTubePublishRecord);
    } catch (err) {
      setYtError(err instanceof Error ? err.message : 'خطا در آپلود ویدیو به یوتیوب.');
    } finally {
      setUploadingJobId(null);
    }
  };

  const handleGenerateCover = async (
    job: RenderJobResult,
    options?: { generatePair?: boolean; variant?: 'A' | 'B' }
  ) => {
    const cand = candidates.find((c) => c.id === job.clipId);
    if (!cand) return;
    setCoverBusyClipId(cand.id);
    setCoverNotice(null);
    try {
      const srcId = recordedSourcesByClipId[cand.id]?.sourceId || mediaSource?.sourceId;
      const seoAlt = cand.youtubeSeo?.titleVariations?.[1] || cand.youtubeSeo?.titleVariations?.[0];
      const customIdea = (coverIdeaByClipId[cand.id] || '').trim();
      const wantsPair = Boolean(options?.generatePair);
      const targetVariant: 'A' | 'B' = options?.variant || abCoversByClipId[cand.id]?.selected || 'A';

      const res = await fetch('/api/cover/ai-thumbnail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceId: srcId,
          startSec: cand.startSec,
          endSec: cand.endSec,
          hookTitleFa: cand.hookHeadline,
          hookTitleAltFa: seoAlt && seoAlt !== cand.hookHeadline ? seoAlt : undefined,
          clipTopic: cand.category || 'finance and mindset',
          watermarkHandle: settings.watermarkHandle || '@soheil_eghtesadi',
          customIdea: customIdea || undefined,
          generatePair: wantsPair,
          variant: wantsPair ? undefined : targetVariant,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.thumbnailUrl) {
        throw new Error(data.error || 'ساخت کاور انجام نشد.');
      }

      if (wantsPair && (data.variantA || data.variantB)) {
        const nextPack: AbCoverPack = {
          variantA: data.variantA,
          variantB: data.variantB,
          selected: 'A',
        };
        setAbCoversByClipId((prev) => ({ ...prev, [cand.id]: nextPack }));
        setCoverUrlByClipId((prev) => ({
          ...prev,
          [cand.id]: data.variantA?.thumbnailUrl || data.thumbnailUrl,
        }));
      } else {
        const updatedVar: AbCoverVariant = {
          variant: targetVariant,
          title: data.title || (targetVariant === 'B' ? seoAlt || cand.hookHeadline : cand.hookHeadline),
          thumbnailUrl: data.thumbnailUrl,
          usedAi: Boolean(data.usedAi),
          modelUsed: data.modelUsed,
        };
        setAbCoversByClipId((prev) => {
          const existing = prev[cand.id] || { selected: targetVariant };
          return {
            ...prev,
            [cand.id]: {
              ...existing,
              selected: targetVariant,
              variantA: targetVariant === 'A' ? updatedVar : existing.variantA,
              variantB: targetVariant === 'B' ? updatedVar : existing.variantB,
            },
          };
        });
        setCoverUrlByClipId((prev) => ({ ...prev, [cand.id]: data.thumbnailUrl }));
      }
      if (data.warning) {
        setCoverNotice(data.warning);
      }
    } catch (err) {
      setCoverNotice(err instanceof Error ? err.message : 'ساخت کاور ناموفق بود.');
    } finally {
      setCoverBusyClipId(null);
    }
  };

  const handleSelectCoverVariant = (clipId: string, variant: 'A' | 'B') => {
    setAbCoversByClipId((prev) => {
      const pack = prev[clipId];
      if (!pack) return prev;
      const chosen = variant === 'B' ? pack.variantB : pack.variantA;
      if (chosen?.thumbnailUrl) {
        setCoverUrlByClipId((p) => ({ ...p, [clipId]: chosen.thumbnailUrl }));
      }
      return { ...prev, [clipId]: { ...pack, selected: variant } };
    });
  };

  const handleSyncStats = async () => {
    if (!onSyncYouTubeStats || syncingStats) return;
    setSyncingStats(true);
    setStatsSyncNotice(null);
    try {
      const result = await onSyncYouTubeStats();
      setStatsSyncNotice(result.message);
    } catch (err) {
      setStatsSyncNotice(err instanceof Error ? err.message : 'همگام‌سازی آمار انجام نشد.');
    } finally {
      setSyncingStats(false);
    }
  };

  const handleCopyTehranSchedule = async () => {
    const lines = tehranPlan.slice(0, Math.max(1, allRenderedJobs.length || candidates.length)).map((slot, idx) => {
      const title = allRenderedJobs[idx]?.clipTitle || candidates[idx]?.hookHeadline || `شورت ${idx + 1}`;
      return `${idx + 1}) ${title} — ${slot.tehranDayFa} ${slot.tehranDateFa} ساعت ${slot.tehranTimeStr} (تهران) · ${slot.windowLabelFa}`;
    });
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedSchedule(true);
      setTimeout(() => setCopiedSchedule(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const clipCount = tuning.targetClipCount ?? 5;
  const anySourceReady = Boolean(mediaSource || Object.keys(recordedSourcesByClipId).length > 0);

  return (
    <div dir="rtl" className="min-h-screen text-slate-100 pb-16">
      {/* Ultra-Clean Minimal Header (Only 3 tiny items) */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#07090E]/88 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-amber-600 text-slate-950 font-black shadow-lg shadow-amber-500/20 shrink-0">
              س
            </div>
            <span className="text-sm font-black tracking-tight text-slate-100 truncate">
              استودیو شورتس
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="zen-termux-btn"
              onClick={onOpenMobileCapture}
              className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[11px] font-bold transition-colors ${
                mobileBridgeOnline
                  ? 'border-emerald-500/45 bg-emerald-500/12 text-emerald-300'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  mobileBridgeOnline ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              <Smartphone className="h-3.5 w-3.5 hidden sm:block" aria-hidden="true" />
              <span>{mobileBridgeOnline ? 'گوشی متصل' : 'اتصال گوشی'}</span>
            </button>

            {onOpenLogs && (
              <button
                type="button"
                data-testid="zen-open-logs-btn"
                onClick={onOpenLogs}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 text-[11px] font-bold text-slate-300 hover:border-white/25 hover:text-white transition-colors"
              >
                <Activity className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                <span className="hidden sm:inline">لاگ زنده</span>
                {errorLogCount > 0 && (
                  <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-black font-mono-num text-white">
                    {errorLogCount}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              data-testid="switch-to-advanced-mode-btn"
              onClick={onSwitchToAdvanced}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 text-[11px] font-bold text-slate-300 hover:border-white/25 hover:text-white transition-colors"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">ابزارها و تنظیمات</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 sm:px-6 pt-6 sm:pt-8 space-y-6">
        {/* Serene 3-Stage Stepper */}
        <nav
          aria-label="مراحل استودیو"
          className="mx-auto flex w-fit items-center gap-1.5 rounded-2xl border border-white/[0.09] bg-[#0D121C]/90 p-1.5 shadow-2xl"
        >
          {(
            [
              { id: 'pick', label: '۱. انتخاب اپیزود', count: 0 },
              { id: 'review', label: '۲. بازبینی و چت', count: candidates.length },
              { id: 'publish', label: '۳. خروجی و انتشار', count: completedJobs.length },
            ] as const
          ).map((item) => {
            const active = stage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`zen-stage-${item.id}`}
                onClick={() => setStage(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 sm:px-4 py-2 text-xs font-extrabold transition-all whitespace-nowrap ${
                  active
                    ? 'bg-gradient-to-b from-amber-400 to-amber-500 text-slate-950 shadow-lg shadow-amber-500/25'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <span>{item.label}</span>
                {item.count > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-mono-num ${
                      active ? 'bg-slate-950/20 text-slate-950' : 'bg-white/10 text-amber-300'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* STAGE 1: PICK EPISODE & 1-CLICK AUTOPILOT */}
        {stage === 'pick' && (
          <section className="space-y-6 studio-enter">
            {/* Hero Action Bar */}
            <div className="studio-hero-3d p-5 sm:p-8 text-center space-y-5">
              <div className="space-y-2 max-w-2xl mx-auto">
                <h1 className="text-xl sm:text-3xl font-black tracking-tight text-white">
                  اپیزود را انتخاب کن، بقیه‌اش با اتوپایلت
                </h1>
                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                  بدون دانلود کل ویدیو، بهترین لحظه‌های جنجالی جدا می‌شوند و با زیرنویس متحرک، زوم و ۶ استیکر آماده بازبینی می‌شوند.
                </p>
                <div
                  data-testid="zen-unified-pipeline-strip"
                  className="mx-auto inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-1.5 text-[10px] sm:text-[11px] font-bold text-emerald-200"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>شورای ۵ ایجنت</span>
                  <span className="text-emerald-500/60">·</span>
                  <span>سپر کپی‌رایت</span>
                  <span className="text-emerald-500/60">·</span>
                  <span>برش کوتاه</span>
                  <span className="text-emerald-500/60">·</span>
                  <span>زیرنویس متحرک</span>
                  <span className="text-emerald-500/60">·</span>
                  <span>۶ استیکر</span>
                  <span className="text-emerald-500/60">·</span>
                  <span>کاور و سئو</span>
                </div>
              </div>

              {selectedEpisode && (
                <div className="mx-auto max-w-xl rounded-2xl border border-amber-400/35 bg-amber-500/10 px-4 py-2.5 text-xs sm:text-sm font-bold text-amber-200 truncate">
                  انتخاب‌شده: {selectedEpisode.title}
                </div>
              )}

              {/* Clip Count + Single Primary Button */}
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                <div className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#080B12] p-1">
                  <span className="px-2 text-[11px] font-bold text-slate-400">تعداد شورت:</span>
                  {([3, 4, 5, 6] as const).map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => onChangeTuning({ targetClipCount: cnt })}
                      className={`h-8 w-8 rounded-lg text-xs font-black font-mono-num transition-all ${
                        clipCount === cnt
                          ? 'bg-amber-400 text-slate-950 shadow'
                          : 'text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {cnt}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  data-testid="zen-start-autopilot-btn"
                  disabled={autopilotRunning || analyzing || !selectedEpisode}
                  onClick={onStartZenAutopilot}
                  className="studio-btn-3d inline-flex min-h-[52px] w-full sm:w-auto items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-b from-amber-400 to-amber-500 px-8 text-sm sm:text-base font-black text-slate-950 disabled:opacity-45"
                >
                  {autopilotRunning || analyzing ? (
                    <>
                      <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                      <span>در حال اجرای اتوپایلت...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-5 w-5" aria-hidden="true" />
                      <span>شروع اتوپایلت کامل</span>
                    </>
                  )}
                </button>
              </div>

              {/* Compact Quick Style, Hook & Edit Energy Picker */}
              <div
                data-testid="zen-quick-style-picker"
                className="mx-auto max-w-3xl rounded-2xl border border-white/[0.08] bg-[#080B12]/80 px-3.5 py-3 space-y-2.5 text-right"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-300">سبک تدوین و ریتم:</span>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: 'viral_energy', label: 'سریع + پرانرژی (۲.۵s قلاب)' },
                        { id: 'balanced_podcast', label: 'متعادل پادکستی' },
                        { id: 'max_shock', label: 'شوک وایرال حداکثری' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`zen-edit-preset-${opt.id}`}
                        onClick={() => {
                          setQuickEditPreset(opt.id);
                          onChangeSettings(buildZenQuickEditPresetPatch(opt.id).settingsPatch);
                        }}
                        className={`rounded-lg border px-2.5 py-1 text-[10px] sm:text-[11px] font-bold transition-colors ${
                          quickEditPreset === opt.id
                            ? 'border-amber-400/70 bg-amber-500/20 text-amber-200'
                            : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1.5 border-t border-white/[0.06]">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-[11px] font-bold text-slate-400">رنگ زیرنویس:</span>
                    <div className="flex flex-wrap gap-1">
                      {(
                        [
                          { id: 'amber_pop', label: 'طلایی پاپ' },
                          { id: 'cyan_punch', label: 'فیروزه‌ای' },
                          { id: 'pure_contrast', label: 'سفید خالص' },
                        ] as const
                      ).map((pal) => (
                        <button
                          key={pal.id}
                          type="button"
                          onClick={() =>
                            onChangeSettings({
                              captionPalette: pal.id,
                              captionMotionStyle: 'word_pop',
                            })
                          }
                          className={`rounded-lg border px-2 py-1 text-[10px] font-bold transition-colors ${
                            settings.captionPalette === pal.id
                              ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                              : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {pal.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-[11px] font-bold text-slate-400">تنظیم قلاب:</span>
                    <div className="flex flex-wrap gap-1">
                      {TUNING_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setQuickHookPreset(preset.id);
                            onChangeTuning(preset.config);
                          }}
                          className={`rounded-lg border px-2 py-1 text-[10px] font-bold transition-colors ${
                            quickHookPreset === preset.id
                              ? 'border-sky-400/70 bg-sky-500/20 text-sky-200'
                              : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {preset.id === 'viral_balanced'
                            ? 'بالانس وایرال'
                            : preset.id === 'max_controversy'
                              ? 'جنجال حداکثری'
                              : 'تحلیلی'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Minimal Termux 1-liner when offline */}
              {!mobileBridgeOnline && !autopilotRunning && (
                <div className="mx-auto max-w-xl space-y-2.5 text-right">
                  <div className="rounded-xl border border-white/10 bg-[#080B12]/90 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-[11px] font-bold text-amber-300">
                        برای برش خودکار روی همین گوشی فقط این یک دستور را در Termux بزن:
                      </div>
                      <code dir="ltr" className="block text-[11px] font-mono-num text-emerald-300 truncate">
                        {LOCAL_CMD}
                      </code>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleCopyLocalCmd()}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 text-[11px] font-bold text-slate-100 hover:bg-white/10"
                      >
                        {copiedCmd ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                            <span>کپی شد</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>کپی</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        data-testid="zen-toggle-notunnel-help-btn"
                        onClick={() => setShowNoTunnelHelp((prev) => !prev)}
                        className="inline-flex h-8 items-center rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 text-[11px] font-bold text-amber-200 hover:bg-amber-500/20"
                      >
                        {showNoTunnelHelp ? 'بستن راهنما' : 'قطع است؟ راهنما'}
                      </button>
                    </div>
                  </div>
                  {showNoTunnelHelp && (
                    <TermuxRecoveryCard
                      testId="zen-notunnel-recovery-card"
                      guide={noTunnelGuide}
                      compact
                      testing={testingTermux}
                      onRetryTest={onTestTermuxBridge}
                    />
                  )}
                </div>
              )}

              {/* Partial failure recovery bar (only appears when saved clips exist) */}
              {partialRecovery && onResumeAutopilot && !autopilotRunning && (
                <div
                  data-testid="zen-partial-recovery-bar"
                  className="mx-auto max-w-xl rounded-2xl border border-amber-400/35 bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-right"
                >
                  <div className="min-w-0 text-xs text-amber-100 leading-relaxed">
                    {partialRecovery.summaryFa}
                  </div>
                  <button
                    type="button"
                    data-testid="zen-resume-partial-btn"
                    onClick={onResumeAutopilot}
                    className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 text-xs font-black text-slate-950 hover:bg-amber-300"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>ادامه فقط باقی‌مانده‌ها</span>
                  </button>
                </div>
              )}

              {/* Live Autopilot Progress */}
              {(autopilotRunning || autopilotStatus || analyzeError) && (
                <div className="mx-auto max-w-xl rounded-2xl border border-white/10 bg-[#080B12] p-4 space-y-2.5 text-right">
                  {analyzeError && !autopilotRunning ? (
                    <div className="space-y-2.5">
                      <p className="text-xs font-semibold text-rose-300 leading-relaxed">
                        {analyzeError}
                      </p>
                      <TermuxRecoveryCard
                        testId="zen-error-recovery-card"
                        guide={noTunnelGuide}
                        compact
                        testing={testingTermux}
                        onRetryTest={onTestTermuxBridge}
                      />
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-amber-200 truncate">
                          {autopilotStatus || 'در حال آماده‌سازی...'}
                        </span>
                        {autopilotRunning && (
                          <button
                            type="button"
                            onClick={onCancelAutopilot}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-300 hover:text-rose-200 shrink-0"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>توقف</span>
                          </button>
                        )}
                      </div>
                      {autopilotTransfer && (autopilotTransfer.percent ?? 0) > 0 && (
                        <div className="space-y-1">
                          <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-l from-amber-400 to-emerald-400 transition-all"
                              style={{ width: `${Math.min(100, autopilotTransfer.percent ?? 0)}%` }}
                            />
                          </div>
                          <div className="flex justify-between text-[10px] font-mono-num text-slate-400">
                            <span>{Math.round(autopilotTransfer.percent ?? 0)}%</span>
                            <span>{autopilotTransfer.label || 'در حال انتقال...'}</span>
                          </div>
                        </div>
                      )}
                      {autopilotQueueItems.length > 0 && (
                        <div className="space-y-1 pt-1">
                          {autopilotQueueItems.map((q) => (
                            <div
                              key={q.id}
                              className="flex items-center justify-between gap-2 text-[11px] text-slate-300"
                            >
                              <span className="truncate">{q.label}</span>
                              <span className="shrink-0 font-mono-num text-emerald-300">
                                {q.status === 'done'
                                  ? 'آماده'
                                  : q.status === 'running'
                                    ? 'در حال برش'
                                    : q.status === 'error'
                                      ? 'خطا'
                                      : 'در صف'}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* Subtle quiet utility links */}
              <div className="flex flex-wrap items-center justify-center gap-4 pt-1 text-[11px] text-slate-400">
                <button
                  type="button"
                  onClick={onTriggerUpload}
                  className="inline-flex items-center gap-1 hover:text-amber-300 transition-colors"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>آپلود ویدیو آماده</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenChannelManager}
                  className="hover:text-amber-300 transition-colors"
                >
                  تغییر کانال ({activeChannel?.title || 'سهیل اقتصادی'})
                </button>
                <button
                  type="button"
                  onClick={onGenerateSample}
                  className="hover:text-amber-300 transition-colors"
                >
                  تست سریع با ویدیوی نمونه
                </button>
              </div>
            </div>

            {/* Clean Visual Episode Card Gallery */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-extrabold text-slate-200">
                  اپیزودهای {activeChannel?.title || 'سهیل اقتصادی'}
                </h2>
                <button
                  type="button"
                  onClick={onRefreshFeed}
                  disabled={feedLoading}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-400 hover:text-amber-300 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${feedLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>تازه‌سازی</span>
                </button>
              </div>

              {episodes.length === 0 ? (
                <div className="studio-card p-10 text-center text-xs text-slate-400">
                  در حال دریافت اپیزودهای کانال...
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                  {episodes.slice(0, 12).map((ep) => {
                    const isSelected = selectedEpisode?.videoId === ep.videoId;
                    return (
                      <button
                        key={ep.videoId}
                        type="button"
                        data-testid={`zen-ep-${ep.videoId}`}
                        onClick={() => onSelectEpisode(ep)}
                        className={`studio-card-3d group overflow-hidden text-right transition-all ${
                          isSelected
                            ? 'ring-2 ring-amber-400 border-amber-400/70'
                            : 'hover:border-white/25'
                        }`}
                      >
                        <div className="relative aspect-video w-full overflow-hidden bg-slate-900">
                          {ep.thumbnailUrl && (
                            <img
                              src={ep.thumbnailUrl}
                              alt={ep.title}
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                            />
                          )}
                          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />
                          {isSelected && (
                            <span className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 rounded-full bg-amber-400 px-2.5 py-0.5 text-[10px] font-black text-slate-950 shadow">
                              <Check className="h-3 w-3" aria-hidden="true" />
                              انتخاب شد
                            </span>
                          )}
                        </div>
                        <div className="p-3.5 space-y-1">
                          <div className="text-xs font-extrabold text-slate-100 line-clamp-2 leading-snug">
                            {ep.title}
                          </div>
                          <div className="text-[10px] font-mono-num text-slate-400">
                            {ep.publishedAt ? new Date(ep.publishedAt).toLocaleDateString('fa-IR') : ''}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}

        {/* STAGE 2: WATCH EACH SHORT WITH SOUND + INLINE AI CHAT-TO-EDIT */}
        {stage === 'review' && (
          <section className="space-y-5 studio-enter">
            {candidates.length === 0 ? (
              <div className="studio-card p-12 text-center space-y-4">
                <p className="text-sm font-bold text-slate-200">
                  هنوز شورتسی ساخته نشده است.
                </p>
                <button
                  type="button"
                  onClick={() => setStage('pick')}
                  className="inline-flex min-h-[42px] items-center justify-center rounded-xl bg-amber-400 px-5 text-xs font-black text-slate-950"
                >
                  برگشت به انتخاب اپیزود
                </button>
              </div>
            ) : (
              <>
                {/* Short Selector Strip */}
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                  {candidates.map((c, idx) => {
                    const isActive = activeCandidate?.id === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        data-testid={`zen-short-tab-${idx}`}
                        onClick={() => onSelectActiveClip(c.id)}
                        className={`shrink-0 rounded-2xl border px-3.5 py-2.5 text-right transition-all min-w-[165px] max-w-[230px] ${
                          isActive
                            ? 'border-amber-400 bg-amber-500/15 text-white shadow-lg shadow-amber-500/10'
                            : 'border-white/10 bg-[#0D121C] text-slate-300 hover:border-white/25'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[10px] font-bold">
                          <span className="text-amber-300">شورت {idx + 1}</span>
                          <span className="font-mono-num text-emerald-300">
                            {formatTimecode(c.endSec - c.startSec)}
                          </span>
                        </div>
                        <div className="mt-1 text-xs font-extrabold truncate">
                          {c.hookHeadline}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Compact active protection status bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2 text-[11px] text-emerald-200">
                  <div className="inline-flex items-center gap-1.5 font-bold">
                    <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                    <span>
                      {transformShieldEnabled
                        ? 'سپر کپی‌رایت + ۵ ایجنت فعال · برش کوتاه و ۶ استیکر خودکار'
                        : 'آماده اعمال سپر کپی‌رایت، ۵ ایجنت و ۶ استیکر در رندر نهایی'}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono-num text-emerald-300">
                    {anySourceReady ? 'برش ویدیویی آماده پخش' : 'نیاز به دریافت برش ویدیویی'}
                  </span>
                </div>

                {/* Main 2-Column Cinema Preview + Inline Chat-to-Edit */}
                {activeCandidate && (
                  <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
                    {/* Vertical 9:16 Live Video + Audio Preview */}
                    <div className="lg:col-span-6">
                      <VerticalPreviewCanvas
                        candidate={activeCandidate}
                        mediaSource={activeSource}
                        youtubeVideoId={activeYoutubeId}
                        settings={settings}
                        subtitles={subtitles}
                        seekRequestSec={seekSec}
                        onSeekHandled={() => setSeekSec(null)}
                        totalDurationSec={Math.max(10, activeCandidate.endSec - activeCandidate.startSec)}
                      />
                    </div>

                    {/* Single Clean Inline Chat-to-Edit Panel */}
                    <div className="lg:col-span-6 space-y-4">
                      <div className="studio-card p-4 sm:p-5 flex flex-col gap-3 min-h-[420px]">
                        <div className="flex items-center gap-2 border-b border-white/[0.08] pb-3">
                          <MessageSquare className="h-4 w-4 text-amber-400" aria-hidden="true" />
                          <div className="min-w-0">
                            <div className="text-xs sm:text-sm font-extrabold text-slate-100 truncate">
                              چت ویرایش همین شورت
                            </div>
                            <div className="text-[10px] text-slate-400 truncate">
                              {activeCandidate.hookHeadline}
                            </div>
                          </div>
                        </div>

                        {/* Quick-tap edit chips */}
                        <div className="flex flex-wrap gap-1.5">
                          {[
                            'تیتر بالای ویدیو رو کوتاه‌تر و جنجالی‌تر کن',
                            'رنگ زیرنویس رو فیروزه‌ای کن',
                            '۶ استیکر تعاملی خودکار بچین',
                          ].map((chip) => (
                            <button
                              key={chip}
                              type="button"
                              disabled={chatSending}
                              onClick={() => void handleSendChatEdit(chip)}
                              className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[10px] font-bold text-slate-300 hover:border-amber-400/50 hover:text-amber-200 transition-colors"
                            >
                              {chip}
                            </button>
                          ))}
                          <button
                            type="button"
                            data-testid="zen-trim-fillers-btn"
                            onClick={() => {
                              const { segments: nextSubs, removedCount } = stripPersianFillerWords(subtitles);
                              onChangeSubtitles(nextSubs);
                              if (activeCandidate) {
                                setChatByClip((prev) => ({
                                  ...prev,
                                  [activeCandidate.id]: [
                                    ...(prev[activeCandidate.id] || activeChat),
                                    {
                                      id: `filler-${Date.now()}`,
                                      role: 'assistant',
                                      text:
                                        removedCount > 0
                                          ? `${removedCount} مکث/کلمه اضافه («اِه / امم») از زیرنویس حذف شد و تراز صدا (-14 LUFS) فعال ماند.`
                                          : 'کلمه اضافه («اِه / امم») در زیرنویس پیدا نشد؛ ریتم و تراز صدا (-14 LUFS) آماده است.',
                                    },
                                  ],
                                }));
                              }
                            }}
                            className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/20 transition-colors"
                          >
                            حذف «اِه / امم» از زیرنویس
                          </button>
                        </div>

                        {/* Messages */}
                        <div className="flex-1 max-h-[260px] overflow-y-auto space-y-2.5 pl-1">
                          {activeChat.map((m) => (
                            <div
                              key={m.id}
                              className={`rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                                m.role === 'user'
                                  ? 'mr-6 bg-amber-500/20 border border-amber-400/35 text-amber-100'
                                  : 'ml-6 bg-[#080B12] border border-white/[0.08] text-slate-200'
                              }`}
                            >
                              {m.text}
                            </div>
                          ))}
                          {chatSending && (
                            <div className="ml-6 inline-flex items-center gap-2 rounded-2xl bg-[#080B12] border border-white/[0.08] px-3.5 py-2 text-xs text-slate-400">
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" aria-hidden="true" />
                              <span>در حال اعمال تغییر...</span>
                            </div>
                          )}
                          <div ref={chatEndRef} />
                        </div>

                        {/* Input */}
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleSendChatEdit();
                          }}
                          className="flex items-center gap-2 pt-2 border-t border-white/[0.08]"
                        >
                          <input
                            type="text"
                            data-testid="zen-chat-edit-input"
                            value={chatInput}
                            onChange={(e) => setChatInput(e.target.value)}
                            placeholder="مثلاً: ثانیه ۱۲ تیتر را عوض کن یا زوم را خاموش کن..."
                            className="min-h-[44px] flex-1 rounded-xl border border-white/15 bg-[#080B12] px-3.5 text-xs text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                          />
                          <button
                            type="submit"
                            data-testid="zen-chat-edit-send-btn"
                            disabled={chatSending || !chatInput.trim()}
                            aria-label="اعمال تغییر"
                            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-400 text-slate-950 hover:bg-amber-300 disabled:opacity-45"
                          >
                            <Send className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </form>
                      </div>

                      {/* Inline slicing status / error in Stage 2 */}
                      {(autopilotRunning || analyzeError) && !anySourceReady && (
                        <div className="rounded-xl border border-white/10 bg-[#080B12] p-3 text-xs space-y-1.5 text-right">
                          {autopilotRunning && (
                            <div className="flex items-center gap-2 text-amber-200 font-bold">
                              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
                              <span className="truncate">{autopilotStatus || 'در حال دریافت برش کوتاه از Termux...'}</span>
                            </div>
                          )}
                          {analyzeError && !autopilotRunning && (
                            <p className="text-rose-300 font-semibold leading-relaxed">{analyzeError}</p>
                          )}
                        </div>
                      )}

                      {/* Approve & Render All CTA (or Termux slice recovery when !anySourceReady) */}
                      {!anySourceReady && onSliceCandidatesNow ? (
                        <button
                          type="button"
                          data-testid="zen-slice-recovery-btn"
                          disabled={autopilotRunning}
                          onClick={onSliceCandidatesNow}
                          className="studio-btn-3d inline-flex min-h-[54px] w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-sky-400 to-sky-500 px-6 text-sm sm:text-base font-black text-slate-950 disabled:opacity-50"
                        >
                          {autopilotRunning ? (
                            <>
                              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                              <span>در حال دریافت برش‌های کوتاه از Termux...</span>
                            </>
                          ) : (
                            <>
                              <Download className="h-5 w-5" aria-hidden="true" />
                              <span>دریافت برش‌های ویدیویی این شورت‌ها از Termux</span>
                            </>
                          )}
                        </button>
                      ) : (
                        <button
                          type="button"
                          data-testid="zen-approve-render-btn"
                          disabled={batchSubmitting || !anySourceReady}
                          onClick={handleConfirmAndRenderAll}
                          className="studio-btn-3d inline-flex min-h-[54px] w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-amber-400 to-amber-500 px-6 text-sm sm:text-base font-black text-slate-950 disabled:opacity-45"
                        >
                          <Film className="h-5 w-5" aria-hidden="true" />
                          <span>
                            {batchSubmitting
                              ? 'در حال ارسال به صف رندر...'
                              : !anySourceReady
                                ? 'ابتدا ویدیو را از Termux یا آپلود دریافت کنید'
                                : `تایید همه (${candidates.length} شورت) و ساخت نهایی + انتشار`}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {/* STAGE 3: FINAL RENDERED SHORTS & MULTI-GMAIL YOUTUBE PUBLISH */}
        {stage === 'publish' && (
          <section className="space-y-5 studio-enter">
            {/* Multi-Gmail YouTube Account Card + Auto-Private Toggle */}
            <div
              data-testid="zen-youtube-account-card"
              className="studio-card p-4 sm:p-5 space-y-3.5"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-rose-500/15 border border-rose-500/35 overflow-hidden">
                    {ytChannel?.thumbnailUrl ? (
                      <img
                        src={ytChannel.thumbnailUrl}
                        alt={ytChannel.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <Video className="h-5 w-5 text-rose-400" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-extrabold text-white truncate">
                      {ytChannel ? ytChannel.title : 'اتصال به کانال یوتیوب مقصد'}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {ytChannel
                        ? `${firebaseUser?.email || ''} · آماده آپلود`
                        : firebaseUser?.email
                          ? `وارد‌شده با ${firebaseUser.email} — می‌توانید جیمیل دیگری هم انتخاب کنید`
                          : 'می‌توانید با هر جیمیل و کانال یوتیوب دیگری وارد شوید'}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    data-testid="zen-youtube-connect-btn"
                    disabled={ytAuthBusy}
                    onClick={() => void handleConnectYouTube(Boolean(firebaseUser))}
                    className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 text-xs font-extrabold text-white hover:bg-rose-500 disabled:opacity-50"
                  >
                    <Video className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {ytAuthBusy
                        ? 'در حال باز کردن گوگل...'
                        : ytChannel
                          ? 'تغییر جیمیل / کانال یوتیوب'
                          : 'انتخاب جیمیل و اتصال کانال'}
                    </span>
                  </button>
                  {firebaseUser && (
                    <button
                      type="button"
                      onClick={() => void handleDisconnectYouTube()}
                      className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-bold text-slate-300 hover:bg-white/10"
                    >
                      خروج
                    </button>
                  )}
                </div>
              </div>

              {onToggleAutoUploadPrivateToYouTube && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/[0.08]">
                  <label className="inline-flex items-center gap-2.5 cursor-pointer text-xs text-slate-200 font-semibold">
                    <input
                      type="checkbox"
                      data-testid="zen-auto-private-toggle"
                      checked={autoUploadPrivateToYouTube}
                      onChange={(e) => onToggleAutoUploadPrivateToYouTube(e.target.checked)}
                      className="h-4 w-4 accent-emerald-400 rounded"
                    />
                    <span>آپلود خودکار به‌صورت خصوصی (Private) بلافاصله بعد از اتمام رندر</span>
                  </label>
                  {autoUploadStatusMsg && (
                    <span className="text-[11px] font-semibold text-emerald-300">
                      {autoUploadStatusMsg}
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Growth Stats & Exact Iran/Tehran Peak Posting Schedule Card */}
            <div
              data-testid="zen-growth-tehran-card"
              className="studio-card p-4 sm:p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BarChart3 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <h2 className="text-xs sm:text-sm font-extrabold text-white">
                    آمار رشد و برنامه طلایی پخش (به وقت تهران)
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyTehranSchedule()}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 text-[10px] font-bold text-slate-200 hover:bg-white/10"
                  >
                    {copiedSchedule ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        <span>برنامه کپی شد</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>کپی زمان‌بندی تهران</span>
                      </>
                    )}
                  </button>
                  {onSyncYouTubeStats && (
                    <button
                      type="button"
                      data-testid="zen-sync-stats-btn"
                      disabled={syncingStats}
                      onClick={() => void handleSyncStats()}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/12 px-2.5 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${syncingStats ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>{syncingStats ? 'در حال دریافت...' : 'آمار زنده یوتیوب'}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-xl border border-white/[0.08] bg-[#080B12] p-3 text-center">
                  <div className="text-[10px] font-bold text-slate-400">شورتس‌های رندر‌شده</div>
                  <div className="mt-1 text-lg font-black font-mono-num text-white">
                    {completedJobs.length}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.08] bg-[#080B12] p-3 text-center">
                  <div className="text-[10px] font-bold text-slate-400">ارسال‌شده به یوتیوب</div>
                  <div className="mt-1 text-lg font-black font-mono-num text-amber-300">
                    {growthSummary.publishedCount}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.08] bg-[#080B12] p-3 text-center">
                  <div className="text-[10px] font-bold text-slate-400">مجموع بازدید ثبت‌شده</div>
                  <div className="mt-1 text-lg font-black font-mono-num text-emerald-300">
                    {growthSummary.totalViews.toLocaleString('fa-IR')}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.08] bg-[#080B12] p-3 text-center">
                  <div className="text-[10px] font-bold text-slate-400">میانگین ریتنشن</div>
                  <div className="mt-1 text-lg font-black font-mono-num text-sky-300">
                    {growthSummary.avgRetention > 0 ? `${growthSummary.avgRetention}%` : '—'}
                  </div>
                </div>
              </div>

              {statsSyncNotice && (
                <div className="text-[11px] font-semibold text-emerald-300">
                  {statsSyncNotice}
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-300">
                  <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>پیشنهاد هوشمند بهترین ساعت پخش در ایران (Asia/Tehran):</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {tehranPlan
                    .slice(0, Math.min(6, Math.max(3, allRenderedJobs.length || candidates.length)))
                    .map((slot, idx) => (
                      <div
                        key={slot.publishAtIso}
                        className="rounded-xl border border-white/[0.08] bg-[#080B12] px-3 py-2 text-[11px] space-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-extrabold text-slate-100">
                            شورت {idx + 1}: {slot.tehranDayFa} {slot.tehranDateFa}
                          </span>
                          <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 font-mono-num font-black text-amber-300">
                            {slot.tehranTimeStr}
                          </span>
                        </div>
                        <div className="text-[10px] font-semibold text-emerald-300">
                          {slot.windowLabelFa} · شانس دیده‌شدن {slot.expectedBoostPct}%
                        </div>
                        <div className="text-[10px] text-slate-400 leading-snug">
                          {slot.reasonFa}
                        </div>
                      </div>
                    ))}
                </div>
              </div>

              {/* Self-Learning Retention Weighting Bar */}
              <div
                data-testid="zen-retention-learning-bar"
                className="rounded-xl border border-sky-500/25 bg-sky-950/20 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
              >
                <div className="min-w-0 text-sky-100 leading-relaxed">
                  <span className="font-extrabold text-sky-300">یادگیری ریتنشن: </span>
                  {retentionRec.reasonFa}
                </div>
                {retentionRec.hasEnoughData && (
                  <button
                    type="button"
                    data-testid="zen-apply-retention-btn"
                    onClick={() => {
                      onChangeTuning(retentionRec.tuningPatch);
                      setAppliedRetention(true);
                      setTimeout(() => setAppliedRetention(false), 2500);
                    }}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-sky-400 px-3 text-[10px] font-black text-slate-950 hover:bg-sky-300"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{appliedRetention ? 'اعمال شد ✓' : 'اعمال روی ایجنت‌ها'}</span>
                  </button>
                )}
              </div>

              {/* Related Video Link Helper (Shorts -> Full Episode) */}
              {relatedVideo && (
                <div
                  data-testid="zen-related-video-card"
                  className="rounded-xl border border-white/[0.08] bg-[#080B12] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-bold text-slate-100 truncate">
                      ویدیوی اصلی برای لینک Related Video: {relatedVideo.title}
                    </div>
                    <div className="text-[10px] text-slate-400 leading-snug">
                      {relatedVideo.studioStepsFa}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard?.writeText(relatedVideo.videoUrl);
                        setCopiedRelated(true);
                        setTimeout(() => setCopiedRelated(false), 1800);
                      } catch {
                        // ignore clipboard errors
                      }
                    }}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 text-[10px] font-bold text-slate-100 hover:bg-white/10"
                  >
                    {copiedRelated ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        <span>لینک کپی شد</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>کپی لینک اپیزود</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>

            {ytError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200">
                {ytError}
              </div>
            )}
            {coverNotice && (
              <div className="rounded-xl border border-amber-500/35 bg-amber-950/25 p-3 text-xs text-amber-200">
                {coverNotice}
              </div>
            )}

            {/* Rendered Videos Grid */}
            {allRenderedJobs.length === 0 ? (
              <div className="studio-card p-12 text-center space-y-4">
                <p className="text-sm font-bold text-slate-200">
                  هنوز خروجی نهایی رندر نشده است.
                </p>
                <button
                  type="button"
                  onClick={() => setStage(candidates.length > 0 ? 'review' : 'pick')}
                  className="inline-flex min-h-[42px] items-center justify-center rounded-xl bg-amber-400 px-5 text-xs font-black text-slate-950"
                >
                  {candidates.length > 0 ? 'برگشت به بازبینی شورت‌ها' : 'انتخاب اپیزود'}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {allRenderedJobs.map((job, jobIdx) => {
                  const isDone = job.status === 'done' && Boolean(job.outputUrl);
                  const abPack = abCoversByClipId[job.clipId];
                  const selectedVar = abPack?.selected || 'A';
                  const activeCoverObj =
                    abPack && (selectedVar === 'B' ? abPack.variantB : abPack.variantA);
                  const coverUrl =
                    activeCoverObj?.thumbnailUrl || coverUrlByClipId[job.clipId] || job.coverUrl;
                  const slot = tehranPlan[jobIdx];
                  const busyCover = coverBusyClipId === job.clipId;

                  return (
                    <div key={job.jobId} className="studio-card overflow-hidden flex flex-col">
                      <div className="relative aspect-[9/16] bg-black flex items-center justify-center">
                        {isDone ? (
                          <video
                            src={job.outputUrl}
                            poster={coverUrl}
                            controls
                            playsInline
                            className="h-full w-full object-contain bg-black"
                          />
                        ) : (
                          <div className="p-6 text-center space-y-3 w-full">
                            <Loader2
                              className={`h-7 w-7 mx-auto text-amber-400 ${
                                job.status === 'error' ? 'hidden' : 'animate-spin'
                              }`}
                              aria-hidden="true"
                            />
                            <div className="text-xs font-bold text-slate-200">
                              {job.status === 'error'
                                ? job.error || 'خطا در رندر'
                                : job.message || 'در حال رندر ۹:۱۶...'}
                            </div>
                            {job.status !== 'error' && (
                              <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                                <div
                                  className="h-full bg-amber-400 transition-all"
                                  style={{ width: `${job.progress}%` }}
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="p-4 space-y-3 mt-auto">
                        {(() => {
                          const candForTitle = candidates.find((c) => c.id === job.clipId);
                          const titlePair = buildAbTitlePair({
                            hookHeadline: candForTitle?.hookHeadline || job.clipTitle || job.clipId,
                            youtubeSeo: candForTitle?.youtubeSeo,
                          });
                          const pickedTitleVer = titleChoiceByClipId[job.clipId] || selectedVar;
                          const shownTitle =
                            pickedTitleVer === 'B'
                              ? abPack?.variantB?.title || titlePair.titleB
                              : abPack?.variantA?.title || titlePair.titleA;
                          return (
                            <div className="space-y-1.5">
                              <div className="text-xs font-extrabold text-white truncate">
                                {shownTitle}
                              </div>
                              <div className="grid grid-cols-2 gap-1">
                                {(['A', 'B'] as const).map((tv) => (
                                  <button
                                    key={tv}
                                    type="button"
                                    data-testid={`zen-title-pick-${tv}-${jobIdx}`}
                                    onClick={() =>
                                      setTitleChoiceByClipId((prev) => ({ ...prev, [job.clipId]: tv }))
                                    }
                                    className={`rounded-md border px-1.5 py-0.5 text-[9px] font-bold truncate transition-colors ${
                                      pickedTitleVer === tv
                                        ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200'
                                        : 'border-white/10 bg-[#080B12] text-slate-400 hover:text-slate-200'
                                    }`}
                                  >
                                    تیتر {tv}: {tv === 'A' ? titlePair.angleA : titlePair.angleB}
                                  </button>
                                ))}
                              </div>
                              {slot && (
                                <div className="inline-flex items-center gap-1 rounded-md border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                                  <CalendarClock className="h-3 w-3 shrink-0" aria-hidden="true" />
                                  <span>
                                    زمان طلایی: {slot.tehranDayFa} {slot.tehranTimeStr} تهران · قلاب ۲.۵s
                                  </span>
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        {isDone && (
                          <div className="space-y-2.5">
                            {/* A/B Cover Preview Picker */}
                            {(abPack?.variantA || abPack?.variantB) && (
                              <div className="grid grid-cols-2 gap-2">
                                {(['A', 'B'] as const).map((ver) => {
                                  const vObj = ver === 'A' ? abPack?.variantA : abPack?.variantB;
                                  if (!vObj) return null;
                                  const isPicked = selectedVar === ver;
                                  return (
                                    <button
                                      key={ver}
                                      type="button"
                                      data-testid={`zen-cover-pick-${ver}-${jobIdx}`}
                                      onClick={() => handleSelectCoverVariant(job.clipId, ver)}
                                      className={`rounded-xl border overflow-hidden text-right transition-all ${
                                        isPicked
                                          ? 'border-emerald-400 ring-2 ring-emerald-400/40 bg-emerald-500/10'
                                          : 'border-white/10 bg-[#080B12] opacity-80 hover:opacity-100'
                                      }`}
                                    >
                                      <div className="relative aspect-[9/16] max-h-28 w-full bg-black overflow-hidden">
                                        <img
                                          src={vObj.thumbnailUrl}
                                          alt={`کاور ${ver}`}
                                          className="h-full w-full object-cover"
                                        />
                                        <span
                                          className={`absolute top-1 right-1 rounded px-1.5 py-0.5 text-[9px] font-black ${
                                            isPicked
                                              ? 'bg-emerald-400 text-slate-950'
                                              : 'bg-black/75 text-slate-200'
                                          }`}
                                        >
                                          طرح {ver} {isPicked ? '✓' : ''}
                                        </span>
                                      </div>
                                      <div className="px-1.5 py-1 text-[9px] font-bold text-slate-200 truncate">
                                        {vObj.title}
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            {/* Custom Idea Input for AI Cover */}
                            <input
                              type="text"
                              data-testid={`zen-cover-idea-input-${jobIdx}`}
                              value={coverIdeaByClipId[job.clipId] || ''}
                              onChange={(e) =>
                                setCoverIdeaByClipId((prev) => ({
                                  ...prev,
                                  [job.clipId]: e.target.value,
                                }))
                              }
                              placeholder="ایده یا پیشنهاد برای کاور (مثلاً: نور قرمز هشدار، حس شوک)..."
                              className="w-full min-h-[36px] rounded-lg border border-white/15 bg-[#080B12] px-2.5 text-[11px] text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                            />

                            {/* Cover Actions: Generate A/B Pair + Regenerate + Download */}
                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                data-testid={`zen-cover-ab-btn-${jobIdx}`}
                                disabled={busyCover}
                                onClick={() => void handleGenerateCover(job, { generatePair: true })}
                                className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/12 px-2 text-[10px] font-bold text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                              >
                                <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                <span>
                                  {busyCover ? 'در حال ساخت...' : 'ساخت کاور A/B'}
                                </span>
                              </button>
                              <button
                                type="button"
                                data-testid={`zen-cover-regen-btn-${jobIdx}`}
                                disabled={busyCover}
                                onClick={() =>
                                  void handleGenerateCover(job, {
                                    generatePair: false,
                                    variant: selectedVar,
                                  })
                                }
                                className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-xl border border-sky-500/40 bg-sky-500/12 px-2 text-[10px] font-bold text-sky-200 hover:bg-sky-500/20 disabled:opacity-50"
                              >
                                <RefreshCw
                                  className={`h-3.5 w-3.5 shrink-0 ${busyCover ? 'animate-spin' : ''}`}
                                  aria-hidden="true"
                                />
                                <span>ساخت دوباره ({selectedVar})</span>
                              </button>
                            </div>

                            <div className="grid grid-cols-2 gap-1.5">
                              <a
                                href={`${job.outputUrl}?download=1`}
                                download
                                className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-xl border border-white/15 bg-white/5 text-[10px] font-bold text-slate-100 hover:bg-white/10"
                              >
                                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>دانلود MP4</span>
                              </a>
                              {coverUrl ? (
                                <a
                                  href={`${coverUrl}?download=1`}
                                  download
                                  className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/12 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/20"
                                >
                                  <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>دانلود کاور ({selectedVar})</span>
                                </a>
                              ) : (
                                <span className="inline-flex min-h-[36px] items-center justify-center rounded-xl border border-white/10 bg-white/[0.02] text-[10px] text-slate-500">
                                  کاور هنوز ساخته نشده
                                </span>
                              )}
                            </div>

                            {job.youtubePublish ? (
                              <a
                                href={job.youtubePublish.url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-xs font-bold text-emerald-300"
                              >
                                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                                <span>
                                  {job.youtubePublish.publishAt
                                    ? 'زمان‌بندی شد (پخش تهران)'
                                    : `منتشر شد (${job.youtubePublish.privacyStatus})`}
                                </span>
                                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                              </a>
                            ) : (
                              <div className="grid grid-cols-3 gap-1.5">
                                <button
                                  type="button"
                                  disabled={uploadingJobId === job.jobId}
                                  onClick={() => void handleUploadJob(job, 'private')}
                                  className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl bg-slate-800 border border-slate-700 text-[10px] font-bold text-slate-100 hover:bg-slate-700 disabled:opacity-50"
                                >
                                  <UploadCloud className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                  <span>خصوصی</span>
                                </button>
                                <button
                                  type="button"
                                  data-testid={`zen-schedule-tehran-btn-${jobIdx}`}
                                  disabled={uploadingJobId === job.jobId || !slot}
                                  onClick={() => void handleUploadJob(job, 'private', slot?.publishAtIso)}
                                  className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl bg-amber-500/20 border border-amber-400/50 text-[10px] font-extrabold text-amber-200 hover:bg-amber-500/30 disabled:opacity-50"
                                >
                                  <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                  <span>{slot ? `${slot.tehranTimeStr} تهران` : 'زمان‌بندی'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={uploadingJobId === job.jobId}
                                  onClick={() => void handleUploadJob(job, 'public')}
                                  className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl bg-rose-600 text-[10px] font-extrabold text-white hover:bg-rose-500 disabled:opacity-50"
                                >
                                  <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                  <span>عمومی</span>
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
};
