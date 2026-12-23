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
} from './src/shared/types';
import {
  buildSubtitlesFromTranscript,
  buildTimelineSegments,
  computeMobileQueueSliceWindows,
  computePortfolioAnalytics,
  deriveDefaultEditorCues,
  evaluateMultiAgentConsensus,
  extractClientYouTubeId,
  generatePairingCode,
  isDisallowedIpAddress,
  isValidCloudflareTunnelHostname,
  normalizeAndExtractBridgeTunnelUrl,
  parseSafeExternalVideoUrl,
  validateBridgeTunnelUrl,
  type MobileQueueCue,
} from './src/utils/clipMath';
import {
  extractFetchErrorDetails,
  formatBridgeFetchErrorFa,
} from './src/utils/termuxBridge';
import {
  detectMobilePlayerCrop,
  detectSilences,
  detectSyncSlateEndSec,
  embedCoverArtInMp4,
  extractAndCropClipSegment,
  extractCompressedAudio,
  extractKeyframesForFraming,
  extractTimelineAudio,
  generateSamplePodcastVideo,
  normalizeUploadedMediaToMp4,
  probeMedia,
  renderReelsCoverPng,
  renderVerticalShort,
} from './server/ffmpegPipeline';
import {
  fetchConnectedYouTubeChannel,
  fetchYouTubeVideoStats,
  parseBearerToken,
  updateYouTubeVideoPrivacy,
  uploadShortToYouTube,
} from './server/youtubeUploadService';
import {
  analyzeAudioFileWithGemini,
  analyzeYouTubeEpisodeWithGemini,
  canonicalizeYouTubeWatchUrl,
  chatWithClipperAssistant,
  detectSubjectFocusXWithGemini,
  extractTimedSubtitlesWithGemini,
  generateAiEditDirectorPlanWithGemini,
  generateAnalyticsInsightsWithGemini,
  generateCoverDesignWithGemini,
  generateSocialPackWithGemini,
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
  validateYouTubeUrl,
} from './server/youtubeIngest';
import {
  beginTimedServerLog,
  clearServerLogs,
  getServerLogs,
  logStudioEvent,
} from './server/logger';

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
    const start = Number.parseInt(parts[0], 10);
    const end = parts[1] ? Number.parseInt(parts[1], 10) : fileSize - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start >= fileSize || end >= fileSize) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Content-Length': chunkSize,
      'Content-Type': contentType,
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type': contentType,
    });
    fs.createReadStream(filePath).pipe(res);
  }
}

let cachedYtDlpAvailable: boolean | null = null;
async function checkYtDlpAvailable(): Promise<boolean> {
  if (cachedYtDlpAvailable !== null) return cachedYtDlpAvailable;
  try {
    await execFileAsync('which', ['yt-dlp'], { timeout: 2500 });
    cachedYtDlpAvailable = true;
  } catch {
    cachedYtDlpAvailable = false;
  }
  return cachedYtDlpAvailable;
}
void checkYtDlpAvailable();

app.get('/api/health', async (_req, res) => {
  let ffmpegReady = false;
  try {
    await execFileAsync('ffmpeg', ['-version'], { timeout: 3000 });
    ffmpegReady = true;
  } catch {
    ffmpegReady = false;
  }
  const ytDlpAvailable = await checkYtDlpAvailable();
  res.json({
    ok: true,
    ffmpegReady,
    ytDlpAvailable,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    youtubeApiConfigured: Boolean(process.env.YOUTUBE_API_KEY?.trim()),
  });
});

app.get('/api/state', (_req, res) => {
  const db = readDb();
  res.json({
    episodes: db.episodes,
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
    await assertPublicExternalHost(new URL(valid.baseUrl), { allowProxyFallback: true });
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
  return `#!/data/data/com.termux/files/usr/bin/bash
set -e
NEED_PKG=0
for bin in node ffmpeg yt-dlp cloudflared; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    NEED_PKG=1
  fi
done

if [ "$NEED_PKG" -eq 1 ]; then
  echo "=== Installing missing packages for Soheil Clipper Bridge ==="
  pkg update -y || true
  pkg install -y nodejs ffmpeg python curl || true
  command -v yt-dlp >/dev/null 2>&1 || pkg install -y yt-dlp || pip install -U yt-dlp || true
  command -v cloudflared >/dev/null 2>&1 || pkg install -y cloudflared || (pkg install -y tur-repo && pkg install -y cloudflared) || true
else
  echo "=== All dependencies ready (fast boot) ==="
fi

for bin in node ffmpeg yt-dlp cloudflared; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    echo "ERROR: Required Termux dependency '$bin' is missing."
    echo "Run 'pkg update -y' and 'pkg install -y nodejs ffmpeg python curl yt-dlp cloudflared' manually."
    exit 1
  fi
done

mkdir -p ~/soheil-bridge
cat <<'EOF' > ~/soheil-bridge/bridge.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const PAIRING_CODE = '${pairingCode}';
const STUDIO_ORIGIN = '${origin}';
const PORT = 8787;

function fmtHms(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? [h, m, r].map((v) => String(v).padStart(2, '0')).join(':')
    : [m, r].map((v) => String(v).padStart(2, '0')).join(':');
}

function isValidYt(ytUrl) {
  return /^https:\\/\\/(www\\.|m\\.)?(youtube\\.com|youtu\\.be)\\//i.test(ytUrl);
}

function setCorsHeaders(req, res) {
  const origin = req.headers.origin;
  res.setHeader('Access-Control-Allow-Origin', origin ? String(origin) : '*');
  if (origin) res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-pairing-code');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Type');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  res.setHeader('Access-Control-Max-Age', '86400');
}

const server = http.createServer(async (req, res) => {
  setCorsHeaders(req, res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }
  const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
  if (reqUrl.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, version: 2, cors: true, capabilities: ['clip', 'audio', 'info'] }));
    return;
  }

  if (reqUrl.pathname === '/info') {
    if (req.headers['x-pairing-code'] !== PAIRING_CODE) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid pairing code' }));
      return;
    }
    const ytUrl = reqUrl.searchParams.get('url') || '';
    if (!isValidYt(ytUrl)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid YouTube URL' }));
      return;
    }
    try {
      const { stdout } = await execFileAsync('yt-dlp', [
        '--dump-single-json', '--no-warnings', '--skip-download', ytUrl
      ], { timeout: 25000, maxBuffer: 8 * 1024 * 1024 });
      const meta = JSON.parse(stdout);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ title: meta.title || '', duration: meta.duration || 0 }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err?.message || 'yt-dlp info failed' }));
    }
    return;
  }

  if (reqUrl.pathname === '/audio') {
    if (req.headers['x-pairing-code'] !== PAIRING_CODE) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid pairing code' }));
      return;
    }
    const ytUrl = reqUrl.searchParams.get('url') || '';
    if (!isValidYt(ytUrl)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid YouTube URL' }));
      return;
    }
    const tmpBase = path.join(process.env.HOME || '/tmp', 'soheil-bridge', 'audio_' + Date.now());
    const tmpRaw = tmpBase + '.m4a';
    const tmpMp3 = tmpBase + '.mp3';
    try {
      await execFileAsync('yt-dlp', [
        '-f', 'ba[abr<=96]/ba/b',
        '-o', tmpRaw,
        ytUrl
      ], { timeout: 110000, maxBuffer: 10 * 1024 * 1024 });
      await execFileAsync('ffmpeg', [
        '-y', '-i', tmpRaw, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '32k', tmpMp3
      ], { timeout: 90000 });
      const stat = fs.statSync(tmpMp3);
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': String(stat.size) });
      const stream = fs.createReadStream(tmpMp3);
      stream.pipe(res);
      stream.on('close', () => {
        fs.rmSync(tmpRaw, { force: true });
        fs.rmSync(tmpMp3, { force: true });
      });
    } catch (err) {
      fs.rmSync(tmpRaw, { force: true });
      fs.rmSync(tmpMp3, { force: true });
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err?.message || 'yt-dlp audio failed' }));
    }
    return;
  }

  if (reqUrl.pathname === '/clip') {
    if (req.headers['x-pairing-code'] !== PAIRING_CODE) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid pairing code' }));
      return;
    }
    const ytUrl = reqUrl.searchParams.get('url') || '';
    const startSec = Number(reqUrl.searchParams.get('start') || 0);
    const endSec = Number(reqUrl.searchParams.get('end') || 40);
    if (!isValidYt(ytUrl)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid YouTube URL' }));
      return;
    }
    const tmpOut = path.join(process.env.HOME || '/tmp', 'soheil-bridge', 'clip_' + Date.now() + '.mp4');
    try {
      const section = '*' + fmtHms(startSec) + '-' + fmtHms(Math.max(startSec + 5, endSec));
      await execFileAsync('yt-dlp', [
        '--download-sections', section,
        '--force-keyframes-at-cuts',
        '-f', 'bv*[height<=1080]+ba/b[height<=1080]/b',
        '--merge-output-format', 'mp4',
        '-o', tmpOut,
        ytUrl
      ], { timeout: 110000, maxBuffer: 10 * 1024 * 1024 });
      const stat = fs.statSync(tmpOut);
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': String(stat.size) });
      const stream = fs.createReadStream(tmpOut);
      stream.pipe(res);
      stream.on('close', () => fs.rmSync(tmpOut, { force: true }));
    } catch (err) {
      fs.rmSync(tmpOut, { force: true });
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err?.message || 'yt-dlp failed' }));
    }
    return;
  }
  res.writeHead(404);
  res.end();
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('Termux Bridge v2 listening on 127.0.0.1:' + PORT);
  console.log('>>> DIRECT PHONE MODE READY (CORS + PNA enabled)! Chrome on this phone can connect directly to http://127.0.0.1:' + PORT);
  console.log('Starting Cloudflare Tunnel using stable HTTP/2 (TCP 443 for mobile/VPN)...');
  const cf = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', 'http://127.0.0.1:' + PORT]);
  let activeUrl = '';
  let edgeConnected = false;
  const copyToClipboard = (url) => {
    execFile('termux-clipboard-set', [url], { timeout: 3000 }, (err) => {
      if (!err) {
        console.log('>>> Copied exact tunnel link to clipboard! Just tap Paste in the app.');
      }
    });
  };
  const register = async (url) => {
    try {
      const r = await fetch(STUDIO_ORIGIN + '/api/bridge/register', {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pairingCode: PAIRING_CODE, tunnelUrl: url })
      });
      const ct = String(r.headers.get('content-type') || '').toLowerCase();
      if (r.status >= 300 && r.status < 400) {
        console.log('Auto-pair blocked by auth redirect (HTTP ' + r.status + ') — normal on ais-dev preview.');
        console.log('>>> Paste the TUNNEL LINK manually inside the app modal (Pairing Code: ' + PAIRING_CODE + ').');
        return;
      }
      if (!r.ok || !ct.includes('application/json')) {
        console.log('Auto-pair returned HTTP ' + r.status + ' (not JSON — normal on ais-dev preview).');
        console.log('>>> Paste the TUNNEL LINK manually inside the app modal (Pairing Code: ' + PAIRING_CODE + ').');
        return;
      }
      const data = await r.json().catch(() => null);
      if (data && data.ok === true) {
        console.log('CONFIRMED: Paired automatically with Studio (Code ' + PAIRING_CODE + ')');
      } else {
        console.log('Auto-pair rejected by Studio:', (data && data.error) || 'unknown error');
        console.log('>>> Copy the updated script from the app if pairing code changed.');
      }
    } catch (e) {
      console.error('Register retry pending:', e?.message);
    }
  };
  const onLog = (chunk) => {
    const txt = String(chunk);
    const m = txt.match(/https:\\/\\/[a-z0-9-]+\\.trycloudflare\\.com/i);
    if (m && m[0] !== activeUrl) {
      activeUrl = m[0];
      console.log('\\n==================================================');
      console.log('TUNNEL LINK (copy full URL):');
      console.log(activeUrl);
      console.log('PAIRING CODE: ' + PAIRING_CODE);
      console.log('==================================================\\n');
      copyToClipboard(activeUrl);
      void register(activeUrl);
    }
    if (!edgeConnected && /Registered tunnel connection/i.test(txt)) {
      edgeConnected = true;
      console.log('>>> CLOUDFLARE EDGE CONNECTED (HTTP/2 ready)! Now tap Connect in the app.');
    }
    if (/\\bERR\\b|failed to connect|Unable to establish connection/i.test(txt)) {
      console.log('[CF]', txt.trim().slice(0, 220));
    }
  };
  cf.stdout.on('data', onLog);
  cf.stderr.on('data', onLog);
  cf.on('close', (code) => {
    console.log('cloudflared exited with code ' + code + ' — run bash ~/soheil.sh again.');
  });
  setInterval(() => { if (activeUrl) void register(activeUrl); }, 240000);
});
EOF

echo "Starting Soheil Termux Bridge (Keep Termux open or enable Wake Lock)..."
node ~/soheil-bridge/bridge.mjs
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
    await assertPublicExternalHost(new URL(valid.baseUrl), { allowProxyFallback: true });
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
    await assertPublicExternalHost(new URL(valid.baseUrl), { allowProxyFallback: true });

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
      res.setHeader('Cache-Control', 'private, max-age=120');
      res.json(cached.payload);
      return;
    }

    const result = await fetchSoheilChannelEpisodes(handle);
    episodesFeedCache.set(cacheKey, {
      expiresAt: Date.now() + EPISODES_CACHE_TTL_MS,
      payload: result,
    });
    updateDb((db) => {
      db.episodes = result.episodes;
    });
    res.setHeader('Cache-Control', 'private, max-age=120');
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'خطا در اسکن کانال یوتیوب.',
    });
  }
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
  options?: { allowProxyFallback?: boolean }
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
      `دامنه «${host}» ناقص یا نامعتبر است. مطمئن شوید کل لینک از https:// تا انتهای .trycloudflare.com کپی شده باشد.`
    );
  }
  if (!isValidCloudflareTunnelHostname(host)) {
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
    const sampleEpisodeTitle = 'اپیزود نمونه استودیو: قانون ۹۰ ثانیه و فیلتر برند سهیل';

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
          'شروع مستقیم با شوک ذهنی و عدد ملموس (۷ سال و ۹۰ ثانیه)، بدون حاشیه و کاملاً هم‌راستا با برند شخصی سهیل اقتصادی.',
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
        id: 'sample-cand-3-badpr',
        episodeId: sampleEpisodeId,
        episodeTitle: sampleEpisodeTitle,
        hookHeadline: 'جنجال تقطیع‌شده درباره روابط (تست فیلتر برند)',
        category: 'فیلتر Bad PR',
        startSec: 16.0,
        endSec: 43.0,
        flashForwardStartSec: 20.0,
        flashForwardEndSec: 22.5,
        flashForwardQuote: 'جمله خارج از کانتکست...',
        scores: {
          viralPotential: 95,
          brandSafety: 32,
          verdict: 'REJECT',
          rejectionReason:
            'مردود توسط پلیس برند محمد و سهیل: اگرچه تیتر کلیک‌بیتی ویو می‌گیرد، اما تقطیع خارج از کانتکست باعث سوءبرداشت و آسیب جدی به اعتبار کامیونیتی سهیل می‌شود.',
          hooksScore: 93,
          adviceScore: 18,
          storyScore: 45,
          cleanControversyScore: 15,
        },
        transcriptPreview:
          'این بخش به‌طور عمدی برای نمایش عملکرد فیلتر ضد Bad PR قرار داده شده تا ببینید چطور کلیپ‌های پرخطر حتی با ویوی بالا مسدود می‌شوند.',
        reasonSummary:
          'رد شده توسط Anti-Bad-PR Police؛ تیم رسمی سهیل و محمد چنین کلیپ‌هایی را بدون در نظر گرفتن تعداد ویو رد می‌کند.',
        callouts: [],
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
      return {
        ...withCues,
        recommendedFocusX: 0.5,
        agentDeliberation: evaluateMultiAgentConsensus({
          candidate: withCues,
          clippedHistory: existingDb.clippedHistory,
          portfolioSummary,
          minBrandSafety: 65,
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
    raw === 'tension_tick' || raw === 'cinematic_rise' || raw === 'phonk_drive'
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
      const videoPath = resolveSafePath(UPLOADS_DIR, source.filename);
      const tempAudioPath = resolveSafePath(WORK_DIR, `analyze-${Date.now()}.mp3`);
      try {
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
      } finally {
        fs.rmSync(tempAudioPath, { force: true });
      }
    } else if (youtubeUrl) {
      validateYouTubeUrl(youtubeUrl);
      const canonicalYt = canonicalizeYouTubeWatchUrl(youtubeUrl);

      let directError: Error | null = null;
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
      } catch (err) {
        directError = err instanceof Error ? err : new Error('تحلیل مستقیم یوتیوب ناموفق بود.');
        logStudioEvent({
          source: 'gemini',
          level: 'warning',
          stage: 'شکار لحظات وایرال',
          title: 'تلاش تحلیل مستقیم یوتیوب متوقف شد — بررسی مسیر جایگزین Termux',
          detail: directError.message,
          cause: 'پردازش مستقیم لینک یوتیوب در جیمینای ممکن است روی برخی ویدیوهای طولانی یا دارای محدودیت خطا بدهد.',
          suggestion: 'در حال بررسی پل Termux برای دریافت فایل صوتی کم‌حجم اپیزود...',
          endpoint: '/api/analyze/moments',
          episodeId: targetEpisodeId,
        });
      }

      // Automatic fallback: pull lightweight compressed audio from Termux bridge /audio endpoint
      if (candidates.length === 0) {
        const tunnelUrl = snapshotDb.mobileBridge.tunnelUrl;
        const termuxHealth = tunnelUrl ? await probeTermuxBridgeHealth(tunnelUrl) : null;
        if (tunnelUrl && termuxHealth?.reachable) {
          const fallbackAudioPath = resolveSafePath(WORK_DIR, `tmx-audio-${Date.now()}.mp3`);
          try {
            logStudioEvent({
              source: 'termux',
              level: 'running',
              stage: 'دریافت صوت جایگزین از Termux',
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
              throw new Error(
                `اندپوینت /audio روی Termux پاسخ نداد (HTTP ${audioRes.status}). اگر ~/soheil.sh قدیمی است، یک بار اسکریپت جدید را کپی و اجرا کنید.`
              );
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
            const audioProbe = await probeMedia(fallbackAudioPath);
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
            logStudioEvent({
              source: 'termux',
              level: 'success',
              stage: 'دریافت صوت جایگزین از Termux',
              title: 'صوت اپیزود از Termux دریافت و با موفقیت تحلیل شد',
              detail: `مدت صوت: ${audioProbe.durationSec.toFixed(0)} ثانیه · ${candidates.length} کلیپ شکار شد.`,
              episodeId: targetEpisodeId,
            });
          } catch (tmxErr) {
            const tmxMsg = tmxErr instanceof Error ? tmxErr.message : 'خطای صوتی Termux';
            throw new Error(
              `تحلیل مستقیم یوتیوب ناموفق بود (${directError?.message || 'خطا'}) و مسیر جایگزین Termux نیز به خطا خورد: ${tmxMsg}`
            );
          } finally {
            fs.rmSync(fallbackAudioPath, { force: true });
          }
        } else if (directError) {
          throw directError;
        }
      }
    } else {
      res.status(400).json({ error: 'لطفاً لینک یوتیوب یا فایل MP4 را انتخاب کنید.' });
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
    res.json(plan);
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
  };

  const db = readDb();
  const source = db.sources[sourceId];
  if (!source) {
    res.status(404).json({
      error: 'برای رندر واقعی MP4، ابتدا فایل اپیزود (یا نمونه استودیویی) را بارگذاری کنید.',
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
  try {
    await execFileAsync('ffmpeg', ['-version'], { timeout: 3000 });
    checks.push({
      id: 'ffmpeg',
      label: 'موتور تدوین و رندر FFmpeg',
      status: 'ok',
      detail: 'FFmpeg و FFprobe روی سرور فعال و آماده پردازش MP4 هستند.',
    });
  } catch {
    checks.push({
      id: 'ffmpeg',
      label: 'موتور تدوین و رندر FFmpeg',
      status: 'error',
      detail: 'باینری FFmpeg روی سرور یافت نشد یا پاسخ نداد.',
      suggestion: 'نیاز به بررسی محیط سرور و نصب ffmpeg است.',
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

  // 5. Server yt-dlp status (informational)
  const ytDlpReady = await checkYtDlpAvailable();
  checks.push({
    id: 'ytdlp',
    label: 'ابزار دانلود مستقیم سرور (yt-dlp)',
    status: ytDlpReady ? 'ok' : 'warning',
    detail: ytDlpReady
      ? 'yt-dlp مستقیماً روی سرور فعال است.'
      : 'yt-dlp روی کانتینر ابری نصب نیست (طبیعی — جایگزین: تحلیل مستقیم جیمینای، پل Termux گوشی یا YTDLnis).',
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
    log.succeed({
      detail: `پاسخ تولید شد${result.usedTools.length ? ` (ابزارهای اجراشده: ${result.usedTools.join('، ')})` : ''}.`,
      httpStatus: 200,
    });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'دستیار جیمینای در دسترس نیست.';
    log.fail({
      detail: msg,
      cause: 'خطای ارتباط با Interactions API یا تاریخچه مکالمه.',
      suggestion: 'دوباره پیام خود را ارسال کنید یا از دکمه اسکن سلامت استفاده کنید.',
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
        watch: {
          ignored: ['**/.studio-data/**', '**/.playwright-cli/**'],
        },
      },
      appType: 'spa',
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
