import { execFile } from 'node:child_process';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import type {
  BgmTrackId,
  BridgeHealthCheck,
  CapturePreference,
  ChatMessage,
  ClipCandidate,
  ClippedHistoryRecord,
  CoverStyleTemplate,
  CtaOverlayCue,
  EditorSettings,
  LibraryMediaCategory,
  MediaSourceInfo,
  PortfolioAnalyticsSummary,
  PortfolioEntry,
  PromptTuningConfig,
  RenderJobResult,
  SfxCue,
  StockLibraryItem,
  StudioLogEntry,
  StudioLogLevel,
  SubtitleSegment,
  SystemDiagnosticCheck,
  SystemDiagnosticReport,
  VisualCue,
  ClientPitchAudience,
  CrmCurrency,
  CrmLead,
  CrmLeadStage,
  SavedChannel,
  SavedVideo,
  SmartKeyframeItem,
} from './src/shared/types';
import {
  buildBilingualYouTubeSeo,
  buildSubtitlesFromTranscript,
  buildTimelineSegments,
  computeMobileQueueSliceWindows,
  computePortfolioAnalytics,
  deriveDefaultEditorCues,
  evaluateMultiAgentConsensus,
  extractClientYouTubeId,
  extractKeywordBrollCues,
  generatePairingCode,
  isDisallowedIpAddress,
  isValidCloudflareTunnelHostname,
  normalizeAndExtractBridgeTunnelUrl,
  parseSafeExternalVideoUrl,
  parseWebVttToTranscript,
  validateBridgeTunnelUrl,
  type MobileQueueCue,
} from './src/utils/clipMath';
import { buildSampleAuditPack } from './src/utils/revenueCrm';
import { formatGeminiErrorFa } from './src/utils/diagnostics';
import {
  extractFetchErrorDetails,
  formatBridgeFetchErrorFa,
} from './src/utils/termuxBridge';
import {
  buildCompactAnalysisVideo,
  detectMobilePlayerCrop,
  detectSilences,
  detectSyncSlateEndSec,
  embedCoverArtInMp4,
  extractAndCropClipSegment,
  extractBestSpeakerFrame,
  extractCompressedAudio,
  extractKeyframesForFraming,
  extractTimelineAudio,
  generateSamplePodcastVideo,
  normalizeUploadedMediaToMp4,
  prependCoverFrameToMp4,
  probeAudioOnly,
  probeMedia,
  renderReelsCoverPng,
  renderVerticalShort,
} from './server/ffmpegPipeline';
import {
  fetchConnectedYouTubeChannel,
  fetchYouTubeVideoStats,
  parseBearerToken,
  postFirstYouTubeComment,
  updateYouTubeVideoPrivacy,
  uploadShortToYouTube,
} from './server/youtubeUploadService';
import { buildStoredZipBuffer } from './server/zipBuilder';
import {
  analyzeAudioAndKeyframesWithGemini,
  analyzeAudioFileWithGemini,
  analyzeChannelRevenueWithGemini,
  analyzeTranscriptCaptionsWithGemini,
  analyzeVideoFileWithGemini,
  analyzeYouTubeEpisodeWithGemini,
  applyClipChatEditWithGemini,
  canonicalizeYouTubeWatchUrl,
  chatWithClipperAssistant,
  detectSubjectFocusXWithGemini,
  extractTimedSubtitlesWithGemini,
  generateAiEditDirectorPlanWithGemini,
  generateAnalyticsInsightsWithGemini,
  generateClientPitchWithGemini,
  generateCoverDesignWithGemini,
  generateSocialPackWithGemini,
  generateViralShortsThumbnail,
  pingGeminiHealth,
  resolveYouTubeTitleViaOembed,
} from './server/geminiService';
import {
  EXPORTS_DIR,
  LIBRARY_CACHE_DIR,
  UPLOADS_DIR,
  WORK_DIR,
  ensureStudioDirs,
  readDb,
  resolveSafePath,
  updateDb,
} from './server/storage';
import {
  cacheLibraryAssetToServer,
  ensureStudioLibraryAssetFile,
  searchStockLibrary,
  synthesizeBgmTrackWav,
} from './server/mediaLibrary';
import {
  attemptYtDlpDownload,
  extractYouTubeVideoId,
  fetchSoheilChannelEpisodes,
  resolveAndFetchYouTubeChannelOrVideo,
  validateYouTubeUrl,
} from './server/youtubeIngest';
import {
  beginTimedServerLog,
  clearServerLogs,
  getServerLogs,
  logStudioEvent,
} from './server/logger';
import { probeServerMediaTools } from './server/mediaTools';

const execFileAsync = promisify(execFile);
ensureStudioDirs();

const app = express();
app.set('trust proxy', 1);
app.set('etag', 'strong');
app.use(compression({ threshold: 1024 }));
app.use(express.json({ limit: '10mb' }));

const upload = multer({
  dest: UPLOADS_DIR,
  limits: {
    fileSize: 800 * 1024 * 1024, // 800 MB max
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const allowed = ['.mp4', '.mov', '.mkv', '.webm', '.m4v'];
    if (!allowed.includes(ext)) {
      cb(new Error('فرمت فایل مجاز نیست. لطفاً MP4، MOV، MKV یا WebM آپلود کنید.'));
      return;
    }
    cb(null, true);
  },
});

const uploadAudio = multer({
  dest: WORK_DIR,
  limits: {
    fileSize: 80 * 1024 * 1024, // 80 MB max
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const allowed = ['.mp3', '.m4a', '.wav', '.ogg', '.webm', '.aac'];
    if (!allowed.includes(ext)) {
      cb(new Error('فرمت فایل صوتی مجاز نیست. لطفاً MP3 یا M4A ارسال کنید.'));
      return;
    }
    cb(null, true);
  },
});

function serveRangeFile(req: Request, res: Response, filePath: string, contentType: string): void {
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: 'فایل موردنظر یافت نشد.' });
    return;
  }
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const range = req.headers.range;

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);

  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    let start: number;
    let end: number;
    if (!parts[0] && parts[1]) {
      // Suffix byte range: bytes=-N
      const suffix = Number.parseInt(parts[1], 10);
      if (Number.isNaN(suffix) || suffix <= 0) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
        return;
      }
      start = Math.max(0, fileSize - suffix);
      end = fileSize - 1;
    } else {
      start = Number.parseInt(parts[0], 10);
      const rawEnd = parts[1] ? Number.parseInt(parts[1], 10) : fileSize - 1;
      end = Number.isNaN(rawEnd) ? fileSize - 1 : Math.min(rawEnd, fileSize - 1);
    }
    if (Number.isNaN(start) || start < 0 || start >= fileSize || end < start) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Content-Length': chunkSize,
      'Content-Type': contentType,
    });
    const stream = fs.createReadStream(filePath, { start, end });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type': contentType,
    });
    const stream = fs.createReadStream(filePath);
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  }
}

async function checkYtDlpAvailable(bypassCache = false): Promise<boolean> {
  const report = await probeServerMediaTools({ bypassCache });
  return report.ytDlpAvailable;
}
void probeServerMediaTools({ bypassCache: true }).then((report) => {
  console.log(
    `[media-tools] ffmpeg=${report.ffmpeg.ready ? report.ffmpeg.version || 'ready' : `MISSING (${report.ffmpeg.error})`} | ffprobe=${report.ffprobe.ready ? report.ffprobe.version || 'ready' : `MISSING (${report.ffprobe.error})`} | yt-dlp=${report.ytDlp.ready ? report.ytDlp.version || 'ready' : `MISSING (${report.ytDlp.error})`}`
  );
});

app.get('/api/health', async (_req, res) => {
  const tools = await probeServerMediaTools({ bypassCache: true });
  res.json({
    ok: true,
    ffmpegReady: tools.ffmpegReady,
    ffprobeReady: tools.ffprobeReady,
    ytDlpAvailable: tools.ytDlpAvailable,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    youtubeApiConfigured: Boolean(process.env.YOUTUBE_API_KEY?.trim()),
    tools: {
      ffmpeg: tools.ffmpeg,
      ffprobe: tools.ffprobe,
      ytDlp: tools.ytDlp,
    },
    checkedAt: tools.checkedAt,
  });
});

app.get('/api/state', (_req, res) => {
  const db = readDb();
  res.json({
    episodes: db.episodes,
    savedChannels: db.savedChannels,
    savedVideos: db.savedVideos,
    sources: Object.values(db.sources),
    candidatesByEpisode: db.candidatesByEpisode,
    clippedHistory: db.clippedHistory,
    portfolio: db.portfolio,
    mobileBridge: db.mobileBridge,
  });
});

function resolvePublicOrigin(req: Request): string {
  const protoHeader = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = protoHeader === 'https' || protoHeader === 'http' ? protoHeader : req.protocol || 'https';
  const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
  return `${proto}://${host}`.replace(/[^a-zA-Z0-9.:/_-]/g, '');
}

function isBridgeOnline(lastSeenAt?: string): boolean {
  if (!lastSeenAt) return false;
  const ts = Date.parse(lastSeenAt);
  return Number.isFinite(ts) && Date.now() - ts < 15 * 60 * 1000;
}

async function probeTermuxBridgeHealth(tunnelUrl?: string): Promise<BridgeHealthCheck> {
  const checkedAt = new Date().toISOString();
  if (!tunnelUrl) {
    return {
      reachable: false,
      error: 'آدرس تانل Termux هنوز ثبت نشده است.',
      checkedAt,
    };
  }
  const valid = validateBridgeTunnelUrl(tunnelUrl);
  if (!valid.ok) {
    return {
      reachable: false,
      error: valid.error,
      checkedAt,
    };
  }
  const started = Date.now();
  try {
    await assertPublicExternalHost(new URL(valid.baseUrl), {
      allowProxyFallback: true,
      requireCloudflareTunnel: true,
    });
    let res: globalThis.Response | null = null;
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        res = await fetch(`${valid.baseUrl}/health`, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(6000),
        });
        break;
      } catch (fetchErr) {
        lastErr = fetchErr;
        const details = extractFetchErrorDetails(fetchErr);
        if (attempt === 0 && details.isRetryable) {
          await new Promise((resolve) => setTimeout(resolve, 400));
          continue;
        }
        throw fetchErr;
      }
    }
    if (!res) {
      throw lastErr || new Error('پاسخی از تانل دریافت نشد.');
    }
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      if (res.status === 530) {
        return {
          reachable: false,
          latencyMs,
          technicalCode: 'CF_1033',
          error:
            'Cloudflare نتوانست به تانل گوشی وصل شود (Error 1033 / HTTP 530). احتمالاً Termux بسته شده، VPN قطع شده یا شبکه موبایل اتصال تانل را قطع کرده است — روی گوشی دستور bash ~/soheil.sh را اجرا کنید.',
          checkedAt,
        };
      }
      if (res.status === 502 || res.status === 504) {
        return {
          reachable: false,
          latencyMs,
          technicalCode: `HTTP_${res.status}`,
          error: `درگاه تانل پاسخ نداد (HTTP ${res.status}). ممکن است سرویس روی Termux متوقف شده باشد یا پروکسی مسیر تانل را قطع کرده باشد.`,
          checkedAt,
        };
      }
      return {
        reachable: false,
        latencyMs,
        technicalCode: `HTTP_${res.status}`,
        error: `تانل پاسخ غیرعادی داد (HTTP ${res.status}).`,
        checkedAt,
      };
    }
    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return {
        reachable: false,
        latencyMs,
        technicalCode: 'NON_JSON',
        error: 'پاسخ تانل JSON معتبر نیست (ممکن است صفحه خطای Cloudflare یا لاگین باشد).',
        checkedAt,
      };
    }
    const payload = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    if (!payload?.ok) {
      return {
        reachable: false,
        latencyMs,
        technicalCode: 'BRIDGE_NOT_READY',
        error: 'تانل پاسخ داد اما سرویس bridge روی گوشی آماده نیست.',
        checkedAt,
      };
    }
    updateDb((d) => {
      if (d.mobileBridge.tunnelUrl === valid.baseUrl) {
        d.mobileBridge.lastSeenAt = new Date().toISOString();
      }
    });
    return {
      reachable: true,
      latencyMs,
      mode: 'server_tunnel',
      checkedAt,
    };
  } catch (err) {
    const formatted = formatBridgeFetchErrorFa(err, { tunnelUrl: valid.baseUrl });
    return {
      reachable: false,
      latencyMs: Date.now() - started,
      error: formatted.text,
      technicalCode: formatted.technicalCode,
      checkedAt,
    };
  }
}

function buildTermuxBridgeScript(pairingCode: string, origin: string): string {
  let bridgeCode = '';
  try {
    const templatePath = path.join(process.cwd(), 'server', 'bridgeTemplate.txt');
    bridgeCode = fs.readFileSync(templatePath, 'utf8');
  } catch {
    bridgeCode = `console.error('bridge template missing');`;
  }
  bridgeCode = bridgeCode
    .replace('__PAIRING_CODE__', () => pairingCode)
    .replace('__STUDIO_ORIGIN__', () => origin);

  const bridgeBase64 = Buffer.from(bridgeCode, 'utf8').toString('base64');

  return `#!/data/data/com.termux/files/usr/bin/bash
PREFIX_DIR="\${PREFIX:-/data/data/com.termux/files/usr}"
export DEBIAN_FRONTEND=noninteractive

has_apt_proc() {
  if command -v pgrep >/dev/null 2>&1; then
    pgrep -x apt >/dev/null 2>&1 || pgrep -x apt-get >/dev/null 2>&1 || pgrep -x dpkg >/dev/null 2>&1
  else
    ps -e 2>/dev/null | grep -qE '[[:space:]](apt|apt-get|dpkg)$'
  fi
}

clear_apt_locks() {
  if has_apt_proc; then
    echo ">>> Waiting up to 8s for active apt/dpkg process..."
    for _i in 1 2 3 4; do
      has_apt_proc || break
      sleep 2
    done
  fi
  if has_apt_proc; then
    echo ">>> Clearing stuck apt/dpkg lock so install cannot freeze..."
    pkill -9 -x apt >/dev/null 2>&1 || true
    pkill -9 -x apt-get >/dev/null 2>&1 || true
    pkill -9 -x dpkg >/dev/null 2>&1 || true
    pkill -9 -x http >/dev/null 2>&1 || true
    sleep 1
  fi
  rm -f \
    "\$PREFIX_DIR/var/lib/dpkg/lock-frontend" \
    "\$PREFIX_DIR/var/lib/dpkg/lock" \
    "\$PREFIX_DIR/var/lib/apt/lists/lock" \
    "\$PREFIX_DIR/var/cache/apt/archives/lock" >/dev/null 2>&1 || true
  DEBIAN_FRONTEND=noninteractive dpkg --configure -a --force-confdef --force-confold >/dev/null 2>&1 || true
}

node_works() { command -v node >/dev/null 2>&1 && node -e "process.exit(0)" >/dev/null 2>&1; }
ffmpeg_works() { command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1 && ffmpeg -version >/dev/null 2>&1; }
ytdlp_works() { command -v yt-dlp >/dev/null 2>&1 && yt-dlp --version >/dev/null 2>&1; }
ytdlp_is_recent() {
  ytdlp_works || return 1
  YT_VER=\$(yt-dlp --version 2>/dev/null | head -n1 | cut -d. -f1)
  [ -n "\$YT_VER" ] && [ "\$YT_VER" -ge 2026 ] 2>/dev/null
}
cf_works() { command -v cloudflared >/dev/null 2>&1 && cloudflared --version >/dev/null 2>&1; }

apt_cmd() {
  clear_apt_locks
  DEBIAN_FRONTEND=noninteractive apt-get \\
    -o DPkg::Lock::Timeout=15 \\
    -o Acquire::Retries=3 \\
    -o Acquire::http::Timeout=25 \\
    -o Acquire::https::Timeout=25 \\
    -o Dpkg::Options::="--force-confdef" \\
    -o Dpkg::Options::="--force-confold" "\$@"
}

apt_install_fast() {
  if command -v apt-get >/dev/null 2>&1; then
    apt_cmd install -y --no-install-recommends "\$@" && return 0
    echo ">>> Refreshing Termux package index and fixing broken packages..."
    apt_cmd update -y || true
    apt_cmd install -f -y || true
    apt_cmd install -y --no-install-recommends "\$@" && return 0
  fi
  pkg install -y "\$@" || true
}

if node_works && ffmpeg_works && ytdlp_is_recent && cf_works; then
  echo "=== All dependencies verified & working (fast boot — skipping apt) ==="
else
  echo "=== Checking & repairing Termux dependencies for Soheil Clipper Bridge ==="
  NEED_SYS_UPGRADE=0
  if command -v node >/dev/null 2>&1 && ! node_works; then
    echo ">>> Detected Termux C++ runtime mismatch on node (libc++ out of date) — upgrading base libs..."
    NEED_SYS_UPGRADE=1
  fi
  if command -v ffmpeg >/dev/null 2>&1 && ! ffmpeg_works; then
    echo ">>> Detected incomplete/broken ffmpeg — repairing dpkg and upgrading libs..."
    NEED_SYS_UPGRADE=1
  fi
  if dpkg --audit 2>/dev/null | grep -q .; then
    echo ">>> Detected unfinished dpkg packages — running repair..."
    NEED_SYS_UPGRADE=1
  fi

  clear_apt_locks
  if [ "\$NEED_SYS_UPGRADE" -eq 1 ]; then
    apt_cmd update -y || pkg update -y || true
    DEBIAN_FRONTEND=noninteractive dpkg --configure -a --force-confdef --force-confold || true
    apt_cmd install -f -y || true
    echo ">>> Upgrading Termux core packages (libc++ / openssl / libs) — please wait..."
    apt_cmd upgrade -y || true
    apt_cmd install -y libc++ || true
  fi

  if ! node_works; then
    apt_install_fast libc++ nodejs
    node_works || apt_cmd install -y --reinstall libc++ nodejs || true
  fi

  if ! ffmpeg_works; then
    apt_install_fast ffmpeg
    if ! ffmpeg_works; then
      echo ">>> Reinstalling broken ffmpeg package cleanly..."
      dpkg --remove --force-remove-reinstreq ffmpeg >/dev/null 2>&1 || true
      apt_cmd install -f -y || true
      apt_install_fast ffmpeg
    fi
  fi

  if ! ytdlp_is_recent; then
    echo ">>> Installing/updating yt-dlp for latest YouTube compatibility..."
    apt_install_fast python-yt-dlp || apt_install_fast yt-dlp
    command -v python >/dev/null 2>&1 || apt_install_fast python
    python -m pip install -U yt-dlp >/dev/null 2>&1 || pip install -U yt-dlp >/dev/null 2>&1 || true
  fi

  if ! cf_works; then
    apt_install_fast cloudflared
    if ! cf_works; then
      apt_install_fast tur-repo
      apt_install_fast cloudflared
    fi
  fi
fi

FAIL_BIN=""
node_works || FAIL_BIN="\$FAIL_BIN node"
ffmpeg_works || FAIL_BIN="\$FAIL_BIN ffmpeg"
ytdlp_works || FAIL_BIN="\$FAIL_BIN yt-dlp"
cf_works || FAIL_BIN="\$FAIL_BIN cloudflared"

if [ -n "\$FAIL_BIN" ]; then
  echo "ERROR: Required Termux dependencies failed to run:\$FAIL_BIN"
  if command -v node >/dev/null 2>&1 && ! node_works; then
    echo "--- node diagnostic output ---"
    node -v 2>&1 || true
  fi
  echo "Run this repair command in Termux:"
  echo "  pkill -9 apt apt-get dpkg || true; dpkg --configure -a; apt-get update -y && apt-get upgrade -y && apt-get install -y libc++ nodejs ffmpeg python-yt-dlp cloudflared"
  exit 1
fi

pkill -f "soheil-bridge/bridge.mjs" >/dev/null 2>&1 || true
pkill -f "127.0.0.1:8787" >/dev/null 2>&1 || true
sleep 1
if pgrep -f "soheil-bridge/bridge.mjs" >/dev/null 2>&1; then
  pkill -9 -f "soheil-bridge/bridge.mjs" >/dev/null 2>&1 || true
  sleep 1
fi

command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock || true
trap 'command -v termux-wake-unlock >/dev/null 2>&1 && termux-wake-unlock || true' EXIT
LOCAL_ONLY_FLAG=""
if [ "\${NO_TUNNEL:-0}" = "1" ] || [ "\${1:-}" = "--local-only" ]; then
  LOCAL_ONLY_FLAG="--local-only"
fi
if [ ! -d "\$HOME/storage/shared/Download" ] && command -v termux-setup-storage >/dev/null 2>&1; then
  echo ">>> درخواست مجوز ذخیره مستقیم در حافظه گوشی (Download/SoheilShorts)..."
  termux-setup-storage || true
  sleep 2
fi
mkdir -p ~/soheil-bridge
if [ -d "\$HOME/storage/shared/Download" ]; then
  mkdir -p "\$HOME/storage/shared/Download/SoheilShorts/Clips" 2>/dev/null || true
  echo ">>> پوشه ذخیره مستقیم در حافظه گوشی آماده است: Download/SoheilShorts"
else
  mkdir -p ~/outputs/clips
  echo ">>> مجوز حافظه مشترک هنوز فعال نشده؛ فایل‌ها موقتاً در ~/outputs ذخیره می‌شوند."
fi
echo "${bridgeBase64}" | base64 -d > ~/soheil-bridge/bridge.mjs

cat <<'PYEOF' > ~/soheil-bridge/download.py
import sys, os, subprocess
url = sys.argv[1] if len(sys.argv) > 1 else ''
if not url:
    print(">>> لطفا لینک یوتیوب را وارد کنید:")
    print("    python3 ~/soheil-bridge/download.py 'https://www.youtube.com/watch?v=...'")
    sys.exit(1)
home = os.path.expanduser('~')
shared_dl = os.path.join(home, 'storage', 'shared', 'Download')
if os.path.isdir(shared_dl):
    out_dir = os.path.join(shared_dl, 'SoheilShorts')
    print(f">>> ذخیره مستقیم در حافظه گوشی: {out_dir}")
else:
    out_dir = os.path.join(home, 'outputs')
    print(f">>> مجوز حافظه گوشی فعال نیست؛ ذخیره موقت در: {out_dir}")
os.makedirs(out_dir, exist_ok=True)
base_cmd = [
    'yt-dlp',
    '--newline', '--no-part', '--no-playlist',
    '--js-runtimes', 'node',
    '--socket-timeout', '30',
    '-f', 'bv*[height<=720][filesize<1500M][ext=mp4]+ba[ext=m4a]/bv*[height<=720][filesize_approx<1500M][ext=mp4]+ba[ext=m4a]/bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/best[height<=720]',
    '--merge-output-format', 'mp4',
    '-o', os.path.join(out_dir, '%(title).90B [%(id)s].%(ext)s'),
]
for ck in ['/sdcard/Download/cookies.txt', os.path.join(home, 'storage', 'shared', 'Download', 'cookies.txt'), os.path.join(home, 'soheil-bridge', 'cookies.txt'), os.path.join(home, 'cookies.txt')]:
    if os.path.exists(ck) and os.path.getsize(ck) > 20:
        base_cmd.extend(['--cookies', ck])
        print(f">>> استفاده از فایل کوکی: {ck}")
        break

rc = subprocess.run(base_cmd + [url]).returncode
if rc != 0:
    print(">>> تلاش مجدد با حل‌کننده چالش JS (ejs:github)...")
    rc = subprocess.run(base_cmd + ['--remote-components', 'ejs:github', url]).returncode

if rc == 0:
    print(f">>> دانلود کامل شد ({out_dir})! به اپ برگردید و دکمه «اسکن فایل‌های گوشی» را بزنید.")
else:
    print(">>> دانلود ناموفق بود. اگر یوتیوب خطای تایید ربات (کپچا) داد، فایل cookies.txt معتبر را در /sdcard/Download/cookies.txt قرار دهید.")
PYEOF

echo "Starting Soheil Termux Bridge v7 (Cookies + Captions + NO_TUNNEL + Smart Pack)..."
if [ -n "\$LOCAL_ONLY_FLAG" ]; then
  echo ">>> حالت سریع محلی (بدون کلادفلر - پینگ صفر) فعال شد: http://127.0.0.1:8787"
fi
NO_TUNNEL="\${NO_TUNNEL:-0}" node ~/soheil-bridge/bridge.mjs \$LOCAL_ONLY_FLAG
`;
}

app.get('/api/bridge/status', async (req, res) => {
  let db = readDb();
  const origin = resolvePublicOrigin(req);
  const code = db.mobileBridge.pairingCode;
  const scriptBody = buildTermuxBridgeScript(code, origin);
  const offlineInstallCommand = `cat <<'SOHEIL_SCRIPT_EOF' > ~/soheil.sh\n${scriptBody}\nSOHEIL_SCRIPT_EOF\nbash ~/soheil.sh`;

  const shouldProbe = Boolean(db.mobileBridge.tunnelUrl) && req.query.probe !== '0';
  let healthCheck: BridgeHealthCheck | undefined;
  let online = false;

  if (shouldProbe && db.mobileBridge.tunnelUrl) {
    healthCheck = await probeTermuxBridgeHealth(db.mobileBridge.tunnelUrl);
    online = healthCheck.reachable;
    db = readDb();
  } else {
    online = Boolean(db.mobileBridge.tunnelUrl && isBridgeOnline(db.mobileBridge.lastSeenAt));
  }

  res.json({
    bridge: db.mobileBridge,
    online,
    oneLineCommand: `curl -fsSL "${origin}/api/bridge/script.sh?code=${code}" | bash`,
    offlineInstallCommand,
    quickRestartCommand: 'bash ~/soheil.sh',
    healthCheck,
  });
});

app.post('/api/bridge/test', async (_req, res) => {
  const db = readDb();
  const log = beginTimedServerLog({
    source: 'termux',
    stage: 'بررسی سلامت پل Termux',
    title: 'پینگ مستقیم تانل Termux',
    detail: db.mobileBridge.tunnelUrl
      ? `بررسی آدرس ${db.mobileBridge.tunnelUrl}`
      : 'هنوز آدرس تانلی ثبت نشده است.',
    endpoint: '/api/bridge/test',
  });

  const healthCheck = await probeTermuxBridgeHealth(db.mobileBridge.tunnelUrl);
  if (healthCheck.reachable) {
    log.succeed({
      detail: `تانل Termux پاسخ داد (${healthCheck.latencyMs}ms). آماده دانلود برش و صوت.`,
      httpStatus: 200,
    });
  } else {
    log.fail({
      detail: healthCheck.error || 'تانل Termux در دسترس نیست.',
      cause: healthCheck.technicalCode?.startsWith('PROXY_')
        ? `پروکسی خروجی سرور AI Studio اجازه اتصال به تانل را نداد (${healthCheck.technicalCode}).`
        : 'ترموکس روی گوشی بسته شده، اینترنت قطع شده یا تانل trycloudflare منقضی شده است.',
      suggestion: healthCheck.technicalCode?.startsWith('PROXY_')
        ? 'اسکریپت جدید Termux را اجرا کنید تا مرورگر گوشی مستقیم به 127.0.0.1:8787 وصل شود.'
        : 'در Termux دستور bash ~/soheil.sh را اجرا کنید و لینک جدید را ثبت کنید.',
      httpStatus: 503,
    });
  }
  res.json({
    online: healthCheck.reachable,
    tunnelUrl: db.mobileBridge.tunnelUrl,
    healthCheck,
  });
});

app.get('/api/bridge/script.sh', (req, res) => {
  const db = readDb();
  const requestedCode = String(req.query.code || db.mobileBridge.pairingCode || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
  const pairingCode = requestedCode || db.mobileBridge.pairingCode;
  const origin = resolvePublicOrigin(req);
  const script = buildTermuxBridgeScript(pairingCode, origin);

  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(script);
});

app.post('/api/bridge/preference', (req, res) => {
  const { capturePreference, ytdlnisEnabled, termuxEnabled, regenerateCode } = req.body as {
    capturePreference?: CapturePreference;
    ytdlnisEnabled?: boolean;
    termuxEnabled?: boolean;
    regenerateCode?: boolean;
  };
  const updated = updateDb((db) => {
    if (
      capturePreference === 'ask' ||
      capturePreference === 'ytdlnis' ||
      capturePreference === 'termux' ||
      capturePreference === 'screen_rec'
    ) {
      db.mobileBridge.capturePreference = capturePreference;
    }
    if (typeof ytdlnisEnabled === 'boolean') {
      db.mobileBridge.ytdlnisEnabled = ytdlnisEnabled;
    }
    if (typeof termuxEnabled === 'boolean') {
      db.mobileBridge.termuxEnabled = termuxEnabled;
    }
    if (regenerateCode) {
      db.mobileBridge.pairingCode = generatePairingCode();
      db.mobileBridge.tunnelUrl = undefined;
      db.mobileBridge.lastSeenAt = undefined;
    }
    return db.mobileBridge;
  });
  logStudioEvent({
    source: 'termux',
    level: 'success',
    stage: 'تنظیمات دریافت موبایل',
    title: 'به‌روزرسانی ترجیحات موبایل',
    detail: `روش ترجیحی: ${updated.capturePreference} | Termux: ${updated.termuxEnabled ? 'فعال' : 'غیرفعال'}`,
    endpoint: '/api/bridge/preference',
  });
  res.json({
    bridge: updated,
    online: Boolean(updated.tunnelUrl && isBridgeOnline(updated.lastSeenAt)),
  });
});

app.post('/api/bridge/register', async (req, res) => {
  const pairingCode = String(req.body?.pairingCode || '').trim().toUpperCase();
  const rawTunnelUrl = String(req.body?.tunnelUrl || '').trim();
  const db = readDb();

  if (!pairingCode || pairingCode !== db.mobileBridge.pairingCode) {
    logStudioEvent({
      source: 'termux',
      level: 'error',
      stage: 'جفت‌سازی Termux',
      title: 'رد کد جفت‌سازی Termux',
      detail: 'کد جفت‌سازی ارسال‌شده با کد فعلی استودیو مطابقت ندارد.',
      cause: 'کد داخل ~/soheil.sh قدیمی است یا «کد جدید» زده‌اید.',
      suggestion: 'اسکریپت جدید را کپی و در Termux اجرا کنید.',
      endpoint: '/api/bridge/register',
      httpStatus: 403,
    });
    res.status(403).json({ error: 'کد جفت‌سازی ترموکس نامعتبر است.' });
    return;
  }

  const valid = normalizeAndExtractBridgeTunnelUrl(rawTunnelUrl);
  if (!valid.ok) {
    logStudioEvent({
      source: 'termux',
      level: 'warning',
      stage: 'جفت‌سازی Termux',
      title: 'فرمت لینک تانل نامعتبر یا ناقص',
      detail: valid.error,
      endpoint: '/api/bridge/register',
      httpStatus: 400,
    });
    res.status(400).json({ error: valid.error });
    return;
  }

  try {
    await assertPublicExternalHost(new URL(valid.baseUrl), {
      allowProxyFallback: true,
      requireCloudflareTunnel: true,
    });
    const bridge = updateDb((d) => {
      d.mobileBridge.tunnelUrl = valid.baseUrl;
      d.mobileBridge.lastSeenAt = new Date().toISOString();
      return d.mobileBridge;
    });
    const probe = await probeTermuxBridgeHealth(valid.baseUrl);
    if (!probe.reachable) {
      updateDb((d) => {
        if (d.mobileBridge.tunnelUrl === valid.baseUrl) {
          d.mobileBridge.lastSeenAt = undefined;
        }
      });
    }
    logStudioEvent({
      source: 'termux',
      level: probe.reachable ? 'success' : 'warning',
      stage: 'جفت‌سازی Termux',
      title: probe.reachable ? 'تانل Termux متصل و تایید شد' : 'تانل ثبت شد ولی پینگ اول پاسخ نداد',
      detail: probe.reachable
        ? `لینک ${valid.baseUrl} با تاخیر ${probe.latencyMs}ms فعال شد.`
        : `لینک ${valid.baseUrl} ثبت شد اما بررسی سلامت خطا داد: ${probe.error}`,
      endpoint: '/api/bridge/register',
      httpStatus: 200,
    });
    res.json({ ok: true, online: probe.reachable, bridge: readDb().mobileBridge, healthCheck: probe });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'ثبت آدرس تانل ترموکس ناموفق بود.';
    logStudioEvent({
      source: 'termux',
      level: 'error',
      stage: 'جفت‌سازی Termux',
      title: 'خطا در ثبت تانل Termux',
      detail: errMsg,
      endpoint: '/api/bridge/register',
      httpStatus: 400,
    });
    res.status(400).json({ error: errMsg });
  }
});

app.post('/api/bridge/fetch-section', async (req, res) => {
  const youtubeUrl = String(req.body?.youtubeUrl || '').trim();
  const startSec = Math.max(0, Math.floor(Number(req.body?.startSec ?? 0)));
  const endSec = Math.max(startSec + 5, Math.ceil(Number(req.body?.endSec ?? startSec + 35)));

  const log = beginTimedServerLog({
    source: 'termux',
    stage: 'دریافت برش ویدیو از گوشی',
    title: `دریافت برش ${startSec}s تا ${endSec}s از Termux`,
    detail: `درخواست برش ویدیوی ${youtubeUrl}`,
    endpoint: '/api/bridge/fetch-section',
  });

  const db = readDb();
  const tunnelUrl = db.mobileBridge.tunnelUrl;
  if (!tunnelUrl) {
    const msg = 'پل ترموکس هنوز به گوشی متصل نشده است. از تنظیمات دریافت موبایل، کد ترموکس را اجرا کنید یا از YTDLnis استفاده کنید.';
    log.fail({
      detail: msg,
      cause: 'آدرس تانل trycloudflare در سرور ثبت نشده است.',
      suggestion: 'در پنجره «دریافت موبایل» دستور ترموکس را اجرا کرده و لینک تانل را ثبت کنید.',
      httpStatus: 422,
    });
    res.status(422).json({ error: msg });
    return;
  }

  const valid = validateBridgeTunnelUrl(tunnelUrl);
  if (!valid.ok) {
    log.fail({ detail: valid.error, httpStatus: 400 });
    res.status(400).json({ error: valid.error });
    return;
  }

  const sourceId = `src-tmx-${Date.now()}`;
  const rawTempPath = resolveSafePath(WORK_DIR, `${sourceId}_raw.mp4`);
  const safeFilename = `${sourceId}.mp4`;
  const finalPath = resolveSafePath(UPLOADS_DIR, safeFilename);

  try {
    validateYouTubeUrl(youtubeUrl);
    await assertPublicExternalHost(new URL(valid.baseUrl), {
      allowProxyFallback: true,
      requireCloudflareTunnel: true,
    });

    const clipEndpoint = `${valid.baseUrl}/clip?url=${encodeURIComponent(youtubeUrl)}&start=${startSec}&end=${endSec}`;
    const extRes = await fetch(clipEndpoint, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'x-pairing-code': db.mobileBridge.pairingCode,
      },
      signal: AbortSignal.timeout(120000),
    });

    if (!extRes.ok || !extRes.body) {
      if (extRes.status === 530) {
        throw new Error('Cloudflare نتوانست به تانل گوشی وصل شود (Error 1033 / HTTP 530).');
      }
      throw new Error(`ترموکس گوشی در دسترس نبود یا خطا برگرداند (HTTP ${extRes.status}).`);
    }

    const maxBytes = 300 * 1024 * 1024;
    const reader = extRes.body.getReader();
    const outStream = fs.createWriteStream(rawTempPath);
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel();
            throw new Error('حجم برش دریافتی از سقف ۳۰۰ مگابایت فراتر رفت.');
          }
          outStream.write(Buffer.from(value));
        }
      }
    } finally {
      outStream.end();
      await new Promise<void>((resolve) => outStream.on('close', () => resolve()));
    }

    if (totalBytes < 4096) {
      throw new Error('فایل ویدیویی دریافتی از Termux خالی یا ۰ بایت بود. مطمئن شوید yt-dlp در گوشی آپدیت است.');
    }

    const probe = await normalizeUploadedMediaToMp4(rawTempPath, finalPath);
    const silences = await detectSilences(finalPath, Math.min(probe.durationSec, 600));

    const sourceInfo: MediaSourceInfo = {
      sourceId,
      filename: safeFilename,
      originalName: `termux_${extractYouTubeVideoId(youtubeUrl) || 'yt'}_${startSec}-${endSec}s.mp4`,
      durationSec: probe.durationSec,
      width: probe.width,
      height: probe.height,
      hasAudio: probe.hasAudio,
      fps: probe.fps,
      silences,
      streamUrl: `/api/media/stream/${sourceId}`,
      isRecordedClip: true,
      recordedFromRange: { startSec, endSec },
    };

    updateDb((d) => {
      d.sources[sourceId] = sourceInfo;
      d.mobileBridge.lastSeenAt = new Date().toISOString();
    });

    log.succeed({
      detail: `برش ${probe.durationSec.toFixed(1)} ثانیه‌ای (${(totalBytes / (1024 * 1024)).toFixed(1)}MB) از Termux دریافت و استانداردسازی شد.`,
      httpStatus: 200,
    });
    res.json({ source: sourceInfo });
  } catch (err) {
    fs.rmSync(finalPath, { force: true });
    const msg =
      err instanceof Error && err.message.toLowerCase() !== 'fetch failed' && !err.message.toLowerCase().includes('request was cancelled')
        ? err.message
        : formatBridgeFetchErrorFa(err, { tunnelUrl: valid.baseUrl }).text;
    log.fail({
      detail: msg,
      cause: 'ممکن است پروکسی سرور تانل را مسدود کرده باشد، Termux بسته شده باشد یا کد جفت‌سازی مطابقت نداشته باشد.',
      suggestion: 'اسکریپت جدید Termux را اجرا کنید تا اتصال مستقیم گوشی (127.0.0.1:8787) فعال شود، یا از YTDLnis / آپلود MP4 استفاده کنید.',
      httpStatus: 422,
    });
    res.status(422).json({ error: msg });
  } finally {
    fs.rmSync(rawTempPath, { force: true });
  }
});

app.get('/api/bridge/termux-files', async (_req, res) => {
  const db = readDb();
  const tunnelUrl = db.mobileBridge.tunnelUrl;
  if (!tunnelUrl) {
    res.json({ ok: false, offline: true, files: [], error: 'پل Termux متصل نیست.' });
    return;
  }
  const valid = validateBridgeTunnelUrl(tunnelUrl);
  if (!valid.ok) {
    res.status(400).json({ error: valid.error });
    return;
  }
  try {
    await assertPublicExternalHost(new URL(valid.baseUrl), {
      allowProxyFallback: true,
      requireCloudflareTunnel: true,
    });
    const extRes = await fetch(`${valid.baseUrl}/files`, {
      headers: { 'x-pairing-code': db.mobileBridge.pairingCode },
      signal: AbortSignal.timeout(10000),
    });
    if (!extRes.ok) {
      const errTxt = await extRes.text().catch(() => '');
      let errMsg = `پاسخ Termux ناموفق بود (HTTP ${extRes.status})`;
      try {
        const parsed = JSON.parse(errTxt) as { error?: string };
        if (parsed.error) errMsg = parsed.error;
      } catch {}
      res.status(extRes.status).json({ error: errMsg });
      return;
    }
    const data = await extRes.json();
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'ارتباط با پل Termux برقرار نشد.' });
  }
});

app.post('/api/bridge/termux-ingest-file', async (req, res) => {
  const { filePath, fileName, tuning } = req.body as {
    filePath?: string;
    fileName?: string;
    tuning?: PromptTuningConfig;
  };
  if (!filePath) {
    res.status(400).json({ error: 'مسیر فایل در Termux مشخص نشده است.' });
    return;
  }
  const db = readDb();
  const tunnelUrl = db.mobileBridge.tunnelUrl;
  if (!tunnelUrl) {
    res.status(422).json({ error: 'پل Termux متصل نیست.' });
    return;
  }
  const valid = validateBridgeTunnelUrl(tunnelUrl);
  if (!valid.ok) {
    res.status(400).json({ error: valid.error });
    return;
  }

  const log = beginTimedServerLog({
    source: 'termux',
    stage: 'تحلیل فایل محلی Termux',
    title: `استخراج صوت و تحلیل فایل ${fileName || path.basename(filePath)}`,
    detail: `مسیر گوشی: ${filePath}`,
    endpoint: '/api/bridge/termux-ingest-file',
  });

  const tempVideo = resolveSafePath(WORK_DIR, `tmx-ingest-video-${Date.now()}.mp4`);
  const tempAudio = resolveSafePath(WORK_DIR, `tmx-ingest-audio-${Date.now()}.mp3`);
  try {
    await assertPublicExternalHost(new URL(valid.baseUrl), {
      allowProxyFallback: true,
      requireCloudflareTunnel: true,
    });

    // Prefer ultra-fast Smart Pack (/termux-smart-pack: mono audio + pre-seeked JPEG keyframes)
    // to completely eliminate the 150s phone H.264 re-encoding timeout.
    type SmartPackResponse = {
      ok?: boolean;
      durationSec?: number;
      width?: number;
      height?: number;
      fps?: number;
      audioMimeType?: string;
      audioBase64?: string;
      keyframes?: SmartKeyframeItem[];
    };
    let usedSmartPack = false;
    let smartPackData: SmartPackResponse | null = null;
    try {
      const spr = await fetch(
        `${valid.baseUrl}/termux-smart-pack?path=${encodeURIComponent(filePath)}`,
        {
          headers: { 'x-pairing-code': db.mobileBridge.pairingCode },
          signal: AbortSignal.timeout(90000),
        }
      );
      if (spr.ok) {
        const parsed = (await spr.json().catch(() => null)) as SmartPackResponse | null;
        if (parsed?.ok && parsed.audioBase64) {
          smartPackData = parsed;
        }
      }
    } catch {
      smartPackData = null;
    }

    let probedWidth = smartPackData?.width || 1280;
    let probedHeight = smartPackData?.height || 720;
    let probedFps = smartPackData?.fps || 30;
    let probedDuration = smartPackData?.durationSec && smartPackData.durationSec > 0 ? smartPackData.durationSec : 0;

    if (!smartPackData) {
      try {
        const pr = await fetch(
          `${valid.baseUrl}/termux-probe?path=${encodeURIComponent(filePath)}&code=${encodeURIComponent(db.mobileBridge.pairingCode)}`,
          {
            headers: { 'x-pairing-code': db.mobileBridge.pairingCode },
            signal: AbortSignal.timeout(8000),
          }
        );
        if (pr.ok) {
          const pd = (await pr.json()) as {
            ok?: boolean;
            width?: number;
            height?: number;
            fps?: number;
            durationSec?: number;
          };
          if (pd.ok) {
            if (pd.width) probedWidth = pd.width;
            if (pd.height) probedHeight = pd.height;
            if (pd.fps) probedFps = pd.fps;
            if (pd.durationSec && pd.durationSec > 0) probedDuration = pd.durationSec;
          }
        }
      } catch {
        // keep probe fallback below
      }
    }

    const cleanTitle = fileName ? fileName.replace(/\.[^/.]+$/, '') : path.basename(filePath);
    const targetEpisodeId = `tmx-${cleanTitle.toLowerCase().replace(/[^a-z0-9_-]/g, '') || Date.now()}`;
    const portfolioSummary = computePortfolioAnalytics(db.portfolio);
    let candidates: ClipCandidate[] = [];
    let silences: Awaited<ReturnType<typeof detectSilences>> = [];

    if (smartPackData && smartPackData.audioBase64) {
      const cleanAudioB64 = smartPackData.audioBase64.replace(/^data:[^;]+;base64,/, '').trim();
      fs.writeFileSync(tempAudio, Buffer.from(cleanAudioB64, 'base64'));
      const audioProbe = await probeAudioOnly(tempAudio).catch(() => ({ durationSec: probedDuration || 60 }));
      if (probedDuration <= 0) probedDuration = audioProbe.durationSec;
      silences = await detectSilences(tempAudio, Math.min(audioProbe.durationSec || probedDuration, 3600)).catch(() => []);
      candidates = await analyzeAudioAndKeyframesWithGemini({
        audioPath: tempAudio,
        audioMimeType: smartPackData.audioMimeType || 'audio/mpeg',
        keyframes: Array.isArray(smartPackData.keyframes) ? smartPackData.keyframes : [],
        episodeId: targetEpisodeId,
        episodeTitle: cleanTitle,
        durationSec: probedDuration || audioProbe.durationSec,
        silences,
        tuning,
        clippedHistory: db.clippedHistory,
        portfolioEntries: db.portfolio,
        portfolioSummary,
      });
      usedSmartPack = true;
    } else {
      const audioRes = await fetch(
        `${valid.baseUrl}/termux-audio?path=${encodeURIComponent(filePath)}`,
        {
          headers: { 'x-pairing-code': db.mobileBridge.pairingCode },
          signal: AbortSignal.timeout(120000),
        }
      );
      if (!audioRes.ok || !audioRes.body) {
        const errTxt = await audioRes.text().catch(() => '');
        let errMsg = `HTTP ${audioRes.status}`;
        try {
          const parsed = JSON.parse(errTxt) as { error?: string };
          if (parsed.error) errMsg = parsed.error;
        } catch {}
        throw new Error(`دریافت فایل از Termux ناموفق بود (${errMsg}).`);
      }
      const audioCt = (audioRes.headers.get('content-type') || '').toLowerCase();
      if (audioCt.includes('application/json') || audioCt.includes('text/html')) {
        const errTxt = await audioRes.text().catch(() => '');
        let errMsg = 'پاسخ غیرصوتی از Termux دریافت شد.';
        try {
          const parsed = JSON.parse(errTxt) as { error?: string };
          if (parsed.error) errMsg = parsed.error;
        } catch {}
        throw new Error(errMsg);
      }
      const reader = audioRes.body.getReader();
      const outStream = fs.createWriteStream(tempAudio);
      let totalBytes = 0;
      const maxAudioBytes = 120 * 1024 * 1024;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            totalBytes += value.byteLength;
            if (totalBytes > maxAudioBytes) {
              await reader.cancel().catch(() => {});
              throw new Error('حجم فایل صوتی دریافتی از حد مجاز (۱۲۰ مگابایت) بیشتر است.');
            }
            outStream.write(Buffer.from(value));
          }
        }
        outStream.end();
        await new Promise<void>((resolve, reject) => {
          outStream.on('close', () => resolve());
          outStream.on('error', reject);
        });
      } catch (streamErr) {
        outStream.destroy();
        throw streamErr;
      }

      const audioProbe = await probeAudioOnly(tempAudio);
      if (probedDuration <= 0) probedDuration = audioProbe.durationSec;
      silences = await detectSilences(tempAudio, Math.min(audioProbe.durationSec, 3600));
      candidates = await analyzeAudioFileWithGemini({
        audioPath: tempAudio,
        episodeId: targetEpisodeId,
        episodeTitle: cleanTitle,
        durationSec: probedDuration || audioProbe.durationSec,
        silences,
        tuning,
        clippedHistory: db.clippedHistory,
        portfolioEntries: db.portfolio,
        portfolioSummary,
      });
    }

    const sourceId = `src-tmx-${Date.now()}`;
    const virtualSource: MediaSourceInfo = {
      sourceId,
      filename: fileName || path.basename(filePath),
      originalName: fileName || path.basename(filePath),
      durationSec: probedDuration || 1800,
      width: probedWidth,
      height: probedHeight,
      hasAudio: true,
      fps: probedFps,
      silences,
      streamUrl: `${valid.baseUrl}/termux-file?path=${encodeURIComponent(filePath)}&code=${encodeURIComponent(db.mobileBridge.pairingCode)}`,
      isTermuxRemote: true,
      termuxFilePath: filePath,
    };

    updateDb((d) => {
      d.sources[sourceId] = virtualSource;
      d.candidatesByEpisode[targetEpisodeId] = candidates;
    });

    log.succeed({
      detail: `${usedSmartPack ? 'تحلیل سریع بسته هوشمند (صوت + فریم‌های کلیدی)' : 'تحلیل صوت'} از گوشی انجام شد (${candidates.length} لحظه وایرال).`,
      httpStatus: 200,
    });

    res.json({
      ok: true,
      episodeId: targetEpisodeId,
      episodeTitle: cleanTitle,
      source: virtualSource,
      candidates,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'خطا در تحلیل فایل Termux';
    log.fail({ detail: msg, httpStatus: 500 });
    res.status(500).json({ error: msg });
  } finally {
    fs.rmSync(tempVideo, { force: true });
    fs.rmSync(tempAudio, { force: true });
  }
});

app.post('/api/bridge/termux-slice', async (req, res) => {
  const { filePath, startSec, endSec, clipTitle } = req.body as {
    filePath?: string;
    startSec?: number;
    endSec?: number;
    clipTitle?: string;
  };
  if (!filePath) {
    res.status(400).json({ error: 'مسیر فایل مشخص نشده است.' });
    return;
  }
  const db = readDb();
  const tunnelUrl = db.mobileBridge.tunnelUrl;
  if (!tunnelUrl) {
    res.status(422).json({ error: 'پل Termux متصل نیست.' });
    return;
  }
  const valid = validateBridgeTunnelUrl(tunnelUrl);
  if (!valid.ok) {
    res.status(400).json({ error: valid.error });
    return;
  }

  const s = Math.max(0, Math.floor(Number(startSec || 0)));
  const e = Math.max(s + 5, Math.ceil(Number(endSec || s + 35)));

  const sourceId = `src-slice-${Date.now()}`;
  const safeFilename = `${sourceId}.mp4`;
  const finalPath = resolveSafePath(UPLOADS_DIR, safeFilename);

  try {
    await assertPublicExternalHost(new URL(valid.baseUrl), {
      allowProxyFallback: true,
      requireCloudflareTunnel: true,
    });
    const extRes = await fetch(
      `${valid.baseUrl}/termux-slice?path=${encodeURIComponent(filePath)}&start=${s}&end=${e}`,
      {
        headers: { 'x-pairing-code': db.mobileBridge.pairingCode },
        signal: AbortSignal.timeout(90000),
      }
    );
    if (!extRes.ok || !extRes.body) {
      const errTxt = await extRes.text().catch(() => '');
      let errMsg = `HTTP ${extRes.status}`;
      try {
        const parsed = JSON.parse(errTxt) as { error?: string };
        if (parsed.error) errMsg = parsed.error;
      } catch {}
      throw new Error(`برش در Termux انجام نشد (${errMsg}).`);
    }
    const sliceCt = (extRes.headers.get('content-type') || '').toLowerCase();
    if (sliceCt.includes('application/json') || sliceCt.includes('text/html')) {
      const errTxt = await extRes.text().catch(() => '');
      let errMsg = 'پاسخ غیر‌ویدیویی از Termux دریافت شد.';
      try {
        const parsed = JSON.parse(errTxt) as { error?: string };
        if (parsed.error) errMsg = parsed.error;
      } catch {}
      throw new Error(errMsg);
    }
    const reader = extRes.body.getReader();
    const outStream = fs.createWriteStream(finalPath);
    let totalBytes = 0;
    const maxSliceBytes = 250 * 1024 * 1024;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxSliceBytes) {
            await reader.cancel().catch(() => {});
            throw new Error('حجم برش ویدیو از حد مجاز (۲۵۰ مگابایت) بیشتر است.');
          }
          outStream.write(Buffer.from(value));
        }
      }
      outStream.end();
      await new Promise<void>((resolve, reject) => {
        outStream.on('close', () => resolve());
        outStream.on('error', reject);
      });
    } catch (streamErr) {
      outStream.destroy();
      throw streamErr;
    }

    const probe = await probeMedia(finalPath);
    const silences = await detectSilences(finalPath, probe.durationSec);

    const sourceInfo: MediaSourceInfo = {
      sourceId,
      filename: safeFilename,
      originalName: `${clipTitle || 'برش Termux'}.mp4`,
      durationSec: probe.durationSec,
      width: probe.width,
      height: probe.height,
      hasAudio: probe.hasAudio,
      fps: probe.fps,
      silences,
      streamUrl: `/api/media/stream/${sourceId}`,
      isRecordedClip: true,
      recordedFromRange: { startSec: s, endSec: e },
    };

    updateDb((d) => {
      d.sources[sourceId] = sourceInfo;
    });

    res.json({ ok: true, source: sourceInfo });
  } catch (err) {
    fs.rmSync(finalPath, { force: true });
    res.status(500).json({ error: err instanceof Error ? err.message : 'خطا در برش فایل با Termux' });
  }
});

app.post('/api/bridge/download-termux', async (req, res) => {
  const { url } = req.body as { url?: string };
  if (!url) {
    res.status(400).json({ error: 'لینک یوتیوب ارسال نشده است.' });
    return;
  }
  const db = readDb();
  const tunnelUrl = db.mobileBridge.tunnelUrl;
  if (!tunnelUrl) {
    res.status(422).json({ error: 'پل Termux متصل نیست.' });
    return;
  }
  const valid = validateBridgeTunnelUrl(tunnelUrl);
  if (!valid.ok) {
    res.status(400).json({ error: valid.error });
    return;
  }
  try {
    await assertPublicExternalHost(new URL(valid.baseUrl), {
      allowProxyFallback: true,
      requireCloudflareTunnel: true,
    });
    const extRes = await fetch(`${valid.baseUrl}/download-episode?url=${encodeURIComponent(url)}`, {
      headers: { 'x-pairing-code': db.mobileBridge.pairingCode },
      signal: AbortSignal.timeout(10000),
    });
    const rawTxt = await extRes.text().catch(() => '');
    let parsed: { error?: string } & Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawTxt) as { error?: string } & Record<string, unknown>;
    } catch {
      if (!extRes.ok) {
        res.status(extRes.status).json({ error: `پاسخ دانلودر Termux ناموفق بود (HTTP ${extRes.status}).` });
        return;
      }
    }
    if (!extRes.ok) {
      res.status(extRes.status).json({
        error: parsed.error || `پاسخ دانلودر Termux ناموفق بود (HTTP ${extRes.status}).`,
      });
      return;
    }
    res.json(parsed);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'ارتباط با دانلودر Termux ناموفق بود.' });
  }
});

app.get('/api/bridge/download-status', async (req, res) => {
  const downloadId = typeof req.query.id === 'string' ? req.query.id.trim() : '';
  const db = readDb();
  const tunnelUrl = db.mobileBridge.tunnelUrl;
  if (!tunnelUrl) {
    res.status(422).json({ error: 'پل Termux متصل نیست.' });
    return;
  }
  const valid = validateBridgeTunnelUrl(tunnelUrl);
  if (!valid.ok) {
    res.status(400).json({ error: valid.error });
    return;
  }
  try {
    await assertPublicExternalHost(new URL(valid.baseUrl), {
      allowProxyFallback: true,
      requireCloudflareTunnel: true,
    });
    const extRes = await fetch(
      `${valid.baseUrl}/download-status?id=${encodeURIComponent(downloadId)}&code=${encodeURIComponent(db.mobileBridge.pairingCode)}`,
      {
        headers: { 'x-pairing-code': db.mobileBridge.pairingCode },
        signal: AbortSignal.timeout(7000),
      }
    );
    const data = await extRes.json().catch(() => ({}));
    if (!extRes.ok) {
      res.status(extRes.status).json(data);
      return;
    }
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'دریافت وضعیت دانلود ناموفق بود.' });
  }
});

const episodesFeedCache = new Map<string, { expiresAt: number; payload: unknown }>();
const EPISODES_CACHE_TTL_MS = 5 * 60 * 1000;

app.get('/api/channel/episodes', async (req, res) => {
  try {
    const handle =
      typeof req.query.handle === 'string' && req.query.handle.trim()
        ? req.query.handle.trim()
        : '@SoheilEghtesadi-Official';
    const forceRefresh = req.query.refresh === '1';
    const cacheKey = handle.toLowerCase();
    const cached = episodesFeedCache.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
      const snapshot = readDb();
      res.setHeader('Cache-Control', 'private, max-age=120');
      res.json({
        ...(cached.payload as Record<string, unknown>),
        savedChannels: snapshot.savedChannels,
        savedVideos: snapshot.savedVideos,
      });
      return;
    }

    const result = await fetchSoheilChannelEpisodes(handle);
    const nowIso = new Date().toISOString();
    const synced = updateDb((db) => {
      db.episodes = result.episodes;
      if (cacheKey === '@soheileghtesadi-official' && result.episodes.length > 0) {
        const recId = 'soheileghtesadi-official';
        for (const ep of result.episodes) {
          const sv: SavedVideo = {
            videoId: ep.videoId,
            channelRecordId: recId,
            channelTitle: ep.channelTitle || 'Soheil Eghtesadi',
            title: ep.title,
            publishedAt: ep.publishedAt,
            thumbnailUrl: ep.thumbnailUrl,
            url: ep.url,
            durationHintSec: ep.durationHintSec,
            isLiveFetched: ep.isLiveFetched,
            addedAt: nowIso,
          };
          const vIdx = db.savedVideos.findIndex((v) => v.videoId === sv.videoId);
          if (vIdx >= 0) {
            db.savedVideos[vIdx] = { ...db.savedVideos[vIdx], ...sv };
          } else {
            db.savedVideos.push(sv);
          }
        }
        const chIdx = db.savedChannels.findIndex((c) => c.id === recId);
        if (chIdx >= 0) {
          db.savedChannels[chIdx] = {
            ...db.savedChannels[chIdx],
            lastSyncedAt: nowIso,
            videoCount: db.savedVideos.filter((v) => v.channelRecordId === recId).length,
          };
        }
      }
      return {
        savedChannels: db.savedChannels,
        savedVideos: db.savedVideos,
      };
    });

    episodesFeedCache.set(cacheKey, {
      expiresAt: Date.now() + EPISODES_CACHE_TTL_MS,
      payload: result,
    });
    res.setHeader('Cache-Control', 'private, max-age=120');
    res.json({
      ...result,
      savedChannels: synced.savedChannels,
      savedVideos: synced.savedVideos,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'خطا در اسکن کانال یوتیوب.',
    });
  }
});

// Multi-channel & video library management
app.get('/api/channels', (_req, res) => {
  const db = readDb();
  res.json({
    savedChannels: db.savedChannels,
    savedVideos: db.savedVideos,
  });
});

app.post('/api/channels', async (req, res) => {
  try {
    const rawInput = typeof req.body?.urlOrHandle === 'string' ? req.body.urlOrHandle.trim() : '';
    const category = typeof req.body?.category === 'string' ? req.body.category.trim().slice(0, 60) : '';
    if (!rawInput) {
      res.status(400).json({ error: 'لینک ویدیو، لینک کانال یا @handle یوتیوب را وارد کنید.' });
      return;
    }

    const resolved = await resolveAndFetchYouTubeChannelOrVideo(rawInput);
    const nowIso = new Date().toISOString();

    const saved = updateDb((db) => {
      const existingIdx = db.savedChannels.findIndex(
        (c) =>
          c.id === resolved.channelRecordId ||
          (resolved.channelId && c.channelId === resolved.channelId) ||
          c.handle.toLowerCase() === resolved.handle.toLowerCase()
      );
      const recordId = existingIdx >= 0 ? db.savedChannels[existingIdx].id : resolved.channelRecordId;

      // Merge episodes into savedVideos without duplicates
      const newVideos: SavedVideo[] = resolved.episodes.map((ep) => ({
        videoId: ep.videoId,
        channelRecordId: recordId,
        channelTitle: resolved.channelTitle,
        title: ep.title,
        publishedAt: ep.publishedAt,
        thumbnailUrl: ep.thumbnailUrl,
        url: ep.url,
        durationHintSec: ep.durationHintSec,
        isLiveFetched: ep.isLiveFetched,
        addedAt: nowIso,
      }));

      for (const nv of newVideos) {
        const vIdx = db.savedVideos.findIndex((v) => v.videoId === nv.videoId);
        if (vIdx >= 0) {
          db.savedVideos[vIdx] = { ...db.savedVideos[vIdx], ...nv };
        } else {
          db.savedVideos.unshift(nv);
        }
      }

      const channelVideoCount = db.savedVideos.filter((v) => v.channelRecordId === recordId).length;
      const channelObj: SavedChannel = {
        id: recordId,
        handle: resolved.handle,
        channelId: resolved.channelId || (existingIdx >= 0 ? db.savedChannels[existingIdx].channelId : undefined),
        title: resolved.channelTitle,
        url: resolved.channelUrl,
        thumbnailUrl:
          resolved.thumbnailUrl || (existingIdx >= 0 ? db.savedChannels[existingIdx].thumbnailUrl : undefined),
        category: category || (existingIdx >= 0 ? db.savedChannels[existingIdx].category : undefined),
        addedAt: existingIdx >= 0 ? db.savedChannels[existingIdx].addedAt : nowIso,
        lastSyncedAt: nowIso,
        videoCount: channelVideoCount,
      };

      if (existingIdx >= 0) {
        db.savedChannels[existingIdx] = channelObj;
      } else {
        db.savedChannels.unshift(channelObj);
      }

      return {
        channel: channelObj,
        savedChannels: db.savedChannels,
        savedVideos: db.savedVideos,
      };
    });

    res.json({
      ...saved,
      episodes: resolved.episodes,
      addedVideo: resolved.addedVideo,
      notice: resolved.notice,
      sourceMode: resolved.sourceMode,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'ثبت کانال یا ویدیو انجام نشد.',
    });
  }
});

app.post('/api/channels/:id/sync', async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    const db = readDb();
    const ch = db.savedChannels.find((c) => c.id === id);
    if (!ch) {
      res.status(404).json({ error: 'کانال درخواستی در فهرست ذخیره‌شده یافت نشد.' });
      return;
    }
    const targetInput = ch.channelId ? `https://www.youtube.com/channel/${ch.channelId}` : ch.url || ch.handle;
    const resolved = await resolveAndFetchYouTubeChannelOrVideo(targetInput);
    const nowIso = new Date().toISOString();

    const updated = updateDb((draft) => {
      const idx = draft.savedChannels.findIndex((c) => c.id === id);
      for (const ep of resolved.episodes) {
        const sv: SavedVideo = {
          videoId: ep.videoId,
          channelRecordId: id,
          channelTitle: resolved.channelTitle || ch.title,
          title: ep.title,
          publishedAt: ep.publishedAt,
          thumbnailUrl: ep.thumbnailUrl,
          url: ep.url,
          durationHintSec: ep.durationHintSec,
          isLiveFetched: ep.isLiveFetched,
          addedAt: nowIso,
        };
        const vIdx = draft.savedVideos.findIndex((v) => v.videoId === sv.videoId);
        if (vIdx >= 0) {
          draft.savedVideos[vIdx] = { ...draft.savedVideos[vIdx], ...sv };
        } else {
          draft.savedVideos.unshift(sv);
        }
      }
      const videoCount = draft.savedVideos.filter((v) => v.channelRecordId === id).length;
      if (idx >= 0) {
        draft.savedChannels[idx] = {
          ...draft.savedChannels[idx],
          channelId: resolved.channelId || ch.channelId,
          title: resolved.channelTitle || ch.title,
          thumbnailUrl: resolved.thumbnailUrl || ch.thumbnailUrl,
          lastSyncedAt: nowIso,
          videoCount,
        };
      }
      return {
        channel: idx >= 0 ? draft.savedChannels[idx] : ch,
        savedChannels: draft.savedChannels,
        savedVideos: draft.savedVideos,
      };
    });

    res.json({
      ...updated,
      episodes: resolved.episodes,
      notice: resolved.notice,
      sourceMode: resolved.sourceMode,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'همگام‌سازی کانال ناموفق بود.',
    });
  }
});

app.delete('/api/channels/:id', (req, res) => {
  const id = String(req.params.id || '').trim();
  const removeVideos = req.query.removeVideos !== '0';
  const result = updateDb((db) => {
    const before = db.savedChannels.length;
    db.savedChannels = db.savedChannels.filter((c) => c.id !== id);
    if (removeVideos) {
      db.savedVideos = db.savedVideos.filter((v) => v.channelRecordId !== id);
    }
    return {
      removed: db.savedChannels.length < before,
      savedChannels: db.savedChannels,
      savedVideos: db.savedVideos,
    };
  });
  res.json(result);
});

app.post('/api/revenue/pitch', async (req, res) => {
  try {
    const rawAudience = String(req.body?.audience || 'iran_creator');
    const audience: ClientPitchAudience =
      rawAudience === 'diaspora_farsi' || rawAudience === 'english_global'
        ? rawAudience
        : 'iran_creator';
    const clientName = typeof req.body?.clientName === 'string' ? req.body.clientName.trim().slice(0, 80) : '';
    const sampleTitle = typeof req.body?.sampleTitle === 'string' ? req.body.sampleTitle.trim().slice(0, 120) : '';

    const pitch = await generateClientPitchWithGemini({
      audience,
      clientName,
      sampleTitle,
    });
    res.json({ pitch });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'تولید پیام فروش ناموفق بود.',
    });
  }
});

app.post('/api/revenue/analyze-channel', async (req, res) => {
  try {
    const rawInput = typeof req.body?.urlOrHandle === 'string' ? req.body.urlOrHandle.trim() : '';
    if (!rawInput) {
      res.status(400).json({ error: 'لینک یا @handle کانال هدف را وارد کنید.' });
      return;
    }

    const db = readDb();
    const matchedSaved = db.savedChannels.find(
      (c) =>
        c.url.toLowerCase() === rawInput.toLowerCase() ||
        c.handle.toLowerCase() === rawInput.toLowerCase() ||
        c.id.toLowerCase() === rawInput.toLowerCase()
    );

    let channelTitle = matchedSaved?.title || rawInput;
    let handle = matchedSaved?.handle || (rawInput.startsWith('@') ? rawInput : '@channel');
    let targetUrl = matchedSaved?.url || rawInput;
    let recentTitles: string[] = [];

    if (matchedSaved) {
      recentTitles = db.savedVideos
        .filter((v) => v.channelRecordId === matchedSaved.id)
        .map((v) => v.title)
        .slice(0, 12);
    }

    if (recentTitles.length === 0) {
      const resolved = await resolveAndFetchYouTubeChannelOrVideo(rawInput);
      channelTitle = resolved.channelTitle;
      handle = resolved.handle;
      targetUrl = resolved.channelUrl;
      recentTitles = resolved.episodes.map((e) => e.title).slice(0, 12);
    }

    const analysis = await analyzeChannelRevenueWithGemini({
      channelTitle,
      handle,
      targetUrl,
      recentTitles,
    });
    const auditPack = buildSampleAuditPack(analysis);
    res.json({ analysis, auditPack });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'تحلیل درآمد کانال انجام نشد.',
    });
  }
});

app.get('/api/revenue/crm', (_req, res) => {
  const db = readDb();
  res.json({ leads: db.crmLeads });
});

app.post('/api/revenue/crm', (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 80) : '';
  const handleOrUrl =
    typeof req.body?.handleOrUrl === 'string' ? req.body.handleOrUrl.trim().slice(0, 180) : '';
  if (!name) {
    res.status(400).json({ error: 'نام مشتری یا کانال را وارد کنید.' });
    return;
  }

  const rawStage = String(req.body?.stage || 'new');
  const stage: CrmLeadStage =
    rawStage === 'sample_sent' ||
    rawStage === 'negotiating' ||
    rawStage === 'active_client' ||
    rawStage === 'archived'
      ? rawStage
      : 'new';

  const rawCurrency = String(req.body?.currency || 'TOMAN');
  const currency: CrmCurrency = rawCurrency === 'USDT' ? 'USDT' : 'TOMAN';
  const rawPlatform = String(req.body?.platform || 'YouTube');
  const platform: CrmLead['platform'] =
    rawPlatform === 'Instagram' || rawPlatform === 'TikTok' ? rawPlatform : 'YouTube';
  const dealValue = Math.max(0, Number(req.body?.dealValue) || 0);
  const defaultFollowUp = new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10);
  const nextFollowUpDate =
    typeof req.body?.nextFollowUpDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.nextFollowUpDate.trim())
      ? req.body.nextFollowUpDate.trim()
      : defaultFollowUp;
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 320) : '';
  const nowIso = new Date().toISOString();

  const newLead: CrmLead = {
    id: `crm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    handleOrUrl: handleOrUrl || name,
    platform,
    stage,
    dealValue,
    currency,
    nextFollowUpDate,
    notes,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const leads = updateDb((db) => {
    db.crmLeads.unshift(newLead);
    return db.crmLeads;
  });
  res.status(201).json({ lead: newLead, leads });
});

app.patch('/api/revenue/crm/:id', (req, res) => {
  const id = String(req.params.id || '').trim();
  const result = updateDb((db) => {
    const idx = db.crmLeads.findIndex((l) => l.id === id);
    if (idx < 0) return null;
    const cur = db.crmLeads[idx];
    const rawStage = req.body?.stage;
    const stage: CrmLeadStage =
      rawStage === 'new' ||
      rawStage === 'sample_sent' ||
      rawStage === 'negotiating' ||
      rawStage === 'active_client' ||
      rawStage === 'archived'
        ? rawStage
        : cur.stage;
    const updated: CrmLead = {
      ...cur,
      stage,
      dealValue:
        req.body?.dealValue !== undefined ? Math.max(0, Number(req.body.dealValue) || 0) : cur.dealValue,
      currency:
        req.body?.currency === 'USDT' || req.body?.currency === 'TOMAN'
          ? req.body.currency
          : cur.currency,
      nextFollowUpDate:
        typeof req.body?.nextFollowUpDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.nextFollowUpDate.trim())
          ? req.body.nextFollowUpDate.trim()
          : cur.nextFollowUpDate,
      notes: typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 320) : cur.notes,
      updatedAt: new Date().toISOString(),
    };
    db.crmLeads[idx] = updated;
    return { lead: updated, leads: db.crmLeads };
  });

  if (!result) {
    res.status(404).json({ error: 'مشتری پیدا نشد.' });
    return;
  }
  res.json(result);
});

app.delete('/api/revenue/crm/:id', (req, res) => {
  const id = String(req.params.id || '').trim();
  const result = updateDb((db) => {
    const before = db.crmLeads.length;
    db.crmLeads = db.crmLeads.filter((l) => l.id !== id);
    return { removed: db.crmLeads.length < before, leads: db.crmLeads };
  });
  res.json(result);
});

app.post('/api/source/upload', upload.single('video'), async (req, res) => {
  const uploaded = req.file;
  if (!uploaded) {
    res.status(400).json({ error: 'فایلی دریافت نشد.' });
    return;
  }

  try {
    const ext = path.extname(uploaded.originalname).toLowerCase() || '.mp4';
    const sourceId = `src-${Date.now()}`;
    const safeFilename = `${sourceId}${ext}`;
    const finalPath = resolveSafePath(UPLOADS_DIR, safeFilename);
    fs.renameSync(uploaded.path, finalPath);

    const probe = await probeMedia(finalPath);
    const silences = await detectSilences(finalPath, Math.min(probe.durationSec, 3600));

    const sourceInfo: MediaSourceInfo = {
      sourceId,
      filename: safeFilename,
      originalName: uploaded.originalname,
      durationSec: probe.durationSec,
      width: probe.width,
      height: probe.height,
      hasAudio: probe.hasAudio,
      fps: probe.fps,
      silences,
      streamUrl: `/api/media/stream/${sourceId}`,
    };

    updateDb((db) => {
      db.sources[sourceId] = sourceInfo;
    });

    res.json({ source: sourceInfo });
  } catch (err) {
    if (uploaded?.path && fs.existsSync(uploaded.path)) {
      fs.rmSync(uploaded.path, { force: true });
    }
    res.status(400).json({
      error:
        err instanceof Error
          ? err.message
          : 'بررسی فایل ویدیویی با خطا مواجه شد. از سالم بودن صدا و تصویر فایل مطمئن شوید.',
    });
  }
});

app.post('/api/source/upload-recorded', upload.single('video'), async (req, res) => {
  const uploaded = req.file;
  if (!uploaded) {
    res.status(400).json({ error: 'فایل ضبط‌شده دریافت نشد.' });
    return;
  }

  const clipTitle =
    typeof req.body?.clipTitle === 'string' && req.body.clipTitle.trim()
      ? req.body.clipTitle.trim()
      : 'ضبط مستقیم پخش‌کننده';
  const startSec = Number(req.body?.startSec ?? 0);
  const endSec = Number(req.body?.endSec ?? 0);

  const sourceId = `src-rec-${Date.now()}`;
  const safeFilename = `${sourceId}.mp4`;
  const finalMp4Path = resolveSafePath(UPLOADS_DIR, safeFilename);

  try {
    if (!fs.existsSync(uploaded.path) || uploaded.size < 4096) {
      throw new Error('فایل دریافتی صفر بایت یا ناقص بود و رندر نشد.');
    }
    const probe = await normalizeUploadedMediaToMp4(uploaded.path, finalMp4Path);
    const silences = await detectSilences(finalMp4Path, Math.min(probe.durationSec, 600));

    const sourceInfo: MediaSourceInfo = {
      sourceId,
      filename: safeFilename,
      originalName: `${clipTitle.slice(0, 40)} (${Math.round(probe.durationSec)}s).mp4`,
      durationSec: probe.durationSec,
      width: probe.width,
      height: probe.height,
      hasAudio: probe.hasAudio,
      fps: probe.fps,
      silences,
      streamUrl: `/api/media/stream/${sourceId}`,
      isRecordedClip: true,
      recordedFromRange:
        Number.isFinite(startSec) && Number.isFinite(endSec) && endSec > startSec
          ? { startSec, endSec }
          : undefined,
    };

    updateDb((db) => {
      db.sources[sourceId] = sourceInfo;
    });

    res.json({ source: sourceInfo });
  } catch (err) {
    fs.rmSync(finalMp4Path, { force: true });
    res.status(400).json({
      error:
        err instanceof Error
          ? err.message
          : 'تبدیل ویدیوی ضبط‌شده به MP4 استاندارد ناموفق بود. مطمئن شوید صدای تب هنگام ضبط فعال بوده است.',
    });
  } finally {
    if (uploaded?.path && fs.existsSync(uploaded.path)) {
      fs.rmSync(uploaded.path, { force: true });
    }
  }
});

app.post(
  '/api/source/split-mobile-recording',
  upload.single('video'),
  async (req, res) => {
    const uploaded = req.file;
    if (!uploaded) {
      res.status(400).json({ error: 'فایل ضبط‌شده از گوشی دریافت نشد.' });
      return;
    }

    const createdFiles: string[] = [];
    try {
      let rawCues: MobileQueueCue[] = [];
      try {
        const parsed = JSON.parse(String(req.body?.cues || '[]'));
        if (Array.isArray(parsed)) {
          rawCues = parsed.filter(
            (c) =>
              c &&
              typeof c.clipId === 'string' &&
              Number.isFinite(Number(c.recStartSec)) &&
              Number.isFinite(Number(c.recEndSec))
          );
        }
      } catch {
        rawCues = [];
      }

      if (rawCues.length === 0) {
        throw new Error('اطلاعات زمان‌بندی صف شورتس‌ها یافت نشد.');
      }

      const manualOffsetRaw = Number(req.body?.manualDelaySec ?? 0);
      const manualOffsetSec = Number.isFinite(manualOffsetRaw) ? manualOffsetRaw : 0;

      const probe = await probeMedia(uploaded.path);
      const cropBox = await detectMobilePlayerCrop(uploaded.path, probe);
      const detectedSlateEnd = await detectSyncSlateEndSec(uploaded.path, cropBox, 35);

      // Estimate offset cleanly: detected emerald slate transition OR fallback tail-alignment
      const cuesTotalSpan = Math.max(
        5,
        ...rawCues.map((c) => Number(c.recEndSec) || 0)
      );
      let syncOffsetSec =
        detectedSlateEnd !== null
          ? detectedSlateEnd
          : probe.durationSec > cuesTotalSpan + 1.5
            ? Math.max(0, Math.round((probe.durationSec - cuesTotalSpan - 1.0) * 100) / 100)
            : 0;
      syncOffsetSec = Math.max(0, syncOffsetSec + manualOffsetSec);

      const slices = computeMobileQueueSliceWindows(
        rawCues,
        syncOffsetSec,
        probe.durationSec
      );
      if (slices.length === 0) {
        throw new Error(
          'طول ویدیوی انتخاب‌شده برای برش بازه‌های ضبط‌شده کافی نبود. لطفاً از فعال بودن اسکرین‌رکورد هنگام پخش مطمئن شوید.'
        );
      }

      const items: Array<{ clipId: string; source: MediaSourceInfo }> = [];

      for (let i = 0; i < slices.length; i += 1) {
        const slice = slices[i];
        const sourceId = `src-mob-${Date.now()}-${i}`;
        const safeFilename = `${sourceId}.mp4`;
        const finalMp4Path = resolveSafePath(UPLOADS_DIR, safeFilename);
        createdFiles.push(finalMp4Path);

        const segProbe = await extractAndCropClipSegment(
          uploaded.path,
          finalMp4Path,
          cropBox,
          slice.fileStartSec,
          slice.fileDurationSec
        );
        const silences = await detectSilences(
          finalMp4Path,
          Math.min(segProbe.durationSec, 300)
        );

        const sourceInfo: MediaSourceInfo = {
          sourceId,
          filename: safeFilename,
          originalName: `${String(slice.clipTitle || 'موبایل').slice(0, 38)} (${Math.round(
            segProbe.durationSec
          )}s).mp4`,
          durationSec: segProbe.durationSec,
          width: segProbe.width,
          height: segProbe.height,
          hasAudio: segProbe.hasAudio,
          fps: segProbe.fps,
          silences,
          streamUrl: `/api/media/stream/${sourceId}`,
          isRecordedClip: true,
          recordedFromRange: {
            startSec: slice.originalStartSec,
            endSec: slice.originalEndSec,
          },
        };

        updateDb((db) => {
          db.sources[sourceId] = sourceInfo;
        });

        items.push({ clipId: slice.clipId, source: sourceInfo });
      }

      res.json({
        items,
        cropBox,
        syncOffsetSec,
        syncSlateDetected: detectedSlateEnd !== null,
      });
    } catch (err) {
      for (const f of createdFiles) {
        fs.rmSync(f, { force: true });
      }
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'پردازش و برش خودکار ویدیوی ضبط‌شده موبایل ناموفق بود. مطمئن شوید صدای رسانه (Media Audio) هنگام ضبط روشن بوده است.',
      });
    } finally {
      if (uploaded?.path && fs.existsSync(uploaded.path)) {
        fs.rmSync(uploaded.path, { force: true });
      }
    }
  }
);

async function assertPublicExternalHost(
  url: URL,
  options?: { allowProxyFallback?: boolean; requireCloudflareTunnel?: boolean }
): Promise<void> {
  const host = url.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    isDisallowedIpAddress(host)
  ) {
    throw new Error('آدرس‌های شبکه خصوصی یا لوپ‌بک مسدود هستند.');
  }
  if (!host.includes('.') || host.endsWith('-') || host.startsWith('-')) {
    throw new Error(
      options?.requireCloudflareTunnel
        ? `دامنه «${host}» ناقص یا نامعتبر است. مطمئن شوید کل لینک از https:// تا انتهای .trycloudflare.com کپی شده باشد.`
        : `دامنه «${host}» ناقص یا نامعتبر است.`
    );
  }
  if (options?.requireCloudflareTunnel && !isValidCloudflareTunnelHostname(host)) {
    throw new Error('فقط تانل‌های Cloudflare Quick Tunnel با دامنه .trycloudflare.com مجاز هستند.');
  }
  let records = await dns.lookup(host, { all: true }).catch(() => []);
  if (records.length === 0) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    records = await dns.lookup(host, { all: true }).catch(() => []);
  }
  if (records.length === 0) {
    const isTryCloudflare = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.trycloudflare\.com$/.test(host);
    const hasEgressProxy = Boolean(
      process.env.HTTPS_PROXY ||
        process.env.HTTP_PROXY ||
        process.env.https_proxy ||
        process.env.http_proxy
    );
    if (options?.allowProxyFallback && (isTryCloudflare || hasEgressProxy)) {
      // Behind HTTP egress proxies or during rapid Cloudflare quick-tunnel propagation,
      // direct UDP dns.lookup can fail even when fetch() reaches the tunnel cleanly.
      return;
    }
    throw new Error(
      `دامنه «${host}» در DNS پیدا نشد. مطمئن شوید لینک کامل و جدید باشد و Termux روی گوشی باز بماند.`
    );
  }
  for (const rec of records) {
    if (isDisallowedIpAddress(rec.address)) {
      throw new Error('این لینک به آدرس شبکه داخلی اشاره دارد و به دلایل امنیتی مسدود است.');
    }
  }
}

async function fetchExternalVideoStream(
  rawUrl: string
): Promise<globalThis.Response> {
  let currentParsed = parseSafeExternalVideoUrl(rawUrl);
  if (!currentParsed.ok) {
    throw new Error(currentParsed.error);
  }
  let currentUrl = currentParsed.url;

  for (let hop = 0; hop < 4; hop += 1) {
    await assertPublicExternalHost(currentUrl);
    const res = await fetch(currentUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; SoheilClipperStudio/1.0)',
      },
      signal: AbortSignal.timeout(45000),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        throw new Error('ریدایرکت لینک ویدیو نامعتبر است.');
      }
      const resolvedNext = new URL(location, currentUrl);
      currentParsed = parseSafeExternalVideoUrl(resolvedNext.toString());
      if (!currentParsed.ok) {
        throw new Error(currentParsed.error);
      }
      currentUrl = currentParsed.url;
      continue;
    }

    if (!res.ok) {
      throw new Error(`سرور فایل خطای ${res.status} برگرداند.`);
    }
    return res;
  }

  throw new Error('تعداد ریدایرکت‌های لینک بیش از حد مجاز بود.');
}

app.post('/api/source/import-url', async (req, res) => {
  const videoUrl = typeof req.body?.videoUrl === 'string' ? req.body.videoUrl.trim() : '';
  if (!videoUrl) {
    res.status(400).json({ error: 'لینک مستقیم فایل ویدیویی وارد نشده است.' });
    return;
  }

  const sourceId = `src-url-${Date.now()}`;
  const rawTempPath = resolveSafePath(WORK_DIR, `${sourceId}_raw.bin`);
  const safeFilename = `${sourceId}.mp4`;
  const finalPath = resolveSafePath(UPLOADS_DIR, safeFilename);

  try {
    const extRes = await fetchExternalVideoStream(videoUrl);
    const contentType = (extRes.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html')) {
      throw new Error(
        'این لینک به‌جای فایل مستقیم MP4 یک صفحه وب برگرداند. لطفاً لینک مستقیم دانلود فایل (یا فایل عمومی گوگل درایو بدون تایید ویروس) وارد کنید.'
      );
    }

    const maxBytes = 300 * 1024 * 1024;
    const contentLen = Number(extRes.headers.get('content-length') || 0);
    if (contentLen > maxBytes) {
      throw new Error('حجم فایل لینک از سقف ۳۰۰ مگابایت بیشتر است.');
    }

    if (!extRes.body) {
      throw new Error('دریافت جریان فایل از لینک ناموفق بود.');
    }

    const reader = extRes.body.getReader();
    const outStream = fs.createWriteStream(rawTempPath);
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel();
            throw new Error('حجم فایل دریافتی از ۳۰۰ مگابایت فراتر رفت و متوقف شد.');
          }
          outStream.write(Buffer.from(value));
        }
      }
    } finally {
      outStream.end();
      await new Promise<void>((resolve) => outStream.on('close', () => resolve()));
    }

    const probe = await normalizeUploadedMediaToMp4(rawTempPath, finalPath);
    const silences = await detectSilences(finalPath, Math.min(probe.durationSec, 3600));

    const sourceInfo: MediaSourceInfo = {
      sourceId,
      filename: safeFilename,
      originalName: `imported_${sourceId}.mp4`,
      durationSec: probe.durationSec,
      width: probe.width,
      height: probe.height,
      hasAudio: probe.hasAudio,
      fps: probe.fps,
      silences,
      streamUrl: `/api/media/stream/${sourceId}`,
    };

    updateDb((db) => {
      db.sources[sourceId] = sourceInfo;
    });

    res.json({ source: sourceInfo });
  } catch (err) {
    fs.rmSync(finalPath, { force: true });
    res.status(400).json({
      error:
        err instanceof Error
          ? err.message
          : 'دریافت فایل ویدیویی از لینک واردشده ناموفق بود.',
    });
  } finally {
    fs.rmSync(rawTempPath, { force: true });
  }
});

app.post('/api/source/generate-sample', async (_req, res) => {
  try {
    const sourceId = `src-sample-studio`;
    const safeFilename = `${sourceId}.mp4`;
    const finalPath = resolveSafePath(UPLOADS_DIR, safeFilename);

    if (!fs.existsSync(finalPath)) {
      await generateSamplePodcastVideo(finalPath);
    }

    const probe = await probeMedia(finalPath);
    const silences = await detectSilences(finalPath, probe.durationSec);

    const sourceInfo: MediaSourceInfo = {
      sourceId,
      filename: safeFilename,
      originalName: 'Soheil_Eghtesadi_Studio_Sample_16x9.mp4',
      durationSec: probe.durationSec,
      width: probe.width,
      height: probe.height,
      hasAudio: probe.hasAudio,
      fps: probe.fps,
      silences,
      streamUrl: `/api/media/stream/${sourceId}`,
      isSample: true,
    };

    const sampleEpisodeId = 'sample-studio-ep';
    const sampleEpisodeTitle = 'اپیزود نمونه استودیو: قانون ۹۰ ثانیه و شکار لحظه‌های وایرال';

    const sampleCandidates: ClipCandidate[] = [
      {
        id: 'sample-cand-1',
        episodeId: sampleEpisodeId,
        episodeTitle: sampleEpisodeTitle,
        hookHeadline: 'تو الان در حالت تِست هستی!',
        category: 'تلنگر و چالش ذهن',
        startSec: 1.5,
        endSec: 42.5,
        flashForwardStartSec: 22.0,
        flashForwardEndSec: 24.5,
        flashForwardQuote: 'کسی که ۹۰ ثانیه اول صبر کنه برنده بازیه!',
        scores: {
          viralPotential: 94,
          brandSafety: 96,
          verdict: 'PASS',
          hooksScore: 95,
          adviceScore: 92,
          storyScore: 88,
          cleanControversyScore: 84,
        },
        transcriptPreview:
          'ببین رفیق، تو الان دقیقاً در حالت تست هستی و بیشتر آدم‌ها همین‌جا جا می‌زنند. یادت باشه ۷ سال تجربه به من ثابت کرد کسی که تو ۹۰ ثانیه فشار روانی تصمیم احساسی نگیره، کل بازی رو می‌بره.',
        reasonSummary:
          'شروع مستقیم با شوک ذهنی و عدد ملموس (۷ سال و ۹۰ ثانیه)، بدون حاشیه و آماده جذب مخاطب و رشد در الگوریتم شورتس.',
        callouts: [
          {
            id: 'sc-1',
            text: 'قانون طلایی ۹۰ ثانیه',
            subtext: 'کنترل تصمیم‌گیری در فشار روانی',
            startSec: 5.5,
            endSec: 8.2,
            style: 'accent',
          },
          {
            id: 'sc-2',
            text: '۷ سال تجربه میدانی',
            subtext: 'آزمون واقعی صبر و استمرار',
            startSec: 18.0,
            endSec: 20.6,
            style: 'glass',
          },
        ],
        youtubeSeo: {
          title: 'تو الان در حالت تِست هستی! قانون ۹۰ ثانیه سهیل اقتصادی #Shorts',
          pinnedComment: 'تا حالا شده فقط به‌خاطر عجله تو یک دقیقه، یه فرصت بزرگ رو از دست بدی؟ بنویس 👇',
          tags: ['سهیل اقتصادی', 'توسعه فردی', 'بیزینس', 'موفقیت', 'Shorts'],
        },
        instagramPack: {
          caption:
            'این ۳۵ ثانیه می‌تونه کل مدل تصمیم‌گیریت رو عوض کنه.\nاگر حس می‌کنی وسط فشار کاری هستی، این ریلز رو سیو کن و دوباره گوش بده.',
          hashtags: ['#سهیل_اقتصادی', '#توسعه_فردی', '#موفقیت_شغلی', '#پادکست_فارسی', '#ریلز'],
          coverTitle: 'تو الان در حالت تِست هستی!',
        },
        status: 'candidate',
      },
      {
        id: 'sample-cand-2',
        episodeId: sampleEpisodeId,
        episodeTitle: sampleEpisodeTitle,
        hookHeadline: 'چرا ۷ مدرک PhD بدون مهارت پول نمی‌سازد؟',
        category: 'حکمت و بیزینس',
        startSec: 8.0,
        endSec: 44.0,
        flashForwardStartSec: 26.0,
        flashForwardEndSec: 28.5,
        flashForwardQuote: 'بازار به مدرک تو پول نمی‌ده، به حل مسئله پول می‌ده!',
        scores: {
          viralPotential: 91,
          brandSafety: 93,
          verdict: 'PASS',
          hooksScore: 90,
          adviceScore: 96,
          storyScore: 80,
          cleanControversyScore: 89,
        },
        transcriptPreview:
          'حتی اگه ۷ مدرک دکتری هم بگیری، وقتی نتونی یک مشکل واقعی مشتری رو حل کنی بازار بهت پول نمی‌ده. مهارت حل مسئله یعنی هر جا رفتی، ارزش بسازی.',
        reasonSummary:
          'چالش فکری تمیز (Clean Controversy) درباره مدرک‌گرایی همراه با مثال عددی و توصیه کاربردی.',
        callouts: [
          {
            id: 'sc-3',
            text: '۷ مدرک PhD vs یک مهارت واقعی',
            subtext: 'قانون ارزش‌آفرینی در بازار',
            startSec: 6.0,
            endSec: 8.8,
            style: 'glass',
          },
        ],
        youtubeSeo: {
          title: '۷ مدرک دکتری هم داشته باشی باز پول نمی‌سازی اگر... | سهیل اقتصادی #Shorts',
          pinnedComment: 'به نظرت تو ایران الان مدرک مهم‌تره یا مهارت؟ نظرت چیه؟',
          tags: ['سهیل اقتصادی', 'کسب و کار', 'مهارت', 'درآمدزایی', 'Shorts'],
        },
        instagramPack: {
          caption: 'واقعیت تلخ اما نجات‌بخش بازار کار از زبان سهیل اقتصادی.\nبفرست برای دوستی که هنوز دنبال مدرک جمع‌کردنه!',
          hashtags: ['#سهیل_اقتصادی', '#کسب_و_کار', '#ثروت', '#هوش_مالی'],
          coverTitle: '۷ مدرک یا یک مهارت پول‌ساز؟',
        },
        status: 'candidate',
      },
      {
        id: 'sample-cand-3',
        episodeId: sampleEpisodeId,
        episodeTitle: sampleEpisodeTitle,
        hookHeadline: 'چطور تو مذاکره اولین قیمت رو هوشمندانه ببندی؟',
        category: 'داستان و شوخی',
        startSec: 16.0,
        endSec: 44.0,
        flashForwardStartSec: 22.0,
        flashForwardEndSec: 24.5,
        flashForwardQuote: 'کسی که اولین عدد رو با دلیل می‌گه، بازی مذاکره رو می‌بره!',
        scores: {
          viralPotential: 89,
          brandSafety: 100,
          verdict: 'PASS',
          hooksScore: 88,
          adviceScore: 91,
          storyScore: 86,
          cleanControversyScore: 79,
        },
        transcriptPreview:
          'توی مذاکره هیچ‌وقت نترس از اینکه اولین پیشنهاد رو بدی؛ ولی قبلش عدد رو با یک مثال واقعی و منطق اقتصادی قفل کن تا طرف مقابل روی استاندارد تو مذاکره کنه.',
        reasonSummary:
          'داستان کوتاه و کاربردی از مذاکره مالی با قلاب واضح و ریتم تند مناسب شورتس.',
        callouts: [
          {
            id: 'sc-4',
            text: 'قانون لنگر قیمتی',
            subtext: 'اولین عدد مذاکره',
            startSec: 4.5,
            endSec: 7.2,
            style: 'quote',
          },
        ],
        youtubeSeo: {
          title: 'راز بستن اولین قیمت در مذاکره | سهیل اقتصادی #Shorts',
          pinnedComment: 'توی مذاکره تو اول قیمت می‌گی یا صبر می‌کنی؟',
          tags: ['سهیل اقتصادی', 'مذاکره', 'فروش', 'بیزینس', 'Shorts'],
        },
        instagramPack: {
          caption: 'یه تکنیک ساده و واقعی برای مذاکره بهتر و فروش بیشتر.\nسیو کن قبل از جلسه بعدی!',
          hashtags: ['#سهیل_اقتصادی', '#مذاکره', '#فروش', '#کسب_و_کار'],
          coverTitle: 'اولین قیمت رو چطور بگی؟',
        },
        status: 'candidate',
      },
    ];

    const existingDb = readDb();
    const portfolioSummary = computePortfolioAnalytics(existingDb.portfolio);
    const enrichedCandidates = sampleCandidates.map((cand) => {
      const cues =
        cand.scores.verdict === 'PASS'
          ? deriveDefaultEditorCues({
              transcript: cand.transcriptPreview,
              hookHeadline: cand.hookHeadline,
              category: cand.category,
              durationSec: Math.max(15, cand.endSec - cand.startSec),
              callouts: cand.callouts,
            })
          : { visualCues: [], ctaOverlays: [], sfxCues: [] };
      const withCues: ClipCandidate = {
        ...cand,
        visualCues: cues.visualCues,
        ctaOverlays: cues.ctaOverlays,
        sfxCues: cues.sfxCues,
      };
      const enrichedSeo = buildBilingualYouTubeSeo(withCues);
      withCues.youtubeSeo = {
        title: enrichedSeo.title,
        titleEn: enrichedSeo.titleEn,
        description: enrichedSeo.description,
        descriptionEn: enrichedSeo.descriptionEn,
        pinnedComment: enrichedSeo.pinnedComment,
        pinnedCommentEn: enrichedSeo.pinnedCommentEn,
        tags: enrichedSeo.tags,
        tagsEn: enrichedSeo.tagsEn,
        hashtags: enrichedSeo.hashtags,
        hashtagsEn: enrichedSeo.hashtagsEn,
        targetAudience: enrichedSeo.targetAudience,
        algorithmTips: enrichedSeo.algorithmTips,
        madeForKids: false,
        categoryId: enrichedSeo.categoryId,
      };
      return {
        ...withCues,
        recommendedFocusX: 0.5,
        agentDeliberation: evaluateMultiAgentConsensus({
          candidate: withCues,
          clippedHistory: existingDb.clippedHistory,
          portfolioSummary,
        }),
      };
    });

    updateDb((db) => {
      db.sources[sourceId] = sourceInfo;
      db.candidatesByEpisode[sampleEpisodeId] = enrichedCandidates;
    });

    res.json({
      source: sourceInfo,
      episodeId: sampleEpisodeId,
      episodeTitle: sampleEpisodeTitle,
      candidates: enrichedCandidates,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'خطا در ساخت ویدیوی نمونه استودیو.',
    });
  }
});

app.post('/api/source/yt-dlp', async (req, res) => {
  const youtubeUrl = typeof req.body?.youtubeUrl === 'string' ? req.body.youtubeUrl.trim() : '';
  const startSec =
    typeof req.body?.startSec === 'number' ? req.body.startSec : undefined;
  const endSec =
    typeof req.body?.endSec === 'number' ? req.body.endSec : undefined;
  if (!youtubeUrl) {
    res.status(400).json({ error: 'لینک یوتیوب ارسال نشده است.' });
    return;
  }

  try {
    validateYouTubeUrl(youtubeUrl);
    const sourceId = `src-yt-${Date.now()}`;
    const filename = `${sourceId}.mp4`;
    const outPath = resolveSafePath(UPLOADS_DIR, filename);

    const dl = await attemptYtDlpDownload(youtubeUrl, outPath, { startSec, endSec });
    if (!dl.ok) {
      logStudioEvent({
        source: 'system',
        level: 'warning',
        stage: 'دانلود مستقیم سرور (yt-dlp)',
        title: 'دانلود با yt-dlp ناموفق بود',
        detail: dl.reason || 'اجرای yt-dlp ناموفق بود.',
        endpoint: '/api/source/yt-dlp',
        httpStatus: 422,
      });
      res.status(422).json({
        downloaded: false,
        error: dl.reason,
      });
      return;
    }

    const probe = await probeMedia(outPath);
    const silences = await detectSilences(outPath, Math.min(probe.durationSec, 3600));
    const sourceInfo: MediaSourceInfo = {
      sourceId,
      filename,
      originalName: `youtube_${extractYouTubeVideoId(youtubeUrl) || sourceId}.mp4`,
      durationSec: probe.durationSec,
      width: probe.width,
      height: probe.height,
      hasAudio: probe.hasAudio,
      fps: probe.fps,
      silences,
      streamUrl: `/api/media/stream/${sourceId}`,
    };

    updateDb((db) => {
      db.sources[sourceId] = sourceInfo;
    });

    res.json({ downloaded: true, source: sourceInfo });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'خطا در دانلود لینک یوتیوب.',
    });
  }
});

app.get('/api/media/stream/:sourceId', (req, res) => {
  const db = readDb();
  const src = db.sources[req.params.sourceId];
  if (!src) {
    res.status(404).json({ error: 'منبع ویدیویی یافت نشد.' });
    return;
  }
  const filePath = resolveSafePath(UPLOADS_DIR, src.filename);
  serveRangeFile(req, res, filePath, 'video/mp4');
});

app.get('/api/exports/bundle', (req, res) => {
  const rawFiles = typeof req.query.files === 'string' ? req.query.files : '';
  const requestedNames = Array.from(
    new Set(
      rawFiles
        .split(',')
        .map((s) => path.basename(s.trim()))
        .filter((s) => s.length > 0 && /\.(mp4|png)$/i.test(s))
    )
  ).slice(0, 16);

  if (requestedNames.length === 0) {
    res.status(400).json({ error: 'حداقل یک فایل خروجی معتبر برای ساخت بسته ZIP انتخاب کنید.' });
    return;
  }

  try {
    const zipEntries: Array<{ name: string; data: Buffer }> = [];
    for (const fname of requestedNames) {
      const safePath = resolveSafePath(EXPORTS_DIR, fname);
      if (fs.existsSync(safePath) && fs.statSync(safePath).isFile()) {
        zipEntries.push({
          name: fname,
          data: fs.readFileSync(safePath),
        });
      }
    }

    if (zipEntries.length === 0) {
      res.status(404).json({ error: 'فایل‌های درخواستی روی سرور یافت نشدند.' });
      return;
    }

    const zipBuffer = buildStoredZipBuffer(zipEntries);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="soheil_shorts_bundle.zip"'
    );
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.send(zipBuffer);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'ساخت فایل فشرده دانلود یکجا ناموفق بود.',
    });
  }
});

app.get('/api/exports/:filename', (req, res) => {
  const filePath = resolveSafePath(EXPORTS_DIR, req.params.filename);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = ext === '.png' ? 'image/png' : 'video/mp4';
  res.setHeader('Cache-Control', 'public, max-age=3600');
  if (req.query.download === '1') {
    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(filePath)}"`);
  }
  serveRangeFile(req, res, filePath, contentType);
});

app.get('/api/library/search', async (req, res) => {
  const query = typeof req.query.q === 'string' ? req.query.q.trim() : 'business finance';
  const rawCat = typeof req.query.category === 'string' ? req.query.category : 'image';
  const category: LibraryMediaCategory =
    rawCat === 'video' || rawCat === 'sfx' || rawCat === 'bgm' ? rawCat : 'image';
  try {
    const items = await searchStockLibrary(query, category);
    res.setHeader('Cache-Control', 'private, max-age=120');
    res.json({
      items,
      providersConfigured: {
        openverse: true,
        wikimedia: true,
        studioDsp: true,
        pexels: Boolean(process.env.PEXELS_API_KEY?.trim()),
        pixabay: Boolean(process.env.PIXABAY_API_KEY?.trim()),
        freesound: Boolean(process.env.FREESOUND_API_KEY?.trim()),
      },
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'جستجو در کتابخانه بدون کپی‌رایت ناموفق بود.',
    });
  }
});

app.post('/api/library/cache', async (req, res) => {
  const rawBody = req.body as
    | { item?: StockLibraryItem; id?: string; url?: string; category?: LibraryMediaCategory; title?: string }
    | undefined;
  const item: StockLibraryItem | undefined =
    rawBody?.item ??
    (rawBody?.id && rawBody?.url
      ? {
          id: rawBody.id,
          title: rawBody.title || rawBody.id,
          category: rawBody.category || 'image',
          provider: rawBody.id.startsWith('studio-') ? 'studio_dsp' : 'openverse',
          license: 'بدون کپی‌رایت',
          previewUrl: rawBody.url,
          downloadUrl: rawBody.url,
        }
      : undefined);

  if (!item || !item.id || !item.downloadUrl) {
    res.status(400).json({ error: 'اطلاعات فایل کتابخانه معتبر نیست.' });
    return;
  }
  try {
    const cached = await cacheLibraryAssetToServer({
      item,
      assertPublicHost: assertPublicExternalHost,
    });
    res.json({
      ...cached,
      asset: {
        cachedAssetId: cached.assetId,
        cachedLocalUrl: cached.localUrl,
        category: cached.mediaType,
      },
    });
  } catch (err) {
    res.status(422).json({
      error: err instanceof Error ? err.message : 'کش کردن فایل روی سرور انجام نشد.',
    });
  }
});

app.get('/api/library/studio-asset/:presetId', async (req, res) => {
  try {
    const ensured = await ensureStudioLibraryAssetFile(req.params.presetId);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    serveRangeFile(req, res, ensured.filePath, ensured.contentType);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'پیش‌نمایش فایل استودیویی آماده نشد.',
    });
  }
});

app.get('/api/library/asset/:filename', (req, res) => {
  try {
    const filePath = resolveSafePath(LIBRARY_CACHE_DIR, req.params.filename);
    const ext = path.extname(filePath).toLowerCase();
    const contentType =
      ext === '.jpg' || ext === '.jpeg'
        ? 'image/jpeg'
        : ext === '.png'
          ? 'image/png'
          : ext === '.wav'
            ? 'audio/wav'
            : 'video/mp4';
    res.setHeader('Cache-Control', 'public, max-age=86400');
    serveRangeFile(req, res, filePath, contentType);
  } catch {
    res.status(400).json({ error: 'نام فایل نامعتبر است.' });
  }
});

app.get('/api/library/bgm-preview/:trackId', (req, res) => {
  const raw = req.params.trackId;
  const trackId: BgmTrackId =
    raw === 'tension_tick' ||
    raw === 'cinematic_rise' ||
    raw === 'phonk_drive' ||
    raw === 'lofi_warm' ||
    raw === 'synth_focus'
      ? raw
      : 'doc_pulse';
  const filename = `preview_${trackId}.wav`;
  const filePath = resolveSafePath(LIBRARY_CACHE_DIR, filename);
  if (!fs.existsSync(filePath)) {
    synthesizeBgmTrackWav({ trackId, durationSec: 12, outPath: filePath });
  }
  res.setHeader('Cache-Control', 'public, max-age=86400');
  serveRangeFile(req, res, filePath, 'audio/wav');
});

app.post('/api/analyze/moments', async (req, res) => {
  const { youtubeUrl, sourceId, episodeId, episodeTitle, tuning } = req.body as {
    youtubeUrl?: string;
    sourceId?: string;
    episodeId?: string;
    episodeTitle?: string;
    tuning?: PromptTuningConfig;
  };

  const targetEpisodeId =
    (youtubeUrl ? extractYouTubeVideoId(youtubeUrl) : null) ||
    episodeId ||
    sourceId ||
    `ep-${Date.now()}`;

  const log = beginTimedServerLog({
    source: 'gemini',
    stage: 'شکار لحظات وایرال',
    title: sourceId ? 'تحلیل فایل صوتی/ویدیویی اپیزود' : 'تحلیل لینک یوتیوب با جیمینای',
    detail: youtubeUrl ? `شروع آنالیز برای ${youtubeUrl}` : `شروع آنالیز برای منبع ${sourceId}`,
    endpoint: '/api/analyze/moments',
    episodeId: targetEpisodeId,
  });

  try {
    let candidates: ClipCandidate[] = [];
    let resolvedTitle = episodeTitle?.trim() || '';
    if (
      youtubeUrl &&
      (!resolvedTitle ||
        resolvedTitle === 'اپیزود سهیل اقتصادی' ||
        resolvedTitle === 'اپیزود پادکست سهیل اقتصادی')
    ) {
      const oembedTitle = await resolveYouTubeTitleViaOembed(youtubeUrl);
      if (oembedTitle) resolvedTitle = oembedTitle;
    }
    const targetTitle = resolvedTitle || 'اپیزود پادکست سهیل اقتصادی';

    const snapshotDb = readDb();
    const portfolioSummary = computePortfolioAnalytics(snapshotDb.portfolio);

    if (sourceId) {
      const source = snapshotDb.sources[sourceId];
      if (!source) {
        log.fail({ detail: 'فایل ویدیویی انتخاب‌شده پیدا نشد.', httpStatus: 404 });
        res.status(404).json({ error: 'فایل ویدیویی انتخاب‌شده پیدا نشد.' });
        return;
      }
      if (source.isTermuxRemote) {
        const remoteMsg =
          'این فایل هنوز روی حافظه گوشی (Termux) است و روی سرور آپلود نشده. لطفاً از تب «Termux» تحلیل را انجام دهید یا ابتدا برش کلیپ را از Termux دریافت کنید.';
        log.fail({ detail: remoteMsg, httpStatus: 422 });
        res.status(422).json({ error: remoteMsg });
        return;
      }
      const videoPath = resolveSafePath(UPLOADS_DIR, source.filename);
      const videoStat = fs.statSync(videoPath);
      const compactVideoPath = resolveSafePath(WORK_DIR, `analyze-compact-${Date.now()}.mp4`);
      const tempAudioPath = resolveSafePath(WORK_DIR, `analyze-${Date.now()}.mp3`);
      try {
        let videoForGemini = videoPath;
        if (videoStat.size > 90 * 1024 * 1024) {
          await buildCompactAnalysisVideo(videoPath, compactVideoPath);
          videoForGemini = compactVideoPath;
        }
        try {
          candidates = await analyzeVideoFileWithGemini({
            videoPath: videoForGemini,
            episodeId: targetEpisodeId,
            episodeTitle: targetTitle,
            durationSec: source.durationSec,
            silences: source.silences,
            tuning,
            clippedHistory: snapshotDb.clippedHistory,
            portfolioEntries: snapshotDb.portfolio,
            portfolioSummary,
          });
        } catch (videoErr) {
          console.warn('Video Gemini analysis failed, falling back to compressed audio:', videoErr);
          await extractCompressedAudio(videoPath, tempAudioPath);
          candidates = await analyzeAudioFileWithGemini({
            audioPath: tempAudioPath,
            episodeId: targetEpisodeId,
            episodeTitle: targetTitle,
            durationSec: source.durationSec,
            silences: source.silences,
            tuning,
            clippedHistory: snapshotDb.clippedHistory,
            portfolioEntries: snapshotDb.portfolio,
            portfolioSummary,
          });
        }
      } finally {
        fs.rmSync(compactVideoPath, { force: true });
        fs.rmSync(tempAudioPath, { force: true });
      }
    } else if (youtubeUrl) {
      validateYouTubeUrl(youtubeUrl);
      const canonicalYt = canonicalizeYouTubeWatchUrl(youtubeUrl);
      const allowDirectYoutube = req.body?.allowDirectYoutube === true;
      const useWaterfall = req.body?.waterfall === true || allowDirectYoutube;

      if (useWaterfall) {
        try {
          candidates = await analyzeYouTubeEpisodeWithGemini({
            youtubeUrl: canonicalYt,
            episodeId: targetEpisodeId,
            episodeTitle: targetTitle,
            tuning,
            clippedHistory: snapshotDb.clippedHistory,
            portfolioEntries: snapshotDb.portfolio,
            portfolioSummary,
          });
        } catch (directErr) {
          if (allowDirectYoutube && req.body?.waterfall !== true) {
            throw directErr;
          }
          console.warn('Direct Gemini YouTube analysis failed in waterfall, trying Termux captions/audio:', directErr);
        }
      }

      if (candidates.length === 0) {
        // Waterfall Step 2: Termux /captions (zero-download <2s) -> Step 3: Termux /audio (32kbps mono MP3)
        const tunnelUrl = snapshotDb.mobileBridge.tunnelUrl;
        const termuxHealth = tunnelUrl ? await probeTermuxBridgeHealth(tunnelUrl) : null;
        if (!tunnelUrl || !termuxHealth?.reachable) {
          const msg =
            'ارسال مستقیم لینک یوتیوب ناموفق بود و پل Termux از طریق تانل سرور در دسترس نیست. لطفاً فایل اپیزود را از تب «Termux» انتخاب کنید یا روی گوشی دکمه «شکار سبک» را بزنید.';
          log.fail({
            detail: msg,
            cause: 'پل Termux از طریق تانل سرور در دسترس نبود.',
            suggestion: 'روی گوشی با حالت سریع محلی (NO_TUNNEL=1 bash ~/soheil.sh) به 127.0.0.1:8787 متصل شوید.',
            httpStatus: 422,
          });
          res.status(422).json({ error: msg, directDisabled: true });
          return;
        }
        try {
          const capRes = await fetch(
            `${tunnelUrl}/captions?url=${encodeURIComponent(canonicalYt)}`,
            {
              method: 'GET',
              redirect: 'manual',
              headers: { 'x-pairing-code': snapshotDb.mobileBridge.pairingCode },
              signal: AbortSignal.timeout(40000),
            }
          );
          if (capRes.ok) {
            const capData = (await capRes.json().catch(() => null)) as {
              ok?: boolean;
              text?: string;
              vtt?: string;
            } | null;
            const transcriptText =
              capData?.text?.trim() ||
              (capData?.vtt ? parseWebVttToTranscript(capData.vtt).fullText : '');
            if (capData?.ok && transcriptText.length >= 60) {
              candidates = await analyzeTranscriptCaptionsWithGemini({
                transcriptText,
                episodeId: targetEpisodeId,
                episodeTitle: targetTitle,
                tuning,
                clippedHistory: snapshotDb.clippedHistory,
                portfolioEntries: snapshotDb.portfolio,
                portfolioSummary,
              });
            }
          }
        } catch (capErr) {
          console.warn('Termux /captions step skipped, falling back to /audio:', capErr);
        }

        if (candidates.length === 0) {
          const fallbackAudioPath = resolveSafePath(WORK_DIR, `tmx-audio-${Date.now()}.mp3`);
          try {
            logStudioEvent({
              source: 'termux',
              level: 'running',
              stage: 'دریافت صوت از Termux',
              title: 'استخراج صوت ۳۲kbps از پل Termux گوشی',
              detail: `درخواست ${tunnelUrl}/audio برای اپیزود ${targetTitle}`,
              endpoint: '/api/analyze/moments',
              episodeId: targetEpisodeId,
            });
            const audioRes = await fetch(
              `${tunnelUrl}/audio?url=${encodeURIComponent(canonicalYt)}`,
              {
                method: 'GET',
                redirect: 'manual',
                headers: { 'x-pairing-code': snapshotDb.mobileBridge.pairingCode },
                signal: AbortSignal.timeout(130000),
              }
            );
            if (!audioRes.ok || !audioRes.body) {
              const errTxt = await audioRes.text().catch(() => '');
              let errMsg = `HTTP ${audioRes.status}`;
              try {
                const parsed = JSON.parse(errTxt) as { error?: string };
                if (parsed.error) errMsg = parsed.error;
              } catch {}
              throw new Error(errMsg);
            }
            const maxAudioBytes = 55 * 1024 * 1024;
            const reader = audioRes.body.getReader();
            const outStream = fs.createWriteStream(fallbackAudioPath);
            let totalBytes = 0;
            try {
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value) {
                  totalBytes += value.byteLength;
                  if (totalBytes > maxAudioBytes) {
                    await reader.cancel();
                    throw new Error('حجم صوت دریافتی از ۵۵ مگابایت بیشتر شد.');
                  }
                  outStream.write(Buffer.from(value));
                }
              }
            } finally {
              outStream.end();
              await new Promise<void>((resolve) => outStream.on('close', () => resolve()));
            }
            const audioProbe = await probeAudioOnly(fallbackAudioPath);
            const silences = await detectSilences(
              fallbackAudioPath,
              Math.min(audioProbe.durationSec, 3600)
            );
            candidates = await analyzeAudioFileWithGemini({
              audioPath: fallbackAudioPath,
              episodeId: targetEpisodeId,
              episodeTitle: targetTitle,
              durationSec: audioProbe.durationSec,
              silences,
              tuning,
              clippedHistory: snapshotDb.clippedHistory,
              portfolioEntries: snapshotDb.portfolio,
              portfolioSummary,
            });
          } catch (tmxErr) {
            const tmxMsg = tmxErr instanceof Error ? tmxErr.message : 'خطای صوتی Termux';
            log.fail({
              detail: tmxMsg,
              cause: 'دریافت صوت از یوتیوب در Termux ناموفق بود (معمولاً به خاطر تایید ربات/کپچای یوتیوب).',
              suggestion: 'کوکی‌ها را در تنظیمات Termux بررسی کنید یا فایل اپیزود را از تب «فایل‌های Termux» انتخاب کنید.',
              httpStatus: 422,
            });
            res.status(422).json({ error: tmxMsg, directDisabled: true });
            return;
          } finally {
            fs.rmSync(fallbackAudioPath, { force: true });
          }
        }
      }
    } else {
      res.status(400).json({ error: 'لطفاً یک فایل از حافظه Termux یا فایل MP4 انتخاب کنید.' });
      return;
    }

    updateDb((db) => {
      db.candidatesByEpisode[targetEpisodeId] = candidates;
    });

    log.succeed({
      detail: `${candidates.length} لحظه کاندید برای «${targetTitle}» استخراج و رای‌گیری اجماع شد.`,
      httpStatus: 200,
    });
    res.json({ episodeId: targetEpisodeId, episodeTitle: targetTitle, candidates });
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : 'تحلیل هوشمند اپیزود توسط جیمینای با خطا مواجه شد.';
    log.fail({
      detail: msg,
      cause: 'تحلیل ویدیوی یوتیوب یا به دلیل محدودیت/طول ویدیو رد شده یا پل Termux برای ارسال صوت کم‌حجم قابل دسترس نبوده است.',
      suggestion: 'اگر ترموکس را قبلاً نصب کرده‌اید، اسکریپت جدید (با قابلیت /audio) را از «دریافت موبایل» کپی و در Termux اجرا کنید یا فایل MP4 اپیزود را در تب دوم آپلود کنید.',
      httpStatus: 500,
    });
    res.status(500).json({ error: msg });
  }
});

app.post('/api/analyze/moments-video', upload.single('video'), async (req, res) => {
  const uploaded = req.file;
  if (!uploaded) {
    res.status(400).json({ error: 'فایل ویدیویی برای تحلیل دریافت نشد.' });
    return;
  }
  const youtubeUrl = typeof req.body?.youtubeUrl === 'string' ? req.body.youtubeUrl.trim() : '';
  const episodeIdRaw = typeof req.body?.episodeId === 'string' ? req.body.episodeId.trim() : '';
  const episodeTitleRaw = typeof req.body?.episodeTitle === 'string' ? req.body.episodeTitle.trim() : '';
  let tuning: PromptTuningConfig | undefined;
  if (typeof req.body?.tuning === 'string' && req.body.tuning.trim()) {
    try {
      tuning = JSON.parse(req.body.tuning) as PromptTuningConfig;
    } catch {
      // ignore invalid tuning json
    }
  }

  const targetEpisodeId =
    (youtubeUrl ? extractYouTubeVideoId(youtubeUrl) : null) ||
    episodeIdRaw ||
    `ep-${Date.now()}`;

  const log = beginTimedServerLog({
    source: 'termux',
    stage: 'تحلیل کامل ویدیوی ارسالی (تصویر + صدا)',
    title: 'شکار لحظات از ویدیوی واقعی MP4',
    detail: `شروع آنالیز کامل ویدیو (${(uploaded.size / (1024 * 1024)).toFixed(1)} MB) برای ${youtubeUrl || targetEpisodeId}`,
    endpoint: '/api/analyze/moments-video',
    episodeId: targetEpisodeId,
  });

  const compactPath = resolveSafePath(WORK_DIR, `video-compact-${Date.now()}.mp4`);
  try {
    if (uploaded.size < 4096) {
      throw new Error('فایل ویدیویی ارسالی خالی یا ناقص بود.');
    }
    let resolvedTitle = episodeTitleRaw;
    if (
      youtubeUrl &&
      (!resolvedTitle ||
        resolvedTitle === 'اپیزود سهیل اقتصادی' ||
        resolvedTitle === 'اپیزود پادکست سهیل اقتصادی')
    ) {
      const oembedTitle = await resolveYouTubeTitleViaOembed(youtubeUrl);
      if (oembedTitle) resolvedTitle = oembedTitle;
    }
    const targetTitle = resolvedTitle || 'اپیزود پادکست سهیل اقتصادی';
    const snapshotDb = readDb();
    const portfolioSummary = computePortfolioAnalytics(snapshotDb.portfolio);

    const videoProbe = await probeMedia(uploaded.path);
    const silences = await detectSilences(
      uploaded.path,
      Math.min(videoProbe.durationSec, 3600)
    );

    let videoForGemini = uploaded.path;
    if (uploaded.size > 90 * 1024 * 1024) {
      await buildCompactAnalysisVideo(uploaded.path, compactPath);
      videoForGemini = compactPath;
    }

    const candidates = await analyzeVideoFileWithGemini({
      videoPath: videoForGemini,
      episodeId: targetEpisodeId,
      episodeTitle: targetTitle,
      durationSec: videoProbe.durationSec,
      silences,
      tuning,
      clippedHistory: snapshotDb.clippedHistory,
      portfolioEntries: snapshotDb.portfolio,
      portfolioSummary,
    });

    updateDb((db) => {
      db.candidatesByEpisode[targetEpisodeId] = candidates;
    });

    log.succeed({
      detail: `${candidates.length} کلیپ وایرال با تحلیل هم‌زمان تصویر و صدا برای «${targetTitle}» شکار شد.`,
      httpStatus: 200,
    });
    res.json({ episodeId: targetEpisodeId, episodeTitle: targetTitle, candidates, videoProbe });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'تحلیل فایل ویدیویی ارسالی با خطا مواجه شد.';
    log.fail({ detail: msg, httpStatus: 500 });
    res.status(500).json({ error: msg });
  } finally {
    if (uploaded.path && fs.existsSync(uploaded.path)) {
      fs.rmSync(uploaded.path, { force: true });
    }
    fs.rmSync(compactPath, { force: true });
  }
});

app.post('/api/analyze/moments-smart-pack', express.json({ limit: '45mb' }), async (req, res) => {
  const {
    audioBase64,
    audioMimeType,
    keyframes,
    durationSec,
    episodeId,
    episodeTitle,
    youtubeUrl,
    tuning,
  } = (req.body || {}) as {
    audioBase64?: string;
    audioMimeType?: string;
    keyframes?: SmartKeyframeItem[];
    durationSec?: number;
    episodeId?: string;
    episodeTitle?: string;
    youtubeUrl?: string;
    tuning?: PromptTuningConfig;
  };

  if (!audioBase64 || typeof audioBase64 !== 'string' || audioBase64.length < 100) {
    res.status(400).json({ error: 'داده صوتی بسته هوشمند (Smart Pack) ارسال نشده یا ناقص است.' });
    return;
  }

  const targetEpisodeId =
    (youtubeUrl ? extractYouTubeVideoId(youtubeUrl) : null) ||
    (typeof episodeId === 'string' && episodeId.trim() ? episodeId.trim() : '') ||
    `smart-${Date.now()}`;
  const targetTitle =
    (typeof episodeTitle === 'string' && episodeTitle.trim()) || 'اپیزود پادکست سهیل اقتصادی';

  const log = beginTimedServerLog({
    source: 'termux',
    stage: 'تحلیل سریع بسته هوشمند (صوت + فریم)',
    title: `شکار لحظات: ${targetTitle}`,
    detail: `فریم‌های کلیدی: ${Array.isArray(keyframes) ? keyframes.length : 0} | مدت: ${Math.round(Number(durationSec || 0))}s`,
    endpoint: '/api/analyze/moments-smart-pack',
    episodeId: targetEpisodeId,
  });

  const safeMime = (audioMimeType || 'audio/mpeg').toLowerCase();
  const ext = safeMime.includes('mp4') || safeMime.includes('m4a')
    ? '.m4a'
    : safeMime.includes('wav')
      ? '.wav'
      : safeMime.includes('ogg')
        ? '.ogg'
        : '.mp3';
  const tempAudioPath = resolveSafePath(WORK_DIR, `smart-pack-${Date.now()}-${Math.floor(Math.random() * 1000)}${ext}`);

  try {
    const cleanB64 = audioBase64.replace(/^data:[^;]+;base64,/, '').trim();
    const audioBuf = Buffer.from(cleanB64, 'base64');
    if (audioBuf.length < 256) {
      throw new Error('حجم فایل صوتی بسته هوشمند بسیار کم یا نامعتبر است.');
    }
    fs.writeFileSync(tempAudioPath, audioBuf);

    const probed = await probeAudioOnly(tempAudioPath).catch(() => ({
      durationSec: Number(durationSec || 0),
    }));
    const finalDuration =
      Number.isFinite(Number(durationSec)) && Number(durationSec) > 0
        ? Number(durationSec)
        : probed.durationSec > 0
          ? probed.durationSec
          : 60;

    const silences = await detectSilences(
      tempAudioPath,
      Math.min(finalDuration, 3600)
    ).catch(() => []);

    const snapshotDb = readDb();
    const portfolioSummary = computePortfolioAnalytics(snapshotDb.portfolio);

    const candidates = await analyzeAudioAndKeyframesWithGemini({
      audioPath: tempAudioPath,
      audioMimeType: safeMime,
      keyframes: Array.isArray(keyframes) ? keyframes.slice(0, 8) : [],
      episodeId: targetEpisodeId,
      episodeTitle: targetTitle,
      durationSec: finalDuration,
      silences,
      tuning,
      clippedHistory: snapshotDb.clippedHistory,
      portfolioEntries: snapshotDb.portfolio,
      portfolioSummary,
    });

    updateDb((db) => {
      db.candidatesByEpisode[targetEpisodeId] = candidates;
    });

    log.succeed({
      detail: `${candidates.length} کلیپ وایرال با تحلیل سریع صوت + فریم‌های کلیدی برای «${targetTitle}» شکار شد.`,
      httpStatus: 200,
    });

    res.json({
      ok: true,
      episodeId: targetEpisodeId,
      episodeTitle: targetTitle,
      durationSec: finalDuration,
      candidates,
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'تحلیل بسته هوشمند (Smart Pack) با خطا مواجه شد.';
    log.fail({ detail: msg, httpStatus: 500 });
    res.status(500).json({ error: msg });
  } finally {
    fs.rmSync(tempAudioPath, { force: true });
  }
});

app.post('/api/analyze/moments-captions', async (req, res) => {
  const { youtubeUrl, episodeId, episodeTitle, transcriptText, vttText, durationSec, tuning } =
    req.body as {
      youtubeUrl?: string;
      episodeId?: string;
      episodeTitle?: string;
      transcriptText?: string;
      vttText?: string;
      durationSec?: number;
      tuning?: PromptTuningConfig;
    };

  const parsedText =
    transcriptText?.trim() || (vttText ? parseWebVttToTranscript(vttText).fullText : '');
  if (!parsedText || parsedText.length < 40) {
    res.status(400).json({ error: 'متن زیرنویس برای تحلیل کافی نیست یا خالی است.' });
    return;
  }

  const targetEpisodeId =
    (youtubeUrl ? extractYouTubeVideoId(youtubeUrl) : null) ||
    episodeId ||
    `cap-${Date.now()}`;
  const targetTitle = episodeTitle?.trim() || 'اپیزود یوتیوب (شکار سریع از زیرنویس)';
  const log = beginTimedServerLog({
    source: 'gemini',
    stage: 'شکار سریع از زیرنویس (۰ دانلود)',
    title: 'تحلیل فوق‌سریع زیرنویس اپیزود',
    detail: `طول متن: ${parsedText.length.toLocaleString('en-US')} کاراکتر`,
    endpoint: '/api/analyze/moments-captions',
    episodeId: targetEpisodeId,
  });

  try {
    const snapshotDb = readDb();
    const portfolioSummary = computePortfolioAnalytics(snapshotDb.portfolio);
    const candidates = await analyzeTranscriptCaptionsWithGemini({
      transcriptText: parsedText,
      episodeId: targetEpisodeId,
      episodeTitle: targetTitle,
      durationSec: Number.isFinite(Number(durationSec)) && Number(durationSec) > 0 ? Number(durationSec) : undefined,
      tuning,
      clippedHistory: snapshotDb.clippedHistory,
      portfolioEntries: snapshotDb.portfolio,
      portfolioSummary,
    });
    updateDb((db) => {
      db.candidatesByEpisode[targetEpisodeId] = candidates;
    });
    log.succeed({
      detail: `${candidates.length} لحظه وایرال بدون دانلود فایل (زیر ২ ثانیه) شکار شد.`,
      httpStatus: 200,
    });
    res.json({
      ok: true,
      episodeId: targetEpisodeId,
      episodeTitle: targetTitle,
      candidates,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'تحلیل زیرنویس ناموفق بود.';
    log.fail({ detail: msg, httpStatus: 500 });
    res.status(500).json({ error: msg });
  }
});

app.post('/api/analyze/moments-audio', uploadAudio.single('audio'), async (req, res) => {
  const uploaded = req.file;
  if (!uploaded) {
    res.status(400).json({ error: 'فایل صوتی برای تحلیل دریافت نشد.' });
    return;
  }
  const youtubeUrl = typeof req.body?.youtubeUrl === 'string' ? req.body.youtubeUrl.trim() : '';
  const episodeIdRaw = typeof req.body?.episodeId === 'string' ? req.body.episodeId.trim() : '';
  const episodeTitleRaw = typeof req.body?.episodeTitle === 'string' ? req.body.episodeTitle.trim() : '';
  let tuning: PromptTuningConfig | undefined;
  if (typeof req.body?.tuning === 'string' && req.body.tuning.trim()) {
    try {
      tuning = JSON.parse(req.body.tuning) as PromptTuningConfig;
    } catch {
      // ignore invalid tuning json
    }
  }

  const targetEpisodeId =
    (youtubeUrl ? extractYouTubeVideoId(youtubeUrl) : null) ||
    episodeIdRaw ||
    `ep-${Date.now()}`;

  const log = beginTimedServerLog({
    source: 'termux',
    stage: 'تحلیل صوت دریافتی از Termux',
    title: 'شکار لحظات از صوت ۳۲kbps گوشی',
    detail: `شروع آنالیز فایل صوتی (${(uploaded.size / 1024).toFixed(0)}KB) برای ${youtubeUrl || targetEpisodeId}`,
    endpoint: '/api/analyze/moments-audio',
    episodeId: targetEpisodeId,
  });

  try {
    if (uploaded.size < 2048) {
      throw new Error('فایل صوتی ارسالی از Termux خالی یا ناقص بود.');
    }
    let resolvedTitle = episodeTitleRaw;
    if (
      youtubeUrl &&
      (!resolvedTitle ||
        resolvedTitle === 'اپیزود سهیل اقتصادی' ||
        resolvedTitle === 'اپیزود پادکست سهیل اقتصادی')
    ) {
      const oembedTitle = await resolveYouTubeTitleViaOembed(youtubeUrl);
      if (oembedTitle) resolvedTitle = oembedTitle;
    }
    const targetTitle = resolvedTitle || 'اپیزود پادکست سهیل اقتصادی';
    const snapshotDb = readDb();
    const portfolioSummary = computePortfolioAnalytics(snapshotDb.portfolio);

    const audioProbe = await probeAudioOnly(uploaded.path);
    const silences = await detectSilences(
      uploaded.path,
      Math.min(audioProbe.durationSec, 3600)
    );
    const candidates = await analyzeAudioFileWithGemini({
      audioPath: uploaded.path,
      episodeId: targetEpisodeId,
      episodeTitle: targetTitle,
      durationSec: audioProbe.durationSec,
      silences,
      tuning,
      clippedHistory: snapshotDb.clippedHistory,
      portfolioEntries: snapshotDb.portfolio,
      portfolioSummary,
    });

    updateDb((db) => {
      db.candidatesByEpisode[targetEpisodeId] = candidates;
    });

    log.succeed({
      detail: `${candidates.length} کلیپ وایرال از صوت ارسالی Termux برای «${targetTitle}» شکار شد.`,
      httpStatus: 200,
    });
    res.json({ episodeId: targetEpisodeId, episodeTitle: targetTitle, candidates });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'تحلیل فایل صوتی ارسالی با خطا مواجه شد.';
    log.fail({ detail: msg, httpStatus: 500 });
    res.status(500).json({ error: msg });
  } finally {
    if (uploaded.path && fs.existsSync(uploaded.path)) {
      fs.rmSync(uploaded.path, { force: true });
    }
  }
});

app.post('/api/source/auto-frame', async (req, res) => {
  const { sourceId, startSec, endSec } = req.body as {
    sourceId?: string;
    startSec?: number;
    endSec?: number;
  };
  if (!sourceId) {
    res.status(400).json({ error: 'ابتدا یک فایل ویدیویی MP4 بارگذاری کنید.' });
    return;
  }
  const db = readDb();
  const source = db.sources[sourceId];
  if (!source) {
    res.status(404).json({ error: 'منبع ویدیویی یافت نشد.' });
    return;
  }
  if (source.isTermuxRemote) {
    res.status(422).json({
      error: 'این ویدیو هنوز در حافظه گوشی (Termux) است. ابتدا برش این کلیپ را از Termux دریافت کنید تا کادربندی هوشمند انجام شود.',
    });
    return;
  }
  const sourcePath = resolveSafePath(UPLOADS_DIR, source.filename);
  const frameDir = resolveSafePath(WORK_DIR, `autoframe-${Date.now()}`);
  try {
    const start = Math.max(0, Number(startSec ?? 0));
    const end = Math.min(
      source.durationSec,
      Math.max(start + 4, Number(endSec ?? Math.min(source.durationSec, start + 30)))
    );
    const frames = await extractKeyframesForFraming(sourcePath, start, end, frameDir);
    const result = await detectSubjectFocusXWithGemini(frames);
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error ? err.message : 'تشخیص موقعیت گوینده در کادر ناموفق بود.',
    });
  } finally {
    fs.rmSync(frameDir, { recursive: true, force: true });
  }
});

app.post('/api/subtitles/extract', async (req, res) => {
  const {
    sourceId,
    startSec,
    endSec,
    flashForwardStartSec,
    flashForwardEndSec,
    flashForwardHook,
    jumpCutSilence,
    contextHint,
    flashForwardQuote,
  } = req.body as {
    sourceId?: string;
    startSec: number;
    endSec: number;
    flashForwardStartSec: number;
    flashForwardEndSec: number;
    flashForwardHook: boolean;
    jumpCutSilence: boolean;
    contextHint?: string;
    flashForwardQuote?: string;
  };

  if (!sourceId) {
    res.status(400).json({ error: 'برای استخراج زیرنویس دقیق صوتی، ابتدا فایل MP4 را بارگذاری کنید.' });
    return;
  }

  const db = readDb();
  const source = db.sources[sourceId];
  if (!source) {
    res.status(404).json({ error: 'منبع ویدیویی یافت نشد.' });
    return;
  }
  if (source.isTermuxRemote) {
    res.status(422).json({
      error: 'این ویدیو هنوز در حافظه گوشی (Termux) است. ابتدا برش این کلیپ را از Termux دریافت کنید تا زیرنویس دقیق استخراج شود.',
    });
    return;
  }

  const timeline = buildTimelineSegments({
    clipStartSec: startSec,
    clipEndSec: endSec,
    silences: source.silences,
    jumpCutSilence,
    flashForwardHook,
    flashForwardStartSec,
    flashForwardEndSec,
  });

  const videoPath = resolveSafePath(UPLOADS_DIR, source.filename);
  const clipMp3 = resolveSafePath(WORK_DIR, `subs-${Date.now()}.mp3`);

  const log = beginTimedServerLog({
    source: 'gemini',
    stage: 'استخراج زیرنویس',
    title: 'استخراج زیرنویس کینتیک از صوت',
    detail: `استخراج زیرنویس برای منبع ${sourceId}`,
    endpoint: '/api/subtitles/extract',
  });

  try {
    await extractTimelineAudio(videoPath, timeline.segments, clipMp3);
    const subtitles = await extractTimedSubtitlesWithGemini({
      audioPath: clipMp3,
      durationSec: timeline.totalOutputSec,
      contextHint,
    });
    log.succeed({
      detail: `${subtitles.length} قطعه زیرنویس با تایم‌کد دقیق استخراج شد.`,
      httpStatus: 200,
    });
    res.json({
      subtitles,
      totalOutputSec: timeline.totalOutputSec,
      removedSilenceSec: timeline.removedSilenceSec,
    });
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : 'استخراج زیرنویس زمان‌بندی‌شده از صوت با خطا مواجه شد.';
    log.fail({
      detail: msg,
      cause: 'ممکن است صوت بخش انتخاب‌شده واضح نباشد یا پاسخ جیمینای منقضی شده باشد.',
      suggestion: 'از دکمه زیرنویس جایگزین یا تنظیم دستی زیرنویس استفاده کنید.',
      httpStatus: 500,
    });
    // Propagate error honestly while optionally allowing client to see what failed
    res.status(500).json({
      error: msg,
      fallbackAvailable: Boolean(contextHint),
      fallbackSubtitles: contextHint
        ? buildSubtitlesFromTranscript(
            contextHint,
            timeline.totalOutputSec,
            flashForwardQuote,
            timeline.flashForwardDurationSec
          )
        : undefined,
    });
  } finally {
    fs.rmSync(clipMp3, { force: true });
  }
});

app.post('/api/social-pack', async (req, res) => {
  const { hookHeadline, transcript, category } = req.body as {
    hookHeadline: string;
    transcript: string;
    category: string;
  };
  try {
    const pack = await generateSocialPackWithGemini({
      hookHeadline,
      transcript,
      category,
    });
    res.json(pack);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'تولید بسته انتشار یوتیوب و اینستاگرام ناموفق بود.',
    });
  }
});

async function resolveCachedMediaForVisualCue(params: {
  query: string;
  motif: VisualCue['motif'];
}): Promise<{
  mediaUrl: string;
  mediaType: 'image' | 'video';
  libraryAssetId: string;
  licenseNote: string;
} | null> {
  const motifFallbackStudioId: Record<VisualCue['motif'], { id: string; mediaType: 'image' | 'video'; title: string }> = {
    money_growth: { id: 'studio-vid-finance', mediaType: 'video', title: 'انیمیشن شبکه مالی و پول' },
    chart_up: { id: 'studio-vid-finance', mediaType: 'video', title: 'انیمیشن رشد و نمودار' },
    clock_pressure: { id: 'studio-vid-clock', mediaType: 'video', title: 'انیمیشن تایم و ساعت' },
    brain_focus: { id: 'studio-vid-brain', mediaType: 'video', title: 'انیمیشن تمرکز و ذهن' },
    warning_trap: { id: 'studio-img-focus', mediaType: 'image', title: 'کارت هشدار خطا' },
    degree_paper: { id: 'studio-img-growth', mediaType: 'image', title: 'کارت مهارت و رشد' },
    trophy_win: { id: 'studio-img-wealth', mediaType: 'image', title: 'کارت پیروزی و ثروت' },
    shock_meme: { id: 'studio-vid-clock', mediaType: 'video', title: 'انیمیشن شوک ریتمیک' },
  };

  try {
    const videoItems = await searchStockLibrary(params.query, 'video');
    const externalFirst =
      videoItems.find((i) => !i.id.startsWith('studio-')) || videoItems[0];
    if (externalFirst) {
      const cached = await cacheLibraryAssetToServer({
        item: externalFirst,
        assertPublicHost: assertPublicExternalHost,
      });
      return {
        mediaUrl: cached.localUrl,
        mediaType: cached.mediaType === 'video' ? 'video' : 'image',
        libraryAssetId: cached.assetId,
        licenseNote: externalFirst.license,
      };
    }
  } catch {
    // Fallback cleanly to image or studio motion asset
  }

  try {
    const imageItems = await searchStockLibrary(params.query, 'image');
    const imgItem = imageItems[0];
    if (imgItem) {
      const cached = await cacheLibraryAssetToServer({
        item: imgItem,
        assertPublicHost: assertPublicExternalHost,
      });
      return {
        mediaUrl: cached.localUrl,
        mediaType: cached.mediaType === 'video' ? 'video' : 'image',
        libraryAssetId: cached.assetId,
        licenseNote: imgItem.license,
      };
    }
  } catch {
    // Ignore external failure and fall back to built-in studio asset
  }

  try {
    const fallbackMeta = motifFallbackStudioId[params.motif] || motifFallbackStudioId.money_growth;
    const cached = await cacheLibraryAssetToServer({
      item: {
        id: fallbackMeta.id,
        title: fallbackMeta.title,
        category: fallbackMeta.mediaType,
        provider: 'studio_dsp',
        license: 'دارایی استودیو (بدون کپی‌رایت)',
        previewUrl: `/api/library/studio-asset/${fallbackMeta.id}`,
        downloadUrl: `/api/library/studio-asset/${fallbackMeta.id}`,
      },
      assertPublicHost: assertPublicExternalHost,
    });
    return {
      mediaUrl: cached.localUrl,
      mediaType: cached.mediaType === 'video' ? 'video' : 'image',
      libraryAssetId: cached.assetId,
      licenseNote: 'دارایی استودیو (بدون کپی‌رایت)',
    };
  } catch {
    return null;
  }
}

async function enrichVisualCuesWithKeywordBroll(params: {
  existingCues?: VisualCue[];
  transcript: string;
  hookHeadline: string;
  durationSec: number;
  category?: string;
}): Promise<VisualCue[]> {
  const kwBlueprints = extractKeywordBrollCues({
    transcript: params.transcript,
    hookHeadline: params.hookHeadline,
    durationSec: params.durationSec,
    category: params.category,
  });

  const baseCues: Array<VisualCue & { searchQuery?: string }> =
    params.existingCues && params.existingCues.length > 0
      ? params.existingCues.slice(0, 3).map((cue, idx) => ({
          ...cue,
          searchQuery:
            kwBlueprints[idx]?.searchQuery ||
            (cue.motif === 'money_growth'
              ? 'money cash dollar wealth'
              : cue.motif === 'clock_pressure'
                ? 'clock hourglass time countdown'
                : cue.motif === 'brain_focus'
                  ? 'brain mindset focus neural'
                  : 'business chart growth success'),
        }))
      : kwBlueprints.map((bp) => ({
          id: bp.id,
          title: bp.title,
          subtitle: bp.subtitle,
          motif: bp.motif,
          startSec: bp.startSec,
          endSec: bp.endSec,
          boxPosition: bp.boxPosition,
          searchQuery: bp.searchQuery,
        }));

  const resolved: VisualCue[] = [];
  for (const cue of baseCues) {
    if (cue.mediaUrl && cue.libraryAssetId) {
      const { searchQuery: _sq, ...clean } = cue;
      resolved.push(clean);
      continue;
    }
    const cached = await resolveCachedMediaForVisualCue({
      query: cue.searchQuery || 'business finance growth',
      motif: cue.motif,
    });
    const { searchQuery: _sq, ...clean } = cue;
    resolved.push(
      cached
        ? {
            ...clean,
            mediaUrl: cached.mediaUrl,
            mediaType: cached.mediaType,
            libraryAssetId: cached.libraryAssetId,
            licenseNote: cached.licenseNote,
          }
        : clean
    );
  }
  return resolved;
}

app.post('/api/edit/auto-broll', async (req, res) => {
  const { hookHeadline, transcript, durationSec, category } = req.body as {
    hookHeadline?: string;
    transcript?: string;
    durationSec?: number;
    category?: string;
  };
  try {
    const visualCues = await enrichVisualCuesWithKeywordBroll({
      transcript: transcript || '',
      hookHeadline: hookHeadline || 'نکته کلیدی استراتژیک',
      durationSec: Number(durationSec || 35),
      category: category || 'حکمت و بیزینس',
    });
    res.json({
      visualCues,
      matchedCount: visualCues.filter((c) => Boolean(c.mediaUrl)).length,
    });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'تولید خودکار ویدیوهای کمکی مرتبط با کلمات کلیدی ناموفق بود.',
    });
  }
});

app.post('/api/edit/ai-enhance', async (req, res) => {
  const { hookHeadline, transcript, durationSec, category, speakerSide } = req.body as {
    hookHeadline: string;
    transcript: string;
    durationSec: number;
    category: string;
    speakerSide?: 'left' | 'center' | 'right';
  };
  try {
    const plan = await generateAiEditDirectorPlanWithGemini({
      hookHeadline: hookHeadline || 'لحظه طلایی سهیل اقتصادی',
      transcript: transcript || '',
      durationSec: Number(durationSec || 35),
      category: category || 'حکمت و بیزینس',
      speakerSide: speakerSide || 'center',
    });
    const enrichedVisualCues = await enrichVisualCuesWithKeywordBroll({
      existingCues: plan.visualCues,
      transcript: transcript || '',
      hookHeadline: hookHeadline || 'لحظه طلایی سهیل اقتصادی',
      durationSec: Number(durationSec || 35),
      category: category || 'حکمت و بیزینس',
    });
    res.json({
      ...plan,
      visualCues: enrichedVisualCues,
    });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'کارگردانی هوشمند ۲ استاد ادیت با خطا مواجه شد.',
    });
  }
});

interface RenderJobSpec {
  jobId: string;
  source: MediaSourceInfo;
  clipId: string;
  clipTitle?: string;
  startSec: number;
  endSec: number;
  flashForwardStartSec: number;
  flashForwardEndSec: number;
  hookHeadline: string;
  settings: EditorSettings;
  subtitles: SubtitleSegment[];
  callouts: ClipCandidate['callouts'];
  visualCues?: VisualCue[];
  ctaOverlays?: CtaOverlayCue[];
  sfxCues?: SfxCue[];
  profanityIntervals?: Array<{ startSec: number; endSec: number; word?: string }>;
}

async function executeRenderJob(spec: RenderJobSpec): Promise<void> {
  const { jobId, source } = spec;
  const jobWorkDir = resolveSafePath(WORK_DIR, jobId);
  const renderLog = beginTimedServerLog({
    source: 'ffmpeg',
    stage: 'رندر MP4 عمودی',
    title: `رندر شورتس ۹:۱۶: ${spec.hookHeadline.slice(0, 40)}`,
    detail: `شروع رندر از ${spec.startSec.toFixed(1)}s تا ${spec.endSec.toFixed(1)}s`,
    clipId: spec.clipId,
  });

  const updateJob = (patch: Partial<RenderJobResult>) => {
    updateDb((d) => {
      if (d.jobs[jobId]) {
        d.jobs[jobId] = { ...d.jobs[jobId], ...patch };
      }
    });
  };

  try {
    updateJob({ status: 'probing', progress: 10, message: 'آماده‌سازی تایم‌لاین و افکت‌ها...' });
    const sourcePath = resolveSafePath(UPLOADS_DIR, source.filename);
    const outputFilename = `${jobId}_9x16.mp4`;
    const outputPath = resolveSafePath(EXPORTS_DIR, outputFilename);
    const coverFilename = `${jobId}_cover.png`;
    const coverPath = resolveSafePath(EXPORTS_DIR, coverFilename);

    const renderRes = await renderVerticalShort({
      workDir: jobWorkDir,
      sourcePath,
      outputPath,
      startSec: spec.startSec,
      endSec: spec.endSec,
      flashForwardStartSec: spec.flashForwardStartSec,
      flashForwardEndSec: spec.flashForwardEndSec,
      silences: source.silences,
      settings: spec.settings,
      hookHeadline: spec.hookHeadline,
      subtitles: spec.subtitles,
      callouts: spec.callouts,
      visualCues: spec.visualCues,
      ctaOverlays: spec.ctaOverlays,
      sfxCues: spec.sfxCues,
      profanityIntervals: spec.profanityIntervals,
      onProgress: (progress, message) => {
        updateJob({ status: 'rendering', progress, message });
      },
    });

    await renderReelsCoverPng({
      sourcePath,
      sampleTimeSec: Math.min(spec.endSec - 1, spec.startSec + 3),
      hookHeadline: spec.hookHeadline,
      watermarkHandle: spec.settings.watermarkHandle,
      outPath: coverPath,
    });

    if (spec.settings.prependCoverFrame02s) {
      updateJob({ progress: 86, message: 'در حال تزریق فریم کاور ۰.۲ ثانیه‌ای در ابتدای ویدیو...' });
      await prependCoverFrameToMp4(outputPath, coverPath, 0.2);
    }

    await embedCoverArtInMp4(outputPath, coverPath);

    let abOutputUrl: string | undefined;
    if (spec.settings.exportAbVariant) {
      updateJob({ progress: 88, message: 'در حال رندر نسخه A/B Hook (تست قلاب جایگزین)...' });
      const abWorkDir = resolveSafePath(WORK_DIR, `${jobId}_ab`);
      const abFilename = `${jobId}_ab_9x16.mp4`;
      const abPath = resolveSafePath(EXPORTS_DIR, abFilename);
      try {
        await renderVerticalShort({
          workDir: abWorkDir,
          sourcePath,
          outputPath: abPath,
          startSec: spec.startSec,
          endSec: spec.endSec,
          flashForwardStartSec: spec.flashForwardStartSec,
          flashForwardEndSec: spec.flashForwardEndSec,
          silences: source.silences,
          settings: { ...spec.settings, flashForwardHook: !spec.settings.flashForwardHook },
          hookHeadline: spec.hookHeadline,
          subtitles: spec.subtitles,
          callouts: spec.callouts,
          visualCues: spec.visualCues,
          ctaOverlays: spec.ctaOverlays,
          sfxCues: spec.sfxCues,
          profanityIntervals: spec.profanityIntervals,
        });
        abOutputUrl = `/api/exports/${abFilename}`;
      } finally {
        fs.rmSync(abWorkDir, { recursive: true, force: true });
      }
    }

    updateJob({
      status: 'done',
      progress: 100,
      message: 'رندر ۹:۱۶ با کیفیت ۱۰۸۰×۱۹۲۰ و تراز صدا (-14 LUFS) آماده دانلود است.',
      outputUrl: `/api/exports/${outputFilename}`,
      abOutputUrl,
      coverUrl: `/api/exports/${coverFilename}`,
      finalDurationSec: renderRes.finalDurationSec,
      jumpCutsRemovedSec: renderRes.jumpCutsRemovedSec,
      sfxCount: renderRes.sfxCount,
    });
    renderLog.succeed({
      detail: `رندر با موفقیت تکمیل شد (مدت نهایی: ${renderRes.finalDurationSec.toFixed(1)}s، افکت صدا: ${renderRes.sfxCount}).`,
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'خطای ناشناخته در FFmpeg.';
    renderLog.fail({
      detail: errMsg,
      cause: 'ممکن است بازه زمانی انتخاب‌شده از طول فایل منبع بیشتر باشد یا فونت/فیلتر FFmpeg با مشکل مواجه شده باشد.',
      suggestion: 'مدت زمان منبع ویدیویی و بازه انتخابی را بررسی کنید.',
    });
    updateDb((d) => {
      if (d.jobs[jobId]) {
        d.jobs[jobId] = {
          ...d.jobs[jobId],
          status: 'error',
          progress: 0,
          message: 'رندر ویدیو ناموفق بود.',
          error: errMsg,
        };
      }
    });
  } finally {
    fs.rmSync(jobWorkDir, { recursive: true, force: true });
  }
}

const renderQueue: RenderJobSpec[] = [];
let activeRenderWorkers = 0;
const MAX_CONCURRENT_RENDERS = 1;

function pumpRenderQueue(): void {
  while (activeRenderWorkers < MAX_CONCURRENT_RENDERS && renderQueue.length > 0) {
    const next = renderQueue.shift();
    if (!next) break;
    activeRenderWorkers += 1;
    void executeRenderJob(next).finally(() => {
      activeRenderWorkers -= 1;
      pumpRenderQueue();
    });
  }
}

app.post('/api/render', async (req, res) => {
  const {
    sourceId,
    clipId,
    startSec,
    endSec,
    flashForwardStartSec,
    flashForwardEndSec,
    hookHeadline,
    settings,
    subtitles,
    callouts,
    visualCues,
    ctaOverlays,
    sfxCues,
    profanityIntervals,
  } = req.body as {
    sourceId: string;
    clipId: string;
    startSec: number;
    endSec: number;
    flashForwardStartSec: number;
    flashForwardEndSec: number;
    hookHeadline: string;
    settings: EditorSettings;
    subtitles: SubtitleSegment[];
    callouts: ClipCandidate['callouts'];
    visualCues?: VisualCue[];
    ctaOverlays?: CtaOverlayCue[];
    sfxCues?: SfxCue[];
    profanityIntervals?: Array<{ startSec: number; endSec: number; word?: string }>;
  };

  const db = readDb();
  const source = db.sources[sourceId];
  if (!source) {
    res.status(404).json({
      error: 'برای رندر واقعی MP4، ابتدا فایل اپیزود (یا نمونه استودیویی) را بارگذاری کنید.',
    });
    return;
  }
  if (source.isTermuxRemote) {
    res.status(422).json({
      error: 'این فایل فقط روی گوشی (Termux) است و هنوز برش آن به سرور منتقل نشده. ابتدا دکمه دریافت برش از Termux را بزنید.',
    });
    return;
  }

  const jobId = `job-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const initialJob: RenderJobResult = {
    jobId,
    clipId,
    clipTitle: hookHeadline,
    status: 'probing',
    progress: 8,
    message: 'آماده‌سازی پایپ‌لاین FFmpeg و بررسی تایم‌لاین...',
  };

  updateDb((d) => {
    d.jobs[jobId] = initialJob;
  });

  res.json({ job: initialJob });

  renderQueue.push({
    jobId,
    source,
    clipId,
    clipTitle: hookHeadline,
    startSec,
    endSec,
    flashForwardStartSec,
    flashForwardEndSec,
    hookHeadline,
    settings,
    subtitles,
    callouts,
    visualCues,
    ctaOverlays,
    sfxCues,
    profanityIntervals,
  });
  pumpRenderQueue();
});

app.post('/api/render/batch', (req, res) => {
  const { sourceId, items, settings } = req.body as {
    sourceId?: string;
    settings: EditorSettings;
    items: Array<{
      clipId: string;
      sourceId?: string;
      startSec: number;
      endSec: number;
      flashForwardStartSec: number;
      flashForwardEndSec: number;
      hookHeadline: string;
      subtitles: SubtitleSegment[];
      callouts: ClipCandidate['callouts'];
      visualCues?: VisualCue[];
      ctaOverlays?: CtaOverlayCue[];
      sfxCues?: SfxCue[];
      profanityIntervals?: ClipCandidate['profanityIntervals'];
    }>;
  };

  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'حداقل یک کلیپ برای صف رندر انتخاب کنید.' });
    return;
  }

  const db = readDb();
  const createdJobs: RenderJobResult[] = [];
  const specs: RenderJobSpec[] = [];

  for (let idx = 0; idx < Math.min(8, items.length); idx += 1) {
    const item = items[idx];
    const resolvedSourceId = item.sourceId || sourceId;
    const itemSource = resolvedSourceId ? db.sources[resolvedSourceId] : undefined;
    if (!itemSource) {
      res.status(404).json({
        error: `برای کلیپ «${item.hookHeadline}» فایل ویدیویی منبع یافت نشد. ابتدا فایل اپیزود را آپلود کنید یا بازه آن را ضبط کنید.`,
      });
      return;
    }
    if (itemSource.isTermuxRemote) {
      res.status(422).json({
        error: `کلیپ «${item.hookHeadline}» هنوز روی گوشی (Termux) است. ابتدا برش آن را از Termux دریافت کنید.`,
      });
      return;
    }

    const jobId = `batch-${Date.now()}-${idx}-${Math.floor(Math.random() * 1000)}`;
    const job: RenderJobResult = {
      jobId,
      clipId: item.clipId,
      clipTitle: item.hookHeadline,
      status: 'queued',
      progress: 4,
      message: 'در صف رندر هم‌زمان FFmpeg...',
    };
    createdJobs.push(job);
    specs.push({
      jobId,
      source: itemSource,
      clipId: item.clipId,
      clipTitle: item.hookHeadline,
      startSec: item.startSec,
      endSec: item.endSec,
      flashForwardStartSec: item.flashForwardStartSec,
      flashForwardEndSec: item.flashForwardEndSec,
      hookHeadline: item.hookHeadline,
      settings,
      subtitles: item.subtitles,
      callouts: item.callouts,
      visualCues: item.visualCues,
      ctaOverlays: item.ctaOverlays,
      sfxCues: item.sfxCues,
      profanityIntervals: Array.isArray(item.profanityIntervals) ? item.profanityIntervals : undefined,
    });
  }

  updateDb((d) => {
    for (const j of createdJobs) {
      d.jobs[j.jobId] = j;
    }
  });

  renderQueue.push(...specs);
  pumpRenderQueue();

  res.json({ jobs: createdJobs });
});

app.get('/api/jobs', (req, res) => {
  const idsParam = typeof req.query.ids === 'string' ? req.query.ids : '';
  const ids = idsParam
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const db = readDb();
  const jobs = ids.map((id) => db.jobs[id]).filter(Boolean);
  res.json({ jobs });
});

app.get('/api/jobs/:jobId', (req, res) => {
  const db = readDb();
  const job = db.jobs[req.params.jobId];
  if (!job) {
    res.status(404).json({ error: 'کار رندر یافت نشد.' });
    return;
  }
  res.json({ job });
});

app.post('/api/cover/generate', async (req, res) => {
  const {
    sourceId,
    sampleTimeSec,
    hookHeadline,
    subBadge,
    watermarkHandle,
    template,
    customSvgOverride,
  } = req.body as {
    sourceId?: string;
    sampleTimeSec?: number;
    hookHeadline: string;
    subBadge?: string;
    watermarkHandle?: string;
    template?: CoverStyleTemplate;
    customSvgOverride?: string;
  };

  if (!hookHeadline?.trim()) {
    res.status(400).json({ error: 'متن تیتر کاور الزامی است.' });
    return;
  }

  try {
    const db = readDb();
    const source = sourceId ? db.sources[sourceId] : undefined;
    const sourcePath = source ? resolveSafePath(UPLOADS_DIR, source.filename) : undefined;
    const coverFilename = `cover-${Date.now()}.png`;
    const coverPath = resolveSafePath(EXPORTS_DIR, coverFilename);

    await renderReelsCoverPng({
      sourcePath,
      sampleTimeSec: Number(sampleTimeSec ?? 3),
      hookHeadline: hookHeadline.trim(),
      subBadge: subBadge?.trim(),
      watermarkHandle: watermarkHandle?.trim() || '@soheil_eghtesadi',
      template,
      customSvgOverride,
      outPath: coverPath,
    });

    res.json({ coverUrl: `/api/exports/${coverFilename}` });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'ساخت کاور ۹:۱۶ با خطا مواجه شد.',
    });
  }
});

app.post('/api/cover/ai-layers', async (req, res) => {
  const { hookHeadline, category, transcript } = req.body as {
    hookHeadline: string;
    category: string;
    transcript: string;
  };
  try {
    const design = await generateCoverDesignWithGemini({
      hookHeadline: hookHeadline || 'لحظه طلایی سهیل اقتصادی',
      category: category || 'حکمت و بیزینس',
      transcript: transcript || '',
    });
    res.json({ design });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'تولید طرح کاور با جیمینای انجام نشد.',
    });
  }
});

app.post('/api/cover/ai-thumbnail', async (req, res) => {
  const {
    sourceId,
    startSec,
    endSec,
    hookTitleFa,
    hookTitleAltFa,
    clipTopic,
    subBadge,
    watermarkHandle,
    variant,
    customIdea,
    generatePair,
  } = req.body as {
    sourceId?: string;
    startSec?: number;
    endSec?: number;
    hookTitleFa: string;
    hookTitleAltFa?: string;
    clipTopic?: string;
    subBadge?: string;
    watermarkHandle?: string;
    variant?: 'A' | 'B';
    customIdea?: string;
    generatePair?: boolean;
  };

  if (!hookTitleFa?.trim()) {
    res.status(400).json({ error: 'تیتر فارسی تامبنیل الزامی است.' });
    return;
  }

  const stamp = Date.now();
  const speakerFramePath = resolveSafePath(WORK_DIR, `speaker_frame_${stamp}.jpg`);
  const safeVariant: 'A' | 'B' = variant === 'B' ? 'B' : 'A';
  const safeTitleA = hookTitleFa.trim();
  const safeTitleB =
    hookTitleAltFa?.trim() ||
    (safeTitleA.length <= 28 ? `چرا ${safeTitleA}؟` : `${safeTitleA} (حقیقت تلخ)`);
  const safeTopic = clipTopic?.trim() || 'Persian finance, wealth, and business strategy';
  const safeBadge = subBadge?.trim() || 'سهیل اقتصادی · وایرال';
  const safeHandle = watermarkHandle?.trim() || '@soheil_eghtesadi';
  const safeIdea = typeof customIdea === 'string' ? customIdea.trim().slice(0, 320) : undefined;

  try {
    const db = readDb();
    const source = sourceId ? db.sources[sourceId] : undefined;
    const sourcePath = source ? resolveSafePath(UPLOADS_DIR, source.filename) : undefined;

    let speakerFrameTimeSec = 0;
    const hasLocalFrame = Boolean(sourcePath && fs.existsSync(sourcePath));

    if (hasLocalFrame && sourcePath) {
      const extracted = await extractBestSpeakerFrame(
        sourcePath,
        speakerFramePath,
        typeof startSec === 'number' ? startSec : undefined,
        typeof endSec === 'number' ? endSec : undefined
      );
      speakerFrameTimeSec = extracted.timeSec;
    }

    if (generatePair) {
      const outFileA = `ai-thumb-${stamp}-A.png`;
      const outFileB = `ai-thumb-${stamp}-B.png`;
      const outPathA = resolveSafePath(EXPORTS_DIR, outFileA);
      const outPathB = resolveSafePath(EXPORTS_DIR, outFileB);

      if (!hasLocalFrame) {
        await Promise.all([
          renderReelsCoverPng({
            sampleTimeSec: 0,
            hookHeadline: safeTitleA,
            subBadge: safeBadge,
            watermarkHandle: safeHandle,
            template: 'studio_dark',
            outPath: outPathA,
          }),
          renderReelsCoverPng({
            sampleTimeSec: 0,
            hookHeadline: safeTitleB,
            subBadge: 'پیشنهاد دوم · تست CTR',
            watermarkHandle: safeHandle,
            template: 'shock_amber',
            outPath: outPathB,
          }),
        ]);
        res.json({
          thumbnailUrl: `/api/exports/${outFileA}`,
          usedAi: false,
          modelUsed: 'silhouette-fallback',
          speakerFrameTimeSec: 0,
          variantA: {
            variant: 'A',
            title: safeTitleA,
            thumbnailUrl: `/api/exports/${outFileA}`,
            usedAi: false,
            modelUsed: 'silhouette-fallback',
          },
          variantB: {
            variant: 'B',
            title: safeTitleB,
            thumbnailUrl: `/api/exports/${outFileB}`,
            usedAi: false,
            modelUsed: 'silhouette-fallback',
          },
          warning: 'فایل ویدیویی محلی برای استخراج چهره گوینده موجود نبود؛ ۲ طرح استودیویی A/B آماده شد.',
        });
        return;
      }

      const [resA, resB] = await Promise.all([
        generateViralShortsThumbnail(
          speakerFramePath,
          safeTopic,
          safeTitleA,
          outPathA,
          safeBadge,
          safeHandle,
          { variant: 'A', customIdea: safeIdea }
        ),
        generateViralShortsThumbnail(
          speakerFramePath,
          safeTopic,
          safeTitleB,
          outPathB,
          'تست کلیک B',
          safeHandle,
          { variant: 'B', customIdea: safeIdea }
        ),
      ]);

      res.json({
        thumbnailUrl: `/api/exports/${outFileA}`,
        prompt: resA.prompt,
        usedAi: resA.usedAi || resB.usedAi,
        modelUsed: resA.usedAi ? resA.modelUsed : resB.modelUsed,
        speakerFrameTimeSec,
        variantA: {
          variant: 'A',
          title: safeTitleA,
          thumbnailUrl: `/api/exports/${outFileA}`,
          usedAi: resA.usedAi,
          modelUsed: resA.modelUsed,
          prompt: resA.prompt,
        },
        variantB: {
          variant: 'B',
          title: safeTitleB,
          thumbnailUrl: `/api/exports/${outFileB}`,
          usedAi: resB.usedAi,
          modelUsed: resB.modelUsed,
          prompt: resB.prompt,
        },
        warning: resA.warning || resB.warning,
      });
      return;
    }

    const outFilename = `ai-thumb-${stamp}-${safeVariant}.png`;
    const outPath = resolveSafePath(EXPORTS_DIR, outFilename);
    const chosenTitle = safeVariant === 'B' ? safeTitleB : safeTitleA;

    if (!hasLocalFrame) {
      await renderReelsCoverPng({
        sampleTimeSec: 0,
        hookHeadline: chosenTitle,
        subBadge: safeVariant === 'B' ? 'تست کلیک B' : safeBadge,
        watermarkHandle: safeHandle,
        template: safeVariant === 'B' ? 'shock_amber' : 'studio_dark',
        outPath,
      });
      res.json({
        thumbnailUrl: `/api/exports/${outFilename}`,
        variant: safeVariant,
        title: chosenTitle,
        prompt: 'No local video frame available yet — upload or fetch a clip first for real-face Nano Banana enhancement.',
        usedAi: false,
        modelUsed: 'silhouette-fallback',
        speakerFrameTimeSec: 0,
        warning: 'فایل ویدیویی محلی برای استخراج چهره گوینده موجود نبود؛ ابتدا ویدیو را آپلود یا از Termux دریافت کنید.',
      });
      return;
    }

    const result = await generateViralShortsThumbnail(
      speakerFramePath,
      safeTopic,
      chosenTitle,
      outPath,
      safeVariant === 'B' ? 'تست کلیک B' : subBadge?.trim(),
      safeHandle,
      { variant: safeVariant, customIdea: safeIdea }
    );

    res.json({
      thumbnailUrl: `/api/exports/${outFilename}`,
      variant: safeVariant,
      title: chosenTitle,
      prompt: result.prompt,
      usedAi: result.usedAi,
      modelUsed: result.modelUsed,
      speakerFrameTimeSec,
      warning: result.warning,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'تولید تامبنیل هوش مصنوعی ناموفق بود.',
    });
  } finally {
    fs.rmSync(speakerFramePath, { force: true });
  }
});

app.post('/api/analytics/insights', async (req, res) => {
  const { entries, summary } = req.body as {
    entries: PortfolioEntry[];
    summary: PortfolioAnalyticsSummary;
  };
  try {
    const raw = await generateAnalyticsInsightsWithGemini({
      entries: Array.isArray(entries) ? entries : [],
      summary,
    });
    res.json({
      insights: {
        headline: raw.headline,
        winningPattern: raw.winningFormula,
        nextClipFormula: raw.headline,
        actionSteps: Array.isArray(raw.actionPlan) ? raw.actionPlan : [],
        nextTopics: Array.isArray(raw.nextTopics) ? raw.nextTopics : [],
      },
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'تحلیل هوشمند پورتفولیو ناموفق بود.',
    });
  }
});

app.get('/api/youtube/channel', async (req, res) => {
  const token = parseBearerToken(req.headers.authorization);
  if (!token) {
    res.status(401).json({ error: 'توکن دسترسی گوگل/یوتیوب ارسال نشده است.' });
    return;
  }
  try {
    const channel = await fetchConnectedYouTubeChannel(token);
    res.json({ channel });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'خطا در بررسی کانال یوتیوب.';
    const status = msg.includes('401') || msg.includes('403') ? 401 : 400;
    res.status(status).json({ error: msg });
  }
});

app.post('/api/youtube/publish', async (req, res) => {
  const token = parseBearerToken(req.headers.authorization);
  if (!token) {
    res.status(401).json({ error: 'برای انتشار در یوتیوب ابتدا حساب گوگل خود را متصل کنید.' });
    return;
  }

  const {
    jobId,
    outputUrl,
    coverUrl,
    title,
    description,
    tags,
    categoryId,
    madeForKids,
    privacyStatus,
    publishAt,
    postFirstComment,
    firstCommentText,
  } = req.body as {
    jobId?: string;
    outputUrl?: string;
    coverUrl?: string;
    title: string;
    description: string;
    tags?: string[];
    categoryId?: string;
    madeForKids?: boolean;
    privacyStatus: 'private' | 'unlisted' | 'public';
    publishAt?: string;
    postFirstComment?: boolean;
    firstCommentText?: string;
  };

  if (!outputUrl || !title?.trim()) {
    res.status(400).json({ error: 'فایل ویدیوی خروجی و عنوان ویدیو الزامی است.' });
    return;
  }

  try {
    const videoFile = path.basename(outputUrl.split('?')[0]);
    const videoPath = resolveSafePath(EXPORTS_DIR, videoFile);
    let coverPath: string | undefined;
    if (coverUrl) {
      const coverFile = path.basename(coverUrl.split('?')[0]);
      coverPath = resolveSafePath(EXPORTS_DIR, coverFile);
    }

    const record = await uploadShortToYouTube({
      accessToken: token,
      videoPath,
      coverPath,
      title,
      description: description || title,
      tags: Array.isArray(tags) ? tags : ['سهیل اقتصادی', 'Shorts'],
      categoryId,
      madeForKids,
      privacyStatus:
        privacyStatus === 'public' || privacyStatus === 'unlisted' ? privacyStatus : 'private',
      publishAt: publishAt || undefined,
    });

    if (postFirstComment && firstCommentText?.trim()) {
      record.firstCommentText = firstCommentText.trim();
      if (record.privacyStatus === 'private') {
        record.firstCommentPosted = false;
        record.firstCommentError =
          'کامنت خودکار پس از عمومی یا غیرفهرست شدن ویدیو قابل ثبت است (متن کپی آماده است).';
      } else {
        const commentRes = await postFirstYouTubeComment({
          accessToken: token,
          videoId: record.videoId,
          commentText: firstCommentText.trim(),
        });
        if (commentRes.ok === true) {
          record.firstCommentPosted = true;
          record.firstCommentId = commentRes.commentId;
        } else {
          record.firstCommentPosted = false;
          record.firstCommentError = commentRes.error;
        }
      }
    }

    if (jobId) {
      updateDb((db) => {
        if (db.jobs[jobId]) {
          db.jobs[jobId] = { ...db.jobs[jobId], youtubePublish: record };
        }
      });
    }

    res.json({ publish: record });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'انتشار در یوتیوب ناموفق بود.';
    const status = msg.includes('401') || msg.includes('403') || msg.includes('منقضی') ? 401 : 400;
    res.status(status).json({ error: msg });
  }
});

app.post('/api/youtube/sync-stats', async (req, res) => {
  const token = parseBearerToken(req.headers.authorization);
  if (!token) {
    res.status(401).json({ error: 'برای دریافت آمار زنده، ابتدا حساب گوگل/یوتیوب خود را متصل کنید.' });
    return;
  }

  try {
    const bodyIds = Array.isArray(req.body?.videoIds)
      ? (req.body.videoIds as unknown[]).map((v) => String(v || '').trim()).filter(Boolean)
      : [];
    const currentDb = readDb();
    const portfolioIds = currentDb.portfolio
      .map((p) => extractClientYouTubeId(p.publishedUrl))
      .filter((id): id is string => Boolean(id));
    const jobIds = Object.values(currentDb.jobs)
      .map((j) => j.youtubePublish?.videoId)
      .filter((id): id is string => Boolean(id));

    const uniqueIds = Array.from(new Set([...bodyIds, ...portfolioIds, ...jobIds]));
    if (uniqueIds.length === 0) {
      res.json({
        syncedCount: 0,
        stats: [],
        portfolio: currentDb.portfolio,
        notice: 'لینک یا شناسه ویدیوی یوتیوبی در پورتفولیو برای همگام‌سازی یافت نشد.',
      });
      return;
    }

    const stats = await fetchYouTubeVideoStats(token, uniqueIds);
    const byId = new Map(stats.map((s) => [s.videoId, s]));
    const nowIso = new Date().toISOString();

    let syncedCount = 0;
    const portfolio = updateDb((db) => {
      db.portfolio = db.portfolio.map((entry) => {
        const vid = extractClientYouTubeId(entry.publishedUrl);
        if (!vid) return entry;
        const st = byId.get(vid);
        if (!st) return entry;
        syncedCount += 1;
        const views = Math.max(0, st.views);
        const milestone: PortfolioEntry['milestone'] =
          views >= 100_000 ? '100K+' : views >= 50_000 ? '50K+' : views >= 10_000 ? '10K+' : '0-10K';
        return {
          ...entry,
          views,
          likes: st.likes,
          commentsCount: st.comments,
          lastSyncedAt: nowIso,
          milestone,
        };
      });
      return db.portfolio;
    });

    res.json({ syncedCount, stats, portfolio });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'دریافت آمار زنده یوتیوب ناموفق بود.';
    const status = msg.includes('401') || msg.includes('403') || msg.includes('منقضی') ? 401 : 400;
    res.status(status).json({ error: msg });
  }
});

app.patch('/api/youtube/privacy', async (req, res) => {
  const token = parseBearerToken(req.headers.authorization);
  if (!token) {
    res.status(401).json({ error: 'توکن دسترسی گوگل/یوتیوب ارسال نشده است.' });
    return;
  }
  const { jobId, videoId, privacyStatus, publishAt } = req.body as {
    jobId?: string;
    videoId: string;
    privacyStatus: 'private' | 'unlisted' | 'public';
    publishAt?: string;
  };
  if (!videoId) {
    res.status(400).json({ error: 'شناسه ویدیوی یوتیوب مشخص نیست.' });
    return;
  }
  try {
    const updated = await updateYouTubeVideoPrivacy({
      accessToken: token,
      videoId,
      privacyStatus:
        privacyStatus === 'public' || privacyStatus === 'unlisted' ? privacyStatus : 'private',
      publishAt: publishAt || undefined,
    });
    if (jobId) {
      updateDb((db) => {
        if (db.jobs[jobId]?.youtubePublish) {
          db.jobs[jobId] = {
            ...db.jobs[jobId],
            youtubePublish: {
              ...db.jobs[jobId].youtubePublish!,
              privacyStatus: updated.privacyStatus,
              publishAt: updated.publishAt,
            },
          };
        }
      });
    }
    res.json({ status: updated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'تغییر وضعیت انتشار ناموفق بود.';
    const status = msg.includes('401') || msg.includes('403') || msg.includes('منقضی') ? 401 : 400;
    res.status(status).json({ error: msg });
  }
});

async function runFullSystemDiagnostics(): Promise<SystemDiagnosticReport> {
  const checks: SystemDiagnosticCheck[] = [];
  const db = readDb();

  // 1. FFmpeg binary check
  // 1. Real ffmpeg / ffprobe check
  const tools = await probeServerMediaTools({ bypassCache: true });
  if (tools.ffmpegReady && tools.ffprobeReady) {
    checks.push({
      id: 'ffmpeg',
      label: 'موتور تدوین و رندر FFmpeg',
      status: 'ok',
      detail: `${tools.ffmpeg.version || 'ffmpeg ready'} (${tools.ffmpeg.executablePath || 'PATH'}) | ${tools.ffprobe.version || 'ffprobe ready'} (${tools.ffprobe.executablePath || 'PATH'})`,
    });
  } else {
    checks.push({
      id: 'ffmpeg',
      label: 'موتور تدوین و رندر FFmpeg',
      status: 'error',
      detail: `FFmpeg: ${tools.ffmpeg.ready ? 'فعال' : tools.ffmpeg.error} | FFprobe: ${tools.ffprobe.ready ? 'فعال' : tools.ffprobe.error}`,
      suggestion: tools.ffmpeg.suggestion || tools.ffprobe.suggestion,
    });
  }

  // 2. Gemini API live ping
  const geminiStatus = await pingGeminiHealth();
  checks.push({
    id: 'gemini',
    label: 'هوش مصنوعی جیمینای (Gemini API)',
    status: geminiStatus.ok ? 'ok' : 'error',
    detail: geminiStatus.ok
      ? `${geminiStatus.detail} (${geminiStatus.latencyMs}ms)`
      : geminiStatus.detail,
    suggestion: geminiStatus.ok
      ? undefined
      : 'کلید GEMINI_API_KEY در Settings > Secrets یا وضعیت سهمیه API را بررسی کنید.',
  });

  // 3. Storage check
  try {
    const probeFile = resolveSafePath(WORK_DIR, `.diag-${Date.now()}.tmp`);
    fs.writeFileSync(probeFile, 'ok');
    fs.rmSync(probeFile, { force: true });
    checks.push({
      id: 'storage',
      label: 'فضای ذخیره‌سازی و کش استودیو',
      status: 'ok',
      detail: 'خواندن و نوشتن در دایرکتوری‌های آپلود، رندر و کش بدون خطاست.',
    });
  } catch (err) {
    checks.push({
      id: 'storage',
      label: 'فضای ذخیره‌سازی و کش استودیو',
      status: 'error',
      detail: err instanceof Error ? err.message : 'خطا در نوشتن فایل در WORK_DIR',
      suggestion: 'مجوز نوشتن دیسک سرور را بررسی کنید.',
    });
  }

  // 4. Termux mobile bridge check
  if (db.mobileBridge.tunnelUrl) {
    const tmx = await probeTermuxBridgeHealth(db.mobileBridge.tunnelUrl);
    checks.push({
      id: 'termux',
      label: 'پل Termux موبایل',
      status: tmx.reachable ? 'ok' : 'warning',
      detail: tmx.reachable
        ? `تانل ${db.mobileBridge.tunnelUrl} آنلاین است (${tmx.latencyMs}ms).`
        : `تانل ثبت‌شده (${db.mobileBridge.tunnelUrl}) در دسترس نیست: ${tmx.error}`,
      suggestion: tmx.reachable
        ? undefined
        : 'در Termux دستور bash ~/soheil.sh را اجرا و لینک جدید را ثبت کنید یا از YTDLnis/ضبط مرورگر استفاده کنید.',
    });
  } else {
    checks.push({
      id: 'termux',
      label: 'پل Termux موبایل',
      status: 'warning',
      detail: 'هنوز آدرس تانل Termux ثبت نشده است (اختیاری).',
      suggestion: 'برای دانلود خودکار بخش‌های یوتیوب از گوشی، در پنجره دریافت موبایل کد Termux را اجرا کنید.',
    });
  }

  // 5. Server yt-dlp status (direct server downloading intentionally disabled)
  checks.push({
    id: 'ytdlp',
    label: 'مسیر دریافت ویدیو (حافظه Termux)',
    status: 'ok',
    detail:
      'دانلود مستقیم از سرور ابری غیرفعال شده است تا خطای ربات/کپچا رخ ندهد؛ دریافت و برش منحصراً از طریق Termux انجام می‌شود.',
    suggestion: tools.ytDlpAvailable ? undefined : 'فایل اپیزود را از تب «فایل‌های Termux» انتخاب کنید.',
  });

  const activeJobsCount = Object.values(db.jobs).filter(
    (j) => j.status === 'queued' || j.status === 'probing' || j.status === 'rendering'
  ).length;
  const recentErrorsCount = getServerLogs(100, 'error').length;
  const hasCritical = checks.some((c) => c.status === 'error');
  const hasWarning = checks.some((c) => c.status === 'warning');

  const report: SystemDiagnosticReport = {
    scannedAt: new Date().toISOString(),
    overallStatus: hasCritical ? 'critical' : hasWarning ? 'degraded' : 'healthy',
    checks,
    activeJobsCount,
    recentErrorsCount,
  };
  lastDiagnosticReport = report;
  return report;
}

let lastDiagnosticReport: SystemDiagnosticReport | null = null;

app.get('/api/diagnostics/latest', (_req, res) => {
  res.json({ report: lastDiagnosticReport });
});

app.get('/api/logs', (req, res) => {
  const limit = Number(req.query.limit || 200);
  const rawLevel = typeof req.query.level === 'string' ? req.query.level : undefined;
  const level: StudioLogLevel | undefined =
    rawLevel === 'running' ||
    rawLevel === 'success' ||
    rawLevel === 'warning' ||
    rawLevel === 'error'
      ? rawLevel
      : undefined;
  res.json({ logs: getServerLogs(limit, level) });
});

app.post('/api/logs/clear', (_req, res) => {
  clearServerLogs();
  res.json({ ok: true });
});

app.post('/api/diagnostics/scan', async (_req, res) => {
  const log = beginTimedServerLog({
    source: 'system',
    stage: 'اسکن کامل سلامت سیستم',
    title: 'بررسی خودکار سلامت سرور، جیمینای، FFmpeg و پل Termux',
    detail: 'اجرای اسکن سراسری سلامت استودیو...',
    endpoint: '/api/diagnostics/scan',
  });
  try {
    const report = await runFullSystemDiagnostics();
    if (report.overallStatus === 'critical') {
      log.fail({
        detail: `اسکن سلامت پایان یافت: مشکل بحرانی در یکی از سرویس‌های اصلی (${report.checks
          .filter((c) => c.status === 'error')
          .map((c) => c.label)
          .join('، ')}).`,
        httpStatus: 200,
      });
    } else {
      log.succeed({
        detail: `اسکن سلامت تکمیل شد (${report.checks.filter((c) => c.status === 'ok').length}/${report.checks.length} بخش کاملاً سالم).`,
        httpStatus: 200,
      });
    }
    res.json({ report });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'اجرای اسکن سلامت ناموفق بود.';
    log.fail({ detail: msg, httpStatus: 500 });
    res.status(500).json({ error: msg });
  }
});

app.get('/api/chat/history', (_req, res) => {
  const db = readDb();
  res.json({ messages: Array.isArray(db.chatHistory) ? db.chatHistory : [] });
});

app.put('/api/chat/history', (req, res) => {
  const incoming = (req.body as { messages?: ChatMessage[] })?.messages;
  if (!Array.isArray(incoming)) {
    res.status(400).json({ error: 'فرمت تاریخچه گفتگو معتبر نیست.' });
    return;
  }
  const safeList = incoming
    .filter((m) => m && typeof m.id === 'string' && typeof m.text === 'string' && (m.role === 'user' || m.role === 'assistant'))
    .slice(-120);
  updateDb((db) => {
    db.chatHistory = safeList;
  });
  res.json({ ok: true, count: safeList.length });
});

app.delete('/api/chat/history', (_req, res) => {
  updateDb((db) => {
    db.chatHistory = [];
  });
  res.json({ ok: true });
});

app.post('/api/clip/chat-edit', async (req, res) => {
  const { instruction, currentTimeSec, hookHeadline, startSec, endSec, subtitles } = req.body as {
    instruction?: string;
    currentTimeSec?: number;
    hookHeadline?: string;
    startSec?: number;
    endSec?: number;
    subtitles?: SubtitleSegment[];
  };

  if (!instruction || !instruction.trim()) {
    res.status(400).json({ error: 'لطفاً دستور ویرایش را بنویسید.' });
    return;
  }

  try {
    const patch = await applyClipChatEditWithGemini({
      instruction: instruction.trim(),
      currentTimeSec: Number(currentTimeSec || 0),
      hookHeadline: String(hookHeadline || '').trim(),
      startSec: Number(startSec || 0),
      endSec: Number(endSec || 35),
      subtitles: Array.isArray(subtitles) ? subtitles : [],
    });
    res.json({ edit: patch });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? formatGeminiErrorFa(err.message) : 'اجرای دستور ویرایش ناموفق بود.',
    });
  }
});

app.post('/api/chat', async (req, res) => {
  const { messages, contextSummary, attachedLogs } = req.body as {
    messages: ChatMessage[];
    contextSummary: string;
    attachedLogs?: StudioLogEntry[];
  };
  if (!Array.isArray(messages) || messages.length === 0) {
    res.status(400).json({ error: 'پیام گفتگو ارسال نشده است.' });
    return;
  }
  const log = beginTimedServerLog({
    source: 'gemini',
    stage: 'دستیار هوشمند و عیب‌یاب',
    title: 'پاسخ دستیار هوشمند به درخواست کاربر',
    detail: `${messages.length} پیام${attachedLogs?.length ? ` + ${attachedLogs.length} لاگ ضمیمه` : ''}`,
    endpoint: '/api/chat',
  });
  try {
    const result = await chatWithClipperAssistant({
      messages,
      contextSummary: contextSummary || '',
      attachedLogs: Array.isArray(attachedLogs) ? attachedLogs : [],
      runDiagnosticsFn: runFullSystemDiagnostics,
      testTermuxFn: async () => {
        const db = readDb();
        const check = await probeTermuxBridgeHealth(db.mobileBridge.tunnelUrl);
        return {
          ...check,
          online: check.reachable,
          tunnelUrl: db.mobileBridge.tunnelUrl,
        };
      },
    });
    const assistantMsg: ChatMessage = {
      id: `a-${Date.now()}`,
      role: 'assistant',
      text: result.reply,
      timestamp: new Date().toISOString(),
      repairActions: Array.isArray(result.repairActions) ? result.repairActions : undefined,
      escalationReport:
        typeof result.escalationReport === 'string' ? result.escalationReport : undefined,
    };
    updateDb((db) => {
      db.chatHistory = [...messages, assistantMsg].slice(-120);
    });
    log.succeed({
      detail: `پاسخ تولید شد و در حافظه دائمی ذخیره شد${result.usedTools.length ? ` (ابزارهای اجراشده: ${result.usedTools.join('، ')})` : ''}.`,
      httpStatus: 200,
    });
    res.json({ ...result, savedMessageId: assistantMsg.id });
  } catch (err) {
    const msg = formatGeminiErrorFa(err);
    log.fail({
      detail: msg,
      cause: 'خطای ارتباط با Gemini API یا محدودیت موقت مدل/سهمیه.',
      suggestion: 'از دکمه اسکن سلامت برای بررسی کلید GEMINI_API_KEY و اتصال جیمینای استفاده کنید.',
      httpStatus: 500,
    });
    res.status(500).json({ error: msg });
  }
});

app.get('/api/history', (_req, res) => {
  const db = readDb();
  res.json({ clippedHistory: db.clippedHistory });
});

app.post('/api/history', (req, res) => {
  const record = req.body as Omit<ClippedHistoryRecord, 'id' | 'updatedAt'>;
  if (!record?.episodeId || !record?.hookHeadline) {
    res.status(400).json({ error: 'اطلاعات کلیپ ناقص است.' });
    return;
  }
  const newItem: ClippedHistoryRecord = {
    ...record,
    id: `hist-${Date.now()}`,
    updatedAt: new Date().toISOString(),
  };
  const updated = updateDb((db) => {
    db.clippedHistory = [newItem, ...db.clippedHistory.filter((h) => h.id !== newItem.id)];
    return db.clippedHistory;
  });
  res.json({ clippedHistory: updated, item: newItem });
});

app.get('/api/portfolio', (_req, res) => {
  const db = readDb();
  res.json({ portfolio: db.portfolio });
});

app.post('/api/portfolio', (req, res) => {
  const body = req.body as Omit<PortfolioEntry, 'id' | 'createdAt' | 'milestone'>;
  if (!body?.clipTitle || !body?.platform) {
    res.status(400).json({ error: 'عنوان کلیپ و پلتفرم الزامی است.' });
    return;
  }
  const views = Math.max(0, Number(body.views || 0));
  const viewedVsSwipedPct =
    typeof body.viewedVsSwipedPct === 'number' && Number.isFinite(body.viewedVsSwipedPct)
      ? Math.max(0, Math.min(100, Number(body.viewedVsSwipedPct)))
      : undefined;
  const avgPercentViewed =
    typeof body.avgPercentViewed === 'number' && Number.isFinite(body.avgPercentViewed)
      ? Math.max(0, Math.min(300, Number(body.avgPercentViewed)))
      : undefined;
  const milestone: PortfolioEntry['milestone'] =
    views >= 100_000 ? '100K+' : views >= 50_000 ? '50K+' : views >= 10_000 ? '10K+' : '0-10K';

  const entry: PortfolioEntry = {
    ...body,
    views,
    viewedVsSwipedPct,
    avgPercentViewed,
    milestone,
    id: `port-${Date.now()}`,
    createdAt: new Date().toISOString(),
  };
  const portfolio = updateDb((db) => {
    db.portfolio = [entry, ...db.portfolio];
    return db.portfolio;
  });
  res.json({ portfolio, entry });
});

app.patch('/api/portfolio/:id', (req, res) => {
  const views = Math.max(0, Number(req.body?.views ?? 0));
  const viewedVsSwipedPctRaw = req.body?.viewedVsSwipedPct;
  const avgPercentViewedRaw = req.body?.avgPercentViewed;
  const milestone: PortfolioEntry['milestone'] =
    views >= 100_000 ? '100K+' : views >= 50_000 ? '50K+' : views >= 10_000 ? '10K+' : '0-10K';

  const portfolio = updateDb((db) => {
    db.portfolio = db.portfolio.map((item) => {
      if (item.id !== req.params.id) return item;
      return {
        ...item,
        views,
        milestone,
        viewedVsSwipedPct:
          typeof viewedVsSwipedPctRaw === 'number' && Number.isFinite(viewedVsSwipedPctRaw)
            ? Math.max(0, Math.min(100, viewedVsSwipedPctRaw))
            : item.viewedVsSwipedPct,
        avgPercentViewed:
          typeof avgPercentViewedRaw === 'number' && Number.isFinite(avgPercentViewedRaw)
            ? Math.max(0, Math.min(300, avgPercentViewedRaw))
            : item.avgPercentViewed,
      };
    });
    return db.portfolio;
  });
  res.json({ portfolio });
});

app.delete('/api/portfolio/:id', (req, res) => {
  const portfolio = updateDb((db) => {
    db.portfolio = db.portfolio.filter((item) => item.id !== req.params.id);
    return db.portfolio;
  });
  res.json({ portfolio });
});

// Error handler for Multer & JSON errors
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    const msg =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'حجم فایل از سقف مجاز (۸۰۰ مگابایت) بیشتر است.'
        : `خطای آپلود فایل: ${err.message}`;
    res.status(400).json({ error: msg });
    return;
  }
  res.status(400).json({ error: err.message || 'خطای غیرمنتظره در سرور.' });
});

async function startServer() {
  const port = 3000;
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: {
          ignored: ['**/.studio-data/**', '**/.playwright-cli/**'],
        },
      },
      appType: 'spa',
    });
    // Vite 8 middleware mode still injects /@vite/client into index.html and connects
    // to ws://localhost:24678 even when hmr/ws are false. Serve a no-WebSocket ESM shim
    // so CSS injection works identically without console/proxy WebSocket errors.
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
let lastInsertedStyle;

function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    const cspNonce = document.querySelector('meta[property=csp-nonce]')?.nonce;
    if (cspNonce) style.setAttribute('nonce', cspNonce);
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}

function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}

function createHotContext() {
  const noop = () => {};
  return {
    data: {},
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    invalidate: noop,
    decline: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}

function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}

class ErrorOverlay extends HTMLElement {
  constructor() { super(); }
}

if (typeof customElements !== 'undefined' && !customElements.get('vite-error-overlay')) {
  customElements.define('vite-error-overlay', ErrorOverlay);
}

export { ErrorOverlay, createHotContext, injectQuery, removeStyle, updateStyle };
`.trimStart());
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Soheil Viral Clipper Studio listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
