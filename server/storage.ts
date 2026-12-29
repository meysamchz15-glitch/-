import fs from 'node:fs';
import path from 'node:path';
import type {
  ChatMessage,
  ClipCandidate,
  ClippedHistoryRecord,
  CrmLead,
  EpisodeSummary,
  MediaSourceInfo,
  MobileBridgeConfig,
  PortfolioEntry,
  RenderJobResult,
  SavedChannel,
  SavedVideo,
} from '../src/shared/types';
import { generatePairingCode } from '../src/utils/clipMath';

export const DATA_ROOT = path.resolve(process.cwd(), '.studio-data');
export const UPLOADS_DIR = path.resolve(DATA_ROOT, 'uploads');
export const EXPORTS_DIR = path.resolve(DATA_ROOT, 'exports');
export const WORK_DIR = path.resolve(DATA_ROOT, 'work');
export const LIBRARY_CACHE_DIR = path.resolve(DATA_ROOT, 'library-cache');
const DB_FILE = path.resolve(DATA_ROOT, 'studio-db.json');

export interface StudioDatabase {
  episodes: EpisodeSummary[];
  savedChannels: SavedChannel[];
  savedVideos: SavedVideo[];
  sources: Record<string, MediaSourceInfo>;
  candidatesByEpisode: Record<string, ClipCandidate[]>;
  clippedHistory: ClippedHistoryRecord[];
  portfolio: PortfolioEntry[];
  crmLeads: CrmLead[];
  jobs: Record<string, RenderJobResult>;
  mobileBridge: MobileBridgeConfig;
  chatHistory: ChatMessage[];
}

const DEFAULT_SAVED_CHANNELS: SavedChannel[] = [
  {
    id: 'soheileghtesadi-official',
    handle: '@SoheilEghtesadi-Official',
    title: 'Soheil Eghtesadi',
    url: 'https://www.youtube.com/@SoheilEghtesadi-Official',
    category: 'پادکست اقتصاد و بیزینس',
    addedAt: '2026-12-01T12:00:00.000Z',
    videoCount: 0,
  },
];

function createDefaultMobileBridge(): MobileBridgeConfig {
  return {
    pairingCode: generatePairingCode(),
    capturePreference: 'termux',
    ytdlnisEnabled: true,
    termuxEnabled: true,
  };
}

const DEFAULT_DB: StudioDatabase = {
  episodes: [],
  savedChannels: DEFAULT_SAVED_CHANNELS,
  savedVideos: [],
  sources: {},
  candidatesByEpisode: {},
  clippedHistory: [],
  portfolio: [
    {
      id: 'seed-port-1',
      episodeId: 'sample-ep-01',
      episodeTitle: 'قانون طلایی تصمیم‌گیری در بحران‌های کاری',
      clipTitle: 'تو الان در حالت تِست هستی! (قانون ۹۰ ثانیه)',
      startSec: 124,
      endSec: 168,
      platform: 'YouTube Shorts',
      publishedUrl: 'https://youtube.com/@SoheilEghtesadi-Official',
      views: 148200,
      milestone: '100K+',
      createdAt: '2026-12-01T14:20:00.000Z',
    },
    {
      id: 'seed-port-2',
      episodeId: 'sample-ep-02',
      episodeTitle: 'چطور ۷ سال کار اشتباه را در ۶ ماه جبران کردم؟',
      clipTitle: 'تله کمال‌گرایی که ۹۰٪ بیزینس‌ها را می‌کُشد',
      startSec: 410,
      endSec: 459,
      platform: 'Instagram Reels',
      publishedUrl: 'https://instagram.com/soheil_eghtesadi',
      views: 84500,
      milestone: '50K+',
      createdAt: '2026-12-05T18:10:00.000Z',
    },
  ],
  crmLeads: [],
  jobs: {},
  mobileBridge: createDefaultMobileBridge(),
  chatHistory: [],
};

export function ensureStudioDirs(): void {
  for (const dir of [DATA_ROOT, UPLOADS_DIR, EXPORTS_DIR, WORK_DIR, LIBRARY_CACHE_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function resolveSafePath(baseDir: string, unsafeSegment: string): string {
  const cleanName = path.basename(unsafeSegment).replace(/[^a-zA-Z0-9._-]/g, '_');
  const resolved = path.resolve(baseDir, cleanName);
  const normalizedBase = path.resolve(baseDir) + path.sep;
  if (!resolved.startsWith(normalizedBase)) {
    throw new Error('مسیر فایل نامعتبر است.');
  }
  return resolved;
}

export function readDb(): StudioDatabase {
  ensureStudioDirs();
  if (!fs.existsSync(DB_FILE)) {
    const initial = structuredClone(DEFAULT_DB);
    initial.mobileBridge = createDefaultMobileBridge();
    writeDb(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StudioDatabase>;
    const rawBridge = parsed.mobileBridge;
    const hasPairingCode = Boolean(rawBridge?.pairingCode && /^[A-Z0-9]{4,12}$/.test(rawBridge.pairingCode));
    const mobileBridge: MobileBridgeConfig = {
      pairingCode: hasPairingCode ? rawBridge!.pairingCode : generatePairingCode(),
      tunnelUrl: rawBridge?.tunnelUrl,
      lastSeenAt: rawBridge?.lastSeenAt,
      capturePreference:
        rawBridge?.capturePreference === 'ytdlnis' ||
        rawBridge?.capturePreference === 'termux' ||
        rawBridge?.capturePreference === 'screen_rec' ||
        rawBridge?.capturePreference === 'ask'
          ? rawBridge.capturePreference
          : 'termux',
      ytdlnisEnabled: rawBridge?.ytdlnisEnabled !== false,
      termuxEnabled: rawBridge?.termuxEnabled !== false,
    };
    const savedChannels =
      Array.isArray(parsed.savedChannels) && parsed.savedChannels.length > 0
        ? parsed.savedChannels
        : structuredClone(DEFAULT_SAVED_CHANNELS);
    const db: StudioDatabase = {
      episodes: Array.isArray(parsed.episodes) ? parsed.episodes : [],
      savedChannels,
      savedVideos: Array.isArray(parsed.savedVideos) ? parsed.savedVideos : [],
      sources: parsed.sources && typeof parsed.sources === 'object' ? parsed.sources : {},
      candidatesByEpisode:
        parsed.candidatesByEpisode && typeof parsed.candidatesByEpisode === 'object'
          ? parsed.candidatesByEpisode
          : {},
      clippedHistory: Array.isArray(parsed.clippedHistory) ? parsed.clippedHistory : [],
      portfolio: Array.isArray(parsed.portfolio) ? parsed.portfolio : DEFAULT_DB.portfolio,
      crmLeads: Array.isArray(parsed.crmLeads) ? parsed.crmLeads : [],
      jobs: parsed.jobs && typeof parsed.jobs === 'object' ? parsed.jobs : {},
      mobileBridge,
      chatHistory: Array.isArray(parsed.chatHistory) ? parsed.chatHistory.slice(-120) : [],
    };
    if (!hasPairingCode) {
      writeDb(db);
    }
    return db;
  } catch {
    const fresh = structuredClone(DEFAULT_DB);
    fresh.mobileBridge = createDefaultMobileBridge();
    return fresh;
  }
}

export function writeDb(db: StudioDatabase): void {
  ensureStudioDirs();
  const tempFile = path.resolve(DATA_ROOT, `studio-db.${Date.now()}.tmp`);
  fs.writeFileSync(tempFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tempFile, DB_FILE);
}

export function updateDb<T>(mutator: (db: StudioDatabase) => T): T {
  const db = readDb();
  const result = mutator(db);
  writeDb(db);
  return result;
}
