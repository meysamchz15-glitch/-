export type StudioStep = 'hunt' | 'edit' | 'export' | 'portfolio' | 'logs';

export type StudioLogLevel = 'running' | 'success' | 'warning' | 'error';

export type StudioLogSource =
  | 'client'
  | 'server'
  | 'gemini'
  | 'termux'
  | 'ffmpeg'
  | 'youtube'
  | 'system';

export interface StudioLogEntry {
  id: string;
  seq: number;
  timestamp: string;
  source: StudioLogSource;
  level: StudioLogLevel;
  stage: string;
  title: string;
  detail: string;
  cause?: string;
  suggestion?: string;
  endpoint?: string;
  httpStatus?: number;
  durationMs?: number;
  episodeId?: string;
  clipId?: string;
}

export type ChatRepairActionId =
  | 'scan_diagnostics'
  | 'test_termux_bridge'
  | 'clear_errors_and_logs'
  | 'switch_to_logs_tab'
  | 'open_termux_modal'
  | 'set_autopilot_screen_rec'
  | 'set_autopilot_termux';

export interface ChatRepairAction {
  id: ChatRepairActionId;
  label: string;
  description?: string;
  variant?: 'primary' | 'secondary' | 'warning';
}

export interface SystemDiagnosticCheck {
  id: string;
  label: string;
  status: 'ok' | 'warning' | 'error';
  detail: string;
  suggestion?: string;
}

export interface SystemDiagnosticReport {
  scannedAt: string;
  overallStatus: 'healthy' | 'degraded' | 'critical';
  checks: SystemDiagnosticCheck[];
  activeJobsCount: number;
  recentErrorsCount: number;
}

export interface BridgeHealthCheck {
  reachable: boolean;
  latencyMs?: number;
  error?: string;
  checkedAt: string;
  mode?: 'local_direct' | 'browser_tunnel' | 'server_tunnel';
  technicalCode?: string;
  version?: number;
  hasCookies?: boolean;
  storageDisplay?: string;
}

export interface LiveOperationProgress {
  active: boolean;
  title: string;
  stage: string;
  percent: number;
  speedText?: string;
  etaText?: string;
  bytesText?: string;
  elapsedSec?: number;
  tone?: 'amber' | 'emerald' | 'sky' | 'rose';
}

export interface TermuxDownloadProgress {
  downloadId: string;
  youtubeUrl: string;
  videoId?: string | null;
  status: 'starting' | 'downloading' | 'merging' | 'completed' | 'error';
  percent: number;
  downloadedText?: string;
  totalSizeText?: string;
  speedText?: string;
  etaText?: string;
  stageLabel: string;
  filePath?: string;
  fileName?: string;
  error?: string;
  startedAt: string;
  updatedAt: string;
}

export type BannerStyle = 'cinematic_dark' | 'viral_yellow' | 'modern_glass';
export type ReframeMode = 'blur_bg' | 'full_zoom';
export type AudioMode = 'clean_voice_sfx' | 'voice_sfx_bgm';
export type BgmTrackId =
  | 'doc_pulse'
  | 'tension_tick'
  | 'cinematic_rise'
  | 'phonk_drive'
  | 'lofi_warm'
  | 'synth_focus';
export type HookVfxPreset = 'none' | 'pulse_flash' | 'cinematic_vignette' | 'rgb_glitch' | 'zoom_burst';
export type CaptionPalette = 'amber_pop' | 'cyan_punch' | 'pure_contrast';
export type CaptionMotionStyle = 'classic' | 'word_pop' | 'gold_box' | 'kinetic_bold';

export interface EpisodeSummary {
  videoId: string;
  title: string;
  publishedAt: string;
  thumbnailUrl: string;
  url: string;
  channelTitle: string;
  durationHintSec?: number;
  isLiveFetched?: boolean;
  isSample?: boolean;
}

export interface MomentScores {
  viralPotential: number; // 0-100
  brandSafety: number; // Legacy numeric field (default 100); brand-safety veto removed
  verdict: 'PASS' | 'REJECT';
  rejectionReason?: string;
  hooksScore: number; // 3-second verbal hook
  adviceScore: number; // Practical life/business/parenting advice & analogies
  storyScore: number; // Relatable funny/dramatic stories
  cleanControversyScore: number; // Thought-provoking clean controversy
}

export interface GraphicCallout {
  id: string;
  text: string;
  subtext?: string;
  startSec: number; // Relative to final or clip time
  endSec: number;
  style: 'glass' | 'accent' | 'quote';
}

export interface SubtitleWord {
  word: string;
  startSec: number;
  endSec: number;
}

export interface SubtitleSegment {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
  words: SubtitleWord[];
  isEmphasis?: boolean;
}

export interface YouTubeSeoPack {
  title: string;
  titleVariations?: string[];
  titleEn?: string;
  description?: string;
  descriptionEn?: string;
  pinnedComment: string;
  pinnedCommentEn?: string;
  tags: string[];
  tagsEn?: string[];
  hashtags?: string[];
  hashtagsEn?: string[];
  targetAudience?: string;
  algorithmTips?: string[];
  madeForKids?: boolean;
  categoryId?: string;
}

export interface YouTubeChannelInfo {
  channelId: string;
  title: string;
  customUrl?: string;
  thumbnailUrl?: string;
  subscriberCount?: string;
  videoCount?: string;
}

export interface YouTubePublishRecord {
  videoId: string;
  url: string;
  privacyStatus: 'private' | 'unlisted' | 'public';
  publishAt?: string;
  publishedAt: string;
  thumbnailUploaded?: boolean;
  firstCommentPosted?: boolean;
  firstCommentId?: string;
  firstCommentText?: string;
  firstCommentError?: string;
}

export interface InstagramReelsPack {
  caption: string;
  hashtags: string[];
  coverTitle: string;
}

export type VisualMotif =
  | 'money_growth'
  | 'brain_focus'
  | 'warning_trap'
  | 'clock_pressure'
  | 'trophy_win'
  | 'degree_paper'
  | 'chart_up'
  | 'shock_meme';

export interface VisualCue {
  id: string;
  title: string;
  subtitle?: string;
  motif: VisualMotif;
  startSec: number;
  endSec: number;
  boxPosition?: 'auto' | 'upper_left' | 'upper_right';
  mediaUrl?: string;
  mediaType?: 'image' | 'video';
  libraryAssetId?: string;
  licenseNote?: string;
}

export type CtaKind =
  | 'like'
  | 'subscribe'
  | 'comment'
  | 'share'
  | 'bell'
  | 'pinned_comment';

export interface CtaOverlayCue {
  id: string;
  kind: CtaKind;
  label: string;
  startSec: number;
  endSec: number;
}

export type SfxKind =
  | 'whoosh'
  | 'pop'
  | 'boom'
  | 'ding'
  | 'riser'
  | 'boing'
  | 'shutter'
  | 'cash'
  | 'heartbeat'
  | 'glitch';

export interface SfxCue {
  id: string;
  timeSec: number;
  kind: SfxKind;
  label?: string;
  customAssetId?: string;
  customAudioUrl?: string;
}

export type LibraryMediaCategory = 'image' | 'video' | 'sfx' | 'bgm';

export interface StockLibraryItem {
  id: string;
  title: string;
  category: LibraryMediaCategory;
  provider: 'openverse' | 'wikimedia' | 'pexels' | 'pixabay' | 'freesound' | 'studio_dsp';
  license: string;
  previewUrl: string;
  downloadUrl: string;
  thumbUrl?: string;
  durationSec?: number;
  cachedAssetId?: string;
  cachedLocalUrl?: string;
  attribution?: string;
}

export interface FirstHourCheckItem {
  id: string;
  label: string;
  passed: boolean;
  hint: string;
}

export interface FirstHourDiagnostics {
  viewedVsSwipedScore: number;
  retentionLoopScore: number;
  topicalRelevanceScore: number;
  overallFirstHourScore: number;
  checks: FirstHourCheckItem[];
  recommendations: string[];
}

export interface IranPeakWindowInfo {
  tehranTimeLabel: string;
  tehranHour: number;
  tehranMinute: number;
  inPeakNow: boolean;
  activeWindowLabel: string;
  nextPeakDateStr: string;
  nextPeakTimeStr: string;
  nextPeakLabel: string;
}

export type CapturePreference = 'ask' | 'ytdlnis' | 'termux' | 'screen_rec';

export interface MobileBridgeConfig {
  pairingCode: string;
  tunnelUrl?: string;
  lastSeenAt?: string;
  capturePreference: CapturePreference;
  ytdlnisEnabled: boolean;
  termuxEnabled: boolean;
}

export type AgentId =
  | 'hook_hunter'
  | 'retention_director'
  | 'growth_strategist'
  | 'master_visual_editor'
  | 'master_audio_meme_editor';

export interface AgentProfile {
  id: AgentId;
  name: string;
  roleTitle: string;
  mission: string;
  specialistSkills: string[]; // 10+ distinct specialist skills per agent
  sharedSkillIds: string[];
}

export interface SharedConsensusSkillDef {
  id: string;
  title: string;
  description: string;
  participants: AgentId[]; // 2-6 collaborating agents
  ruleSummary: string;
}

export interface SharedSkillVote {
  skillId: string;
  skillTitle: string;
  participants: AgentId[];
  agentVotes: Array<{
    agentId: AgentId;
    agentName: string;
    score: number; // 0-100
    approved: boolean;
    note: string;
  }>;
  consensusReached: boolean;
  consensusVerdict: 'AGREED_PASS' | 'AGREED_VETO' | 'NEEDS_REVISION';
  finalScore: number;
  decisionSummary: string;
}

export interface AgentDeliberationReport {
  overallVerdict: 'CONSENSUS_PASS' | 'CONSENSUS_VETO' | 'NEEDS_REVISION';
  consensusRatePct: number; // 0-100 across shared skills
  agentScores: Record<AgentId, number>;
  sharedSkills: SharedSkillVote[]; // shared consensus outcomes
  winningSummary: string;
}

export interface ClipCandidate {
  id: string;
  episodeId: string;
  episodeTitle: string;
  hookHeadline: string;
  category: 'حکمت و بیزینس' | 'داستان و شوخی' | 'تلنگر و چالش ذهن' | 'خانواده و زندگی';
  startSec: number;
  endSec: number;
  flashForwardStartSec: number;
  flashForwardEndSec: number;
  flashForwardQuote: string;
  scores: MomentScores;
  transcriptPreview: string;
  reasonSummary: string;
  callouts: GraphicCallout[];
  visualCues?: VisualCue[];
  ctaOverlays?: CtaOverlayCue[];
  sfxCues?: SfxCue[];
  subtitles?: SubtitleSegment[];
  youtubeSeo?: YouTubeSeoPack;
  instagramPack?: InstagramReelsPack;
  agentDeliberation?: AgentDeliberationReport;
  recommendedFocusX?: number; // 0.15 - 0.85 horizontal speaker focus
  profanityIntervals?: Array<{ startSec: number; endSec: number; word?: string }>;
  status: 'candidate' | 'clipped' | 'published';
}

export type EditorPresetId = 'fast_news' | 'cinematic_wisdom' | 'energetic_comedy';

export interface EditorPresetConfig {
  id: EditorPresetId;
  title: string;
  subtitle: string;
  badge: string;
  settings: Partial<EditorSettings>;
}

export interface EditorSettings {
  reframeMode: ReframeMode;
  dynamicPunchZoom: boolean;
  jumpCutSilence: boolean;
  flashForwardHook: boolean;
  audioMode: AudioMode;
  bgmTrackId?: BgmTrackId;
  customBgmAssetId?: string;
  customBgmTitle?: string;
  bannerStyle: BannerStyle;
  captionPalette: CaptionPalette;
  watermarkHandle: string;
  showCallouts: boolean;
  showProgressBar: boolean;
  normalizeLufs: boolean;
  exportAbVariant: boolean;
  enableSfx?: boolean;
  subjectFocusX?: number;
  showVisualCues?: boolean;
  showCtaOverlays?: boolean;
  lowRamMobileMode?: boolean;
  hookVfxPreset?: HookVfxPreset;
  hookIntensity?: number; // 0.5 - 1.5
  bgmVolumePct?: number; // 5 - 35
  enableFilmGrain?: boolean;
  activePresetId?: EditorPresetId;
  captionMotionStyle?: CaptionMotionStyle;
  prependCoverFrame02s?: boolean;
  transformativeEdit?: TransformativeEditConfig;
}

export interface TransformativeEditConfig {
  enabled: boolean;
  autoColorGrade: boolean;
  dynamicFraming: boolean;
  subtleFilmTexture: boolean;
  audioMasterBoost: boolean;
  audioMicroShift?: boolean;
  antiRepeatMotion?: boolean;
  sourceAttributionBadge: boolean;
  sourceAttributionLabel?: string;
  pacingTrimTight: boolean;
  forceHookAndCallouts: boolean;
  originalAngleNote?: string;
  licenseConfirmed?: boolean;
}

export interface SavedChannel {
  id: string;
  handle: string;
  channelId?: string;
  title: string;
  url: string;
  thumbnailUrl?: string;
  category?: string;
  addedAt: string;
  lastSyncedAt?: string;
  videoCount: number;
}

export interface SavedVideo {
  videoId: string;
  channelRecordId: string;
  channelTitle: string;
  title: string;
  publishedAt: string;
  thumbnailUrl: string;
  url: string;
  durationHintSec?: number;
  isLiveFetched?: boolean;
  addedAt: string;
}

export type ClientPitchAudience = 'iran_creator' | 'diaspora_farsi' | 'english_global';

export interface ClientPitchResult {
  audience: ClientPitchAudience;
  coldDm: string;
  followUpDm: string;
  offerMessage: string;
  recommendedPrice: string;
  generatedBy: 'gemini' | 'template';
}

export type CrmLeadStage =
  | 'new'
  | 'sample_sent'
  | 'negotiating'
  | 'active_client'
  | 'archived';

export type CrmCurrency = 'TOMAN' | 'USDT';

export interface CrmLead {
  id: string;
  name: string;
  handleOrUrl: string;
  platform: 'YouTube' | 'Instagram' | 'TikTok';
  stage: CrmLeadStage;
  dealValue: number;
  currency: CrmCurrency;
  nextFollowUpDate: string; // YYYY-MM-DD
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChannelRevenueHookAngle {
  title: string;
  hookLine: string;
  whyItWorks: string;
}

export interface ChannelRevenueAnalysis {
  channelTitle: string;
  handle: string;
  targetUrl: string;
  videoCountAnalyzed: number;
  estimatedMonthlyShorts: number;
  suggestedPackageName: string;
  suggestedPriceToman: string;
  suggestedPriceUsd: string;
  estimatedMonthlyViewPotential: string;
  readinessScore: number;
  topHookAngles: ChannelRevenueHookAngle[];
  auditSummaryFa: string;
  samplePitchHeadline: string;
  generatedBy: 'gemini' | 'heuristic';
  analyzedAt: string;
}

export interface SampleAuditPack {
  channelTitle: string;
  handle: string;
  targetUrl: string;
  executiveSummary: string;
  hookIdeas: string[];
  shieldGuarantees: string[];
  recommendedTierFa: string;
  recommendedTierUsd: string;
  markdownReport: string;
}

export interface MediaSourceInfo {
  sourceId: string;
  filename: string;
  originalName: string;
  durationSec: number;
  width: number;
  height: number;
  hasAudio: boolean;
  fps: number;
  silences: SilenceInterval[];
  streamUrl: string;
  isSample?: boolean;
  isRecordedClip?: boolean;
  recordedFromRange?: { startSec: number; endSec: number };
  isTermuxRemote?: boolean;
  termuxFilePath?: string;
}

export interface SilenceInterval {
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface TimelineSegment {
  sourceStartSec: number;
  sourceEndSec: number;
  outputStartSec: number;
  outputEndSec: number;
  isFlashForward?: boolean;
}

export interface RenderJobResult {
  jobId: string;
  clipId: string;
  clipTitle?: string;
  status: 'queued' | 'probing' | 'rendering' | 'done' | 'error';
  progress: number;
  message: string;
  outputUrl?: string;
  abOutputUrl?: string;
  coverUrl?: string;
  finalDurationSec?: number;
  jumpCutsRemovedSec?: number;
  sfxCount?: number;
  error?: string;
  youtubePublish?: YouTubePublishRecord;
}

export interface ClippedHistoryRecord {
  id: string;
  episodeId: string;
  episodeTitle: string;
  startSec: number;
  endSec: number;
  hookHeadline: string;
  status: 'clipped' | 'published';
  updatedAt: string;
}

export type AbVariantLabel = 'A_HOOK' | 'B_ORIGINAL';

export interface PortfolioEntry {
  id: string;
  episodeId: string;
  episodeTitle: string;
  clipTitle: string;
  startSec: number;
  endSec: number;
  platform: 'YouTube Shorts' | 'Instagram Reels' | 'TikTok';
  publishedUrl: string;
  views: number;
  likes?: number;
  commentsCount?: number;
  viewedVsSwipedPct?: number;
  avgPercentViewed?: number;
  lastSyncedAt?: string;
  milestone: '0-10K' | '10K+' | '50K+' | '100K+';
  category?: string;
  hookStyle?: string;
  variantLabel?: AbVariantLabel;
  abPairId?: string;
  createdAt: string;
}

export interface AbVariantStatsBucket {
  variant: AbVariantLabel;
  label: string;
  count: number;
  avgViews: number;
  avgRetentionPct?: number;
  avgViewedVsSwipedPct?: number;
  hits100k: number;
}

export interface AbVariantComparison {
  variantA: AbVariantStatsBucket;
  variantB: AbVariantStatsBucket;
  winner: AbVariantLabel | 'TIE' | 'INSUFFICIENT_DATA';
  summaryFa: string;
}

export interface NextTopicRecommendation {
  topic: string;
  category: string;
  recommendedDurationSec: number;
  hookFormula: string;
  reason: string;
  confidenceScore: number;
}

export interface PromptTuningConfig {
  hookWeight: number; // 0.5-2.0
  adviceWeight: number; // 0.5-2.0
  storyWeight: number; // 0.5-2.0
  controversyWeight: number; // 0.5-2.0
  viralControversyThreshold?: number; // 40-98 (lower = catches more spicy/controversial takes)
  hookSensitivity?: number; // 40-98 (higher = stricter/punchier 3s hook boost)
  customInstructions: string;
  targetClipCount?: 3 | 4 | 5 | 6;
}

export type CoverStyleTemplate = 'shock_amber' | 'studio_dark' | 'split_neon';

export interface EditableCoverLayerState {
  template: CoverStyleTemplate;
  headline: string;
  subBadge: string;
  handle: string;
  accentColor: string;
  bgTopColor: string;
  bgBottomColor: string;
  headlineSize: number;
  headlineOffsetY: number;
  badgeOffsetY: number;
  showPortraitFrame: boolean;
}

export interface PortfolioAnalyticsBucket {
  label: string;
  count: number;
  avgViews: number;
  hits100k: number;
  maxViews: number;
  avgViewedVsSwipedPct?: number;
  avgPercentViewed?: number;
}

export interface PortfolioAnalyticsSummary {
  byDuration: PortfolioAnalyticsBucket[];
  byPlatform: PortfolioAnalyticsBucket[];
  byCategory: PortfolioAnalyticsBucket[];
  bestDurationLabel: string;
  bestPlatformLabel: string;
  avgViewedVsSwipedPct?: number;
  avgPercentViewed?: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  isError?: boolean;
  repairActions?: ChatRepairAction[];
  escalationReport?: string;
  attachedLogIds?: string[];
}

export interface YouTubeSyncedVideoStats {
  videoId: string;
  views: number;
  likes: number;
  comments: number;
  title?: string;
}

export interface SmartKeyframeItem {
  timeSec: number;
  mimeType: string;
  dataBase64: string;
}

export interface TermuxSmartPackPayload {
  ok: boolean;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  audioMimeType: string;
  audioBase64: string;
  keyframes: SmartKeyframeItem[];
}

export interface TermuxSectionSaveResult {
  ok: boolean;
  filePath: string;
  fileName: string;
  sizeMb: number;
  storageDir: string;
}

export interface UploadedShortItem {
  id: string;
  source: MediaSourceInfo;
  fileName: string;
  sizeMb: number;
  selected: boolean;
  status: 'ready' | 'analyzing' | 'rendering' | 'done' | 'error';
  stageText?: string;
  candidate?: ClipCandidate;
  renderJob?: RenderJobResult;
  error?: string;
}
