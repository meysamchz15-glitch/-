import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface MediaToolStatus {
  name: 'ffmpeg' | 'ffprobe' | 'yt-dlp';
  ready: boolean;
  executablePath: string | null;
  version: string | null;
  error?: string;
  suggestion?: string;
}

export interface ServerMediaToolsReport {
  checkedAt: string;
  pathEnv: string;
  ffmpeg: MediaToolStatus;
  ffprobe: MediaToolStatus;
  ytDlp: MediaToolStatus;
  ffmpegReady: boolean;
  ffprobeReady: boolean;
  ytDlpAvailable: boolean;
}

const DEFAULT_SUGGESTIONS: Record<MediaToolStatus['name'], string> = {
  ffmpeg:
    'در Dockerfile یا محیط سرور بسته ffmpeg را نصب کنید (Debian/Ubuntu: apt-get install -y ffmpeg) و مطمئن شوید در PATH پردازش Node قرار دارد.',
  ffprobe:
    'ابزار ffprobe معمولاً همراه بسته ffmpeg نصب می‌شود؛ نصب ffmpeg و قرار داشتن آن در PATH را بررسی کنید.',
  'yt-dlp':
    'در Dockerfile یا ایمیج دائمی سرور python3 و باینری رسمی yt-dlp را در /usr/local/bin/yt-dlp نصب کنید (chmod a+rx). روی سرورهای ابری AI Studio اگر قابل نصب دائمی نیست، از تحلیل مستقیم Gemini، پل Termux یا YTDLnis استفاده کنید.',
};

async function resolveExecutablePath(bin: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('which', [bin], { timeout: 2500 });
    const found = stdout.trim().split(/\r?\n/)[0]?.trim();
    return found || null;
  } catch {
    return null;
  }
}

function extractFirstLine(raw: string): string | null {
  const first = raw.trim().split(/\r?\n/)[0]?.trim();
  return first ? first.slice(0, 180) : null;
}

export async function probeMediaTool(
  name: MediaToolStatus['name'],
  versionArgs: string[],
  timeoutMs = 4000
): Promise<MediaToolStatus> {
  const executablePath = await resolveExecutablePath(name);
  try {
    const { stdout, stderr } = await execFileAsync(name, versionArgs, {
      timeout: timeoutMs,
      maxBuffer: 512 * 1024,
    });
    const version = extractFirstLine(stdout || stderr);
    return {
      name,
      ready: true,
      executablePath,
      version,
    };
  } catch (err) {
    const errObj = err as NodeJS.ErrnoException & { stderr?: string };
    const code = errObj?.code;
    const rawDetail =
      code === 'ENOENT'
        ? `اجرایی ${name} در PATH پردازش Node یافت نشد.`
        : errObj?.stderr?.trim().split(/\r?\n/)[0] ||
          (err instanceof Error ? err.message : String(err));
    return {
      name,
      ready: false,
      executablePath,
      version: null,
      error: rawDetail.slice(0, 260),
      suggestion: DEFAULT_SUGGESTIONS[name],
    };
  }
}

const toolCache = new Map<string, { expiresAt: number; status: MediaToolStatus }>();

/**
 * Probes ffmpeg, ffprobe, and yt-dlp by actually executing their version flags
 * from the Node.js process environment (never relying on `which` alone).
 */
export async function probeServerMediaTools(options?: {
  bypassCache?: boolean;
}): Promise<ServerMediaToolsReport> {
  const bypass = Boolean(options?.bypassCache);
  const now = Date.now();

  const runCached = async (
    name: MediaToolStatus['name'],
    args: string[]
  ): Promise<MediaToolStatus> => {
    const cached = toolCache.get(name);
    if (!bypass && cached && cached.expiresAt > now) {
      return cached.status;
    }
    const status = await probeMediaTool(name, args);
    // Keep cache short so newly installed binaries are detected quickly without spawning on every request
    const ttlMs = status.ready ? 60_000 : 10_000;
    toolCache.set(name, { expiresAt: now + ttlMs, status });
    return status;
  };

  const [ffmpeg, ffprobe, ytDlp] = await Promise.all([
    runCached('ffmpeg', ['-version']),
    runCached('ffprobe', ['-version']),
    runCached('yt-dlp', ['--version']),
  ]);

  return {
    checkedAt: new Date().toISOString(),
    pathEnv: process.env.PATH || '',
    ffmpeg,
    ffprobe,
    ytDlp,
    ffmpegReady: ffmpeg.ready,
    ffprobeReady: ffprobe.ready,
    ytDlpAvailable: ytDlp.ready,
  };
}
