import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import type {
  BgmTrackId,
  LibraryMediaCategory,
  StockLibraryItem,
} from '../src/shared/types';
import { BGM_TRACK_CATALOG, parseSafeExternalVideoUrl } from '../src/utils/clipMath';
import { LIBRARY_CACHE_DIR, ensureStudioDirs, resolveSafePath } from './storage';

const execFileAsync = promisify(execFile);

interface SearchCacheEntry {
  expiresAt: number;
  items: StockLibraryItem[];
}

const searchCache = new Map<string, SearchCacheEntry>();
const SEARCH_TTL_MS = 3 * 60 * 1000;

export function writeWavMonoPcm(filePath: string, sampleRate: number, pcmData: Buffer): void {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmData.length, 40);
  fs.writeFileSync(filePath, Buffer.concat([header, pcmData]));
}

export function synthesizeBgmTrackWav(params: {
  trackId: BgmTrackId;
  durationSec: number;
  outPath: string;
}): string {
  const sampleRate = 44100;
  const durationSec = Math.max(2, params.durationSec);
  const totalSamples = Math.ceil(durationSec * sampleRate);
  const bgmPcm = Buffer.alloc(totalSamples * 2);

  if (params.trackId === 'tension_tick') {
    const stepSec = 60 / 112 / 2; // 112 BPM eighth tick
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const drone =
        (Math.sin(2 * Math.PI * 73.42 * t) * 0.4 +
          Math.sin(2 * Math.PI * 110.0 * t) * 0.28 +
          Math.sin(2 * Math.PI * 146.83 * t) * 0.16) *
        0.22;
      const tickPhase = (t % stepSec) / stepSec;
      const isAccent = Math.floor(t / stepSec) % 4 === 0;
      const tickEnv = Math.exp(-38 * tickPhase);
      const tickFreq = isAccent ? 1850 : 1280;
      const tick = Math.sin(2 * Math.PI * tickFreq * t) * tickEnv * (isAccent ? 0.24 : 0.13);
      const fadeIn = Math.min(1, t / 0.8);
      const fadeOut = Math.min(1, Math.max(0, (durationSec - t) / 0.8));
      const val = (drone + tick) * fadeIn * fadeOut * 0.5;
      bgmPcm.writeInt16LE(Math.round(Math.max(-0.9, Math.min(0.9, val)) * 32767), i * 2);
    }
  } else if (params.trackId === 'cinematic_rise') {
    const chords = [
      [130.81, 196.0, 261.63, 329.63], // Cmaj
      [146.83, 220.0, 293.66, 349.23], // Dm7
      [110.0, 164.81, 220.0, 329.63], // Am
      [98.0, 146.83, 196.0, 293.66], // Gsus4
    ];
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const chord = chords[Math.floor(t / 4) % chords.length];
      const swell = 0.65 + 0.35 * Math.sin(2 * Math.PI * 0.25 * t);
      const pad =
        (Math.sin(2 * Math.PI * chord[0] * t) * 0.34 +
          Math.sin(2 * Math.PI * chord[1] * t) * 0.26 +
          Math.sin(2 * Math.PI * chord[2] * t) * 0.22 +
          Math.sin(2 * Math.PI * chord[3] * t) * 0.18) *
        0.24 *
        swell;
      const fadeIn = Math.min(1, t / 1.4);
      const fadeOut = Math.min(1, Math.max(0, (durationSec - t) / 1.2));
      const val = pad * fadeIn * fadeOut * 0.52;
      bgmPcm.writeInt16LE(Math.round(Math.max(-0.9, Math.min(0.9, val)) * 32767), i * 2);
    }
  } else if (params.trackId === 'phonk_drive') {
    const beatSec = 60 / 124;
    const bassNotes = [55.0, 55.0, 65.41, 49.0]; // A1, A1, C2, G1
    const leadNotes = [440.0, 523.25, 493.88, 392.0, 440.0, 587.33, 523.25, 493.88];
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const beatPhase = (t % beatSec) / beatSec;
      const subIdx = Math.floor(t / (beatSec * 2)) % bassNotes.length;
      const kickEnv = Math.exp(-11 * beatPhase);
      const bass = Math.sin(2 * Math.PI * bassNotes[subIdx] * t) * (0.28 + kickEnv * 0.25);
      const leadStep = Math.floor(t / (beatSec * 0.5)) % leadNotes.length;
      const leadPhase = (t % (beatSec * 0.5)) / (beatSec * 0.5);
      const leadEnv = Math.exp(-7 * leadPhase);
      const leadFreq = leadNotes[leadStep];
      const cowbell =
        (Math.sin(2 * Math.PI * leadFreq * t) * 0.6 +
          Math.sin(2 * Math.PI * leadFreq * 1.498 * t) * 0.4) *
        leadEnv *
        0.13;
      const fadeIn = Math.min(1, t / 0.6);
      const fadeOut = Math.min(1, Math.max(0, (durationSec - t) / 0.8));
      const val = (bass + cowbell) * fadeIn * fadeOut * 0.46;
      bgmPcm.writeInt16LE(Math.round(Math.max(-0.9, Math.min(0.9, val)) * 32767), i * 2);
    }
  } else if (params.trackId === 'lofi_warm') {
    // 82 BPM warm lo-fi Rhodes chords + soft brushed pulse
    const beatSec = 60 / 82;
    const chords = [
      [174.61, 220.0, 261.63, 329.63], // Fmaj7
      [164.81, 196.0, 246.94, 293.66], // Em7
      [146.83, 174.61, 220.0, 261.63], // Dm7
      [130.81, 164.81, 196.0, 246.94], // Cmaj7
    ];
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const chord = chords[Math.floor(t / (beatSec * 4)) % chords.length];
      const barPos = (t % (beatSec * 4)) / (beatSec * 4);
      const env = Math.sin(Math.PI * Math.min(1, barPos * 1.15)) * 0.8 + 0.2;
      const keys =
        (Math.sin(2 * Math.PI * chord[0] * t) * 0.32 +
          Math.sin(2 * Math.PI * chord[1] * t) * 0.26 +
          Math.sin(2 * Math.PI * chord[2] * t) * 0.22 +
          Math.sin(2 * Math.PI * chord[3] * t) * 0.16) *
        env *
        0.22;
      const beatPhase = (t % beatSec) / beatSec;
      const softKick = Math.exp(-18 * beatPhase) * Math.sin(2 * Math.PI * 62 * t) * 0.18;
      const crackle = (Math.random() * 2 - 1) * 0.008;
      const fadeIn = Math.min(1, t / 1.0);
      const fadeOut = Math.min(1, Math.max(0, (durationSec - t) / 1.0));
      const val = (keys + softKick + crackle) * fadeIn * fadeOut * 0.54;
      bgmPcm.writeInt16LE(Math.round(Math.max(-0.9, Math.min(0.9, val)) * 32767), i * 2);
    }
  } else if (params.trackId === 'synth_focus') {
    // 108 BPM modern business synth arpeggio pulse
    const stepSec = 60 / 108 / 2;
    const arp = [220.0, 261.63, 329.63, 392.0, 329.63, 261.63, 293.66, 392.0];
    const bassLine = [55.0, 65.41, 73.42, 49.0];
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const stepIdx = Math.floor(t / stepSec) % arp.length;
      const stepPhase = (t % stepSec) / stepSec;
      const bassFreq = bassLine[Math.floor(t / (stepSec * 8)) % bassLine.length];
      const pluck =
        (Math.sin(2 * Math.PI * arp[stepIdx] * t) * 0.7 +
          Math.sin(2 * Math.PI * arp[stepIdx] * 2 * t) * 0.25) *
        Math.exp(-8 * stepPhase) *
        0.16;
      const sub = Math.sin(2 * Math.PI * bassFreq * t) * 0.22;
      const fadeIn = Math.min(1, t / 0.7);
      const fadeOut = Math.min(1, Math.max(0, (durationSec - t) / 0.9));
      const val = (pluck + sub) * fadeIn * fadeOut * 0.5;
      bgmPcm.writeInt16LE(Math.round(Math.max(-0.9, Math.min(0.9, val)) * 32767), i * 2);
    }
  } else {
    // doc_pulse default
    const chords = [
      [110.0, 164.81, 220.0, 261.63],
      [87.31, 130.81, 174.61, 220.0],
      [98.0, 146.83, 196.0, 246.94],
      [82.41, 123.47, 164.81, 196.0],
    ];
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const chord = chords[Math.floor(t / 4) % chords.length];
      const pad =
        (Math.sin(2 * Math.PI * chord[0] * t) * 0.35 +
          Math.sin(2 * Math.PI * chord[1] * t) * 0.25 +
          Math.sin(2 * Math.PI * chord[2] * t) * 0.2 +
          Math.sin(2 * Math.PI * chord[3] * t) * 0.15) *
        0.22;
      const beatPhase = (t % 0.65) / 0.65;
      const pulse = Math.exp(-14 * beatPhase) * Math.sin(2 * Math.PI * 58 * t) * 0.25;
      const fadeIn = Math.min(1, t / 1.0);
      const fadeOut = Math.min(1, Math.max(0, (durationSec - t) / 1.0));
      const val = (pad + pulse) * fadeIn * fadeOut * 0.48;
      bgmPcm.writeInt16LE(Math.round(Math.max(-0.9, Math.min(0.9, val)) * 32767), i * 2);
    }
  }

  writeWavMonoPcm(params.outPath, sampleRate, bgmPcm);
  return params.outPath;
}

export async function ensureStudioLibraryAssetFile(presetId: string): Promise<{
  filePath: string;
  filename: string;
  contentType: string;
  mediaType: LibraryMediaCategory;
}> {
  ensureStudioDirs();

  if (presetId.startsWith('studio-bgm-')) {
    const raw = presetId.replace('studio-bgm-', '');
    const trackId: BgmTrackId =
      raw === 'tension_tick' ||
      raw === 'cinematic_rise' ||
      raw === 'phonk_drive' ||
      raw === 'lofi_warm' ||
      raw === 'synth_focus'
        ? raw
        : 'doc_pulse';
    const filename = `lib_bgm_${trackId}.wav`;
    const filePath = resolveSafePath(LIBRARY_CACHE_DIR, filename);
    if (!fs.existsSync(filePath)) {
      synthesizeBgmTrackWav({ trackId, durationSec: 60, outPath: filePath });
    }
    return { filePath, filename, contentType: 'audio/wav', mediaType: 'bgm' };
  }

  if (presetId.startsWith('studio-sfx-')) {
    const kind = presetId.replace('studio-sfx-', '');
    const filename = `lib_sfx_studio_${kind}.wav`;
    const filePath = resolveSafePath(LIBRARY_CACHE_DIR, filename);
    if (!fs.existsSync(filePath)) {
      const sampleRate = 44100;
      const durationSec = kind === 'riser' ? 0.75 : kind === 'ding' ? 0.6 : kind === 'cash' ? 0.55 : 0.45;
      const totalSamples = Math.floor(durationSec * sampleRate);
      const pcm = Buffer.alloc(totalSamples * 2);
      for (let i = 0; i < totalSamples; i++) {
        const t = i / sampleRate;
        const p = i / totalSamples;
        let v = 0;
        if (kind === 'whoosh') {
          const env = Math.sin(Math.PI * p);
          v = (Math.sin(2 * Math.PI * (220 + 950 * p) * t) * 0.4 + (Math.random() * 2 - 1) * 0.25) * env * 0.5;
        } else if (kind === 'pop') {
          v = Math.sin(2 * Math.PI * (760 * Math.exp(-8 * p) + 180) * t) * Math.exp(-14 * p) * 0.5;
        } else if (kind === 'boom') {
          v = Math.sin(2 * Math.PI * (120 * Math.exp(-4 * p) + 42) * t) * Math.exp(-5.5 * p) * 0.65;
        } else if (kind === 'ding') {
          v =
            (Math.sin(2 * Math.PI * 1046.5 * t) * 0.55 + Math.sin(2 * Math.PI * 1568 * t) * 0.3) *
            Math.exp(-5.5 * p) *
            0.5;
        } else if (kind === 'shutter') {
          const c1 = Math.exp(-36 * p);
          const c2 = p > 0.22 ? Math.exp(-40 * (p - 0.22)) * 0.85 : 0;
          v = (Math.random() * 2 - 1) * (c1 + c2) * 0.55;
        } else if (kind === 'cash') {
          const n1 = Math.sin(2 * Math.PI * 1567.98 * t) * Math.exp(-8 * p);
          const n2 = t > 0.05 ? Math.sin(2 * Math.PI * 2093.0 * (t - 0.05)) * Math.exp(-7 * (p - 0.09)) : 0;
          const n3 = t > 0.1 ? Math.sin(2 * Math.PI * 2637.02 * (t - 0.1)) * Math.exp(-6 * (p - 0.18)) : 0;
          v = (n1 + n2 + n3) * 0.26;
        } else if (kind === 'heartbeat') {
          const b1 = p < 0.4 ? Math.sin(2 * Math.PI * 72 * t) * Math.exp(-14 * p) : 0;
          const b2 = p >= 0.42 ? Math.sin(2 * Math.PI * 62 * (t - 0.19)) * Math.exp(-16 * (p - 0.42)) * 0.78 : 0;
          v = (b1 + b2) * 0.65;
        } else if (kind === 'glitch') {
          const f = p < 0.25 ? 520 : p < 0.5 ? 140 : p < 0.75 ? 940 : 220;
          v = Math.sign(Math.sin(2 * Math.PI * f * t)) * Math.exp(-5 * p) * 0.28;
        } else {
          // riser
          const freq = 180 * Math.pow(4.6, p);
          v = Math.sin(2 * Math.PI * freq * t) * Math.pow(p, 1.5) * 0.45;
        }
        pcm.writeInt16LE(Math.round(Math.max(-0.92, Math.min(0.92, v)) * 32767), i * 2);
      }
      writeWavMonoPcm(filePath, sampleRate, pcm);
    }
    return { filePath, filename, contentType: 'audio/wav', mediaType: 'sfx' };
  }

  if (presetId.startsWith('studio-vid-')) {
    const slug = presetId.replace('studio-vid-', '').replace(/[^a-z0-9_-]/gi, '') || 'finance';
    const filename = `lib_vid_studio_${slug}.mp4`;
    const filePath = resolveSafePath(LIBRARY_CACHE_DIR, filename);
    if (!fs.existsSync(filePath)) {
      const paletteExpr =
        slug === 'clock'
          ? 'r=28+20*sin(2*PI*T+X/45):g=38+24*cos(2*PI*T+Y/45):b=65+45*sin(T+X/60)'
          : slug === 'brain'
            ? 'r=22+30*sin(X/35+T*3):g=52+35*cos(Y/35+T*2):b=78+45*sin((X+Y)/60-T*2)'
            : 'r=35+35*sin(X/50+T*2):g=28+28*cos(Y/50+T*2):b=18+12*sin(T*3)';
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-f',
          'lavfi',
          '-i',
          `color=c=#0A0E17:s=360x360:d=5:r=24`,
          '-vf',
          `geq=${paletteExpr}`,
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          '24',
          '-pix_fmt',
          'yuv420p',
          '-an',
          filePath,
        ],
        { timeout: 20000 }
      );
    }
    return { filePath, filename, contentType: 'video/mp4', mediaType: 'video' };
  }

  // Default studio image preset
  const slug = presetId.replace('studio-img-', '').replace(/[^a-z0-9_-]/gi, '') || 'finance';
  const filename = `lib_img_studio_${slug}.jpg`;
  const filePath = resolveSafePath(LIBRARY_CACHE_DIR, filename);
  if (!fs.existsSync(filePath)) {
    const heroBrollPath = path.resolve(
      process.cwd(),
      'src/assets/images/studio_broll_finance_1797389139476.jpg'
    );
    if (slug === 'finance' && fs.existsSync(heroBrollPath)) {
      await sharp(heroBrollPath)
        .resize(480, 480, { fit: 'cover', position: 'centre' })
        .jpeg({ quality: 88 })
        .toFile(filePath);
    } else {
      const accents: Record<string, { bg: string; fg: string; title: string; sub: string }> = {
        chart: { bg: '#0A1320', fg: '#10B981', title: 'GROWTH +38%', sub: 'WEALTH METRICS' },
        clock: { bg: '#160D12', fg: '#F5A623', title: '90 SECONDS', sub: 'TIME LEVERAGE' },
        brain: { bg: '#0D1422', fg: '#38BDF8', title: 'FOCUS MODE', sub: 'DEEP STRATEGY' },
        finance: { bg: '#12100A', fg: '#F5A623', title: 'SMART MONEY', sub: 'CAPITAL FLOW' },
        focus: { bg: '#1A0F14', fg: '#F43F5E', title: 'ALERT TRAP', sub: 'AVOID MISTAKE' },
        growth: { bg: '#0A1614', fg: '#10B981', title: 'SKILL UP', sub: 'COMPOUND GROWTH' },
        wealth: { bg: '#161209', fg: '#F5A623', title: 'PEAK WIN', sub: 'WEALTH RESULT' },
      };
      const cfg = accents[slug] || accents.finance;
      const svg = `<svg width="480" height="480" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id="g" cx="50%" cy="45%" r="60%">
            <stop offset="0%" stop-color="${cfg.fg}" stop-opacity="0.28"/>
            <stop offset="100%" stop-color="${cfg.bg}" stop-opacity="1"/>
          </radialGradient>
        </defs>
        <rect width="480" height="480" fill="${cfg.bg}"/>
        <rect width="480" height="480" fill="url(#g)"/>
        <path d="M40 360 L140 280 L230 310 L330 180 L440 120" stroke="${cfg.fg}" stroke-width="8" fill="none" stroke-linecap="round"/>
        <circle cx="330" cy="180" r="10" fill="${cfg.fg}"/>
        <circle cx="440" cy="120" r="12" fill="#FFFFFF"/>
        <text x="240" y="92" font-family="sans-serif" font-size="34" font-weight="800" fill="#F8FAFC" text-anchor="middle">${cfg.title}</text>
        <text x="240" y="425" font-family="sans-serif" font-size="20" font-weight="700" fill="${cfg.fg}" text-anchor="middle" letter-spacing="4">${cfg.sub}</text>
      </svg>`;
      await sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toFile(filePath);
    }
  }
  return { filePath, filename, contentType: 'image/jpeg', mediaType: 'image' };
}

function normalizeQueryForEnglishMedia(rawQuery: string): string {
  const q = rawQuery.trim();
  if (!q) return 'business economy finance';
  const faMap: Array<[RegExp, string]> = [
    [/پول|دلار|درآمد|ثروت|مالی|سرمایه|اقتصاد/g, 'money finance economy'],
    [/موفقیت|برنده|جام|هدف/g, 'success trophy growth'],
    [/زمان|ساعت|فشار|عجله|تایمر|تنش/g, 'clock time pressure'],
    [/مغز|ذهن|فکر|تمرکز|تست/g, 'brain mindset focus'],
    [/کار|بیزینس|شرکت|استارتاپ/g, 'business office entrepreneurship'],
    [/هشدار|خطر|تله|اشتباه/g, 'warning alert risk'],
    [/مستند|هیجان|درام|پادکست/g, 'cinematic documentary podcast'],
  ];
  for (const [re, en] of faMap) {
    if (re.test(q)) return en;
  }
  if (/[^\x00-\x7F]/.test(q)) {
    return 'business strategy minimal dark';
  }
  return q;
}

async function searchOpenverseImages(query: string): Promise<StockLibraryItem[]> {
  try {
    const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&license=cc0,pdm&page_size=8`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'SoheilClipperStudio/1.0' },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      results?: Array<{
        id: string;
        title?: string;
        url?: string;
        thumbnail?: string;
        license?: string;
        creator?: string;
      }>;
    };
    return (json.results || [])
      .filter((r) => r.url && /^https?:\/\//i.test(r.url))
      .slice(0, 6)
      .map((r) => ({
        id: `ov-img-${r.id}`,
        title: (r.title || 'تصویر آزاد CC0').slice(0, 65),
        category: 'image' as const,
        provider: 'openverse' as const,
        license: r.license ? `Openverse ${r.license.toUpperCase()}` : 'CC0 Public Domain',
        previewUrl: r.thumbnail || r.url!,
        downloadUrl: r.url!,
        thumbUrl: r.thumbnail || r.url!,
        attribution: r.creator || 'Openverse CC0',
      }));
  } catch {
    return [];
  }
}

async function searchOpenverseAudio(query: string, category: 'sfx' | 'bgm'): Promise<StockLibraryItem[]> {
  try {
    const q = category === 'sfx' ? `${query} sound effect` : `${query} ambient instrumental`;
    const url = `https://api.openverse.org/v1/audio/?q=${encodeURIComponent(q)}&license=cc0,pdm&page_size=8`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'SoheilClipperStudio/1.0' },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      results?: Array<{
        id: string;
        title?: string;
        url?: string;
        duration?: number;
        license?: string;
        creator?: string;
      }>;
    };
    return (json.results || [])
      .filter((r) => r.url && /^https?:\/\//i.test(r.url))
      .slice(0, 6)
      .map((r) => ({
        id: `ov-aud-${r.id}`,
        title: (r.title || (category === 'sfx' ? 'افکت صوتی CC0' : 'موزیک زمینه CC0')).slice(0, 65),
        category,
        provider: 'openverse' as const,
        license: r.license ? `Openverse ${r.license.toUpperCase()}` : 'CC0 Public Domain',
        previewUrl: r.url!,
        downloadUrl: r.url!,
        durationSec: typeof r.duration === 'number' ? Math.round(r.duration / 1000) : undefined,
        attribution: r.creator || 'Openverse CC0',
      }));
  } catch {
    return [];
  }
}

async function searchWikimediaCommons(query: string, category: 'image' | 'video'): Promise<StockLibraryItem[]> {
  try {
    const searchTerm = category === 'video' ? `${query} filetype:video` : `${query} filetype:bitmap`;
    const url =
      `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*` +
      `&generator=search&gsrnamespace=6&gsrlimit=8&gsrsearch=${encodeURIComponent(searchTerm)}` +
      `&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=480`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'SoheilClipperStudio/1.0 (https://soheil-clipper.local)' },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            pageid: number;
            title?: string;
            imageinfo?: Array<{
              url?: string;
              thumburl?: string;
              mime?: string;
            }>;
          }
        >;
      };
    };
    const pages = Object.values(json.query?.pages || {});
    const out: StockLibraryItem[] = [];
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      if (!info?.url) continue;
      const mime = (info.mime || '').toLowerCase();
      if (category === 'image' && !mime.startsWith('image/')) continue;
      if (category === 'video' && !mime.startsWith('video/')) continue;
      out.push({
        id: `wm-${p.pageid}`,
        title: (p.title || 'Wikimedia Media').replace(/^File:/, '').slice(0, 60),
        category,
        provider: 'wikimedia',
        license: 'Wikimedia Commons Free License',
        previewUrl: info.thumburl || info.url,
        downloadUrl: info.url,
        thumbUrl: info.thumburl || info.url,
        attribution: 'Wikimedia Commons',
      });
    }
    return out.slice(0, 5);
  } catch {
    return [];
  }
}

async function searchPexelsIfConfigured(query: string, category: 'image' | 'video'): Promise<StockLibraryItem[]> {
  const apiKey = process.env.PEXELS_API_KEY?.trim();
  if (!apiKey) return [];
  try {
    if (category === 'video') {
      const url = `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&per_page=6&orientation=portrait`;
      const res = await fetch(url, {
        headers: { Authorization: apiKey },
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) return [];
      const json = (await res.json()) as {
        videos?: Array<{
          id: number;
          url?: string;
          image?: string;
          duration?: number;
          user?: { name?: string };
          video_files?: Array<{ link?: string; width?: number; height?: number; file_type?: string }>;
        }>;
      };
      return (json.videos || [])
        .map((v): StockLibraryItem | null => {
          const bestFile =
            v.video_files?.find((f) => f.file_type === 'video/mp4' && (f.width || 0) <= 1080) ||
            v.video_files?.[0];
          if (!bestFile?.link) return null;
          return {
            id: `px-vid-${v.id}`,
            title: `Pexels B-Roll #${v.id}`,
            category: 'video',
            provider: 'pexels',
            license: 'Pexels Free License (No Attribution Required)',
            previewUrl: bestFile.link,
            downloadUrl: bestFile.link,
            thumbUrl: v.image,
            durationSec: v.duration,
            attribution: v.user?.name || 'Pexels',
          };
        })
        .filter((x): x is StockLibraryItem => x !== null);
    }
    const url = `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=6`;
    const res = await fetch(url, {
      headers: { Authorization: apiKey },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      photos?: Array<{
        id: number;
        alt?: string;
        photographer?: string;
        src?: { medium?: string; large?: string };
      }>;
    };
    return (json.photos || [])
      .filter((p) => p.src?.large || p.src?.medium)
      .map((p) => ({
        id: `px-img-${p.id}`,
        title: (p.alt || `Pexels Photo #${p.id}`).slice(0, 60),
        category: 'image' as const,
        provider: 'pexels' as const,
        license: 'Pexels Free License',
        previewUrl: p.src!.medium || p.src!.large!,
        downloadUrl: p.src!.large || p.src!.medium!,
        thumbUrl: p.src!.medium || p.src!.large!,
        attribution: p.photographer || 'Pexels',
      }));
  } catch {
    return [];
  }
}

async function searchPixabayIfConfigured(query: string, category: 'image' | 'video'): Promise<StockLibraryItem[]> {
  const apiKey = process.env.PIXABAY_API_KEY?.trim();
  if (!apiKey) return [];
  try {
    const endpoint =
      category === 'video'
        ? `https://pixabay.com/api/videos/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(query)}&per_page=6`
        : `https://pixabay.com/api/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(query)}&image_type=photo&per_page=6`;
    const res = await fetch(endpoint, { signal: AbortSignal.timeout(7000) });
    if (!res.ok) return [];
    if (category === 'video') {
      const json = (await res.json()) as {
        hits?: Array<{
          id: number;
          tags?: string;
          duration?: number;
          videos?: { small?: { url?: string; thumbnail?: string }; medium?: { url?: string; thumbnail?: string } };
        }>;
      };
      return (json.hits || [])
        .map((h): StockLibraryItem | null => {
          const media = h.videos?.small?.url ? h.videos.small : h.videos?.medium;
          if (!media?.url) return null;
          return {
            id: `pb-vid-${h.id}`,
            title: (h.tags || `Pixabay Video #${h.id}`).slice(0, 60),
            category: 'video',
            provider: 'pixabay',
            license: 'Pixabay Content License (Royalty-Free)',
            previewUrl: media.url,
            downloadUrl: media.url,
            thumbUrl: media.thumbnail,
            durationSec: h.duration,
            attribution: 'Pixabay',
          };
        })
        .filter((x): x is StockLibraryItem => x !== null);
    }
    const json = (await res.json()) as {
      hits?: Array<{ id: number; tags?: string; previewURL?: string; webformatURL?: string }>;
    };
    return (json.hits || [])
      .filter((h) => h.webformatURL)
      .map((h) => ({
        id: `pb-img-${h.id}`,
        title: (h.tags || `Pixabay Photo #${h.id}`).slice(0, 60),
        category: 'image' as const,
        provider: 'pixabay' as const,
        license: 'Pixabay Content License',
        previewUrl: h.previewURL || h.webformatURL!,
        downloadUrl: h.webformatURL!,
        thumbUrl: h.previewURL || h.webformatURL!,
        attribution: 'Pixabay',
      }));
  } catch {
    return [];
  }
}

async function searchFreesoundIfConfigured(query: string, category: 'sfx' | 'bgm'): Promise<StockLibraryItem[]> {
  const apiKey = process.env.FREESOUND_API_KEY?.trim();
  if (!apiKey) return [];
  try {
    const filter = category === 'sfx' ? 'duration:[0.2 TO 4]' : 'duration:[15 TO 120]';
    const url =
      `https://freesound.org/apiv2/search/text/?query=${encodeURIComponent(query)}` +
      `&filter=${encodeURIComponent(`${filter} license:"Creative Commons 0"`)}` +
      `&fields=id,name,duration,previews,license,username&page_size=6&token=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      results?: Array<{
        id: number;
        name?: string;
        duration?: number;
        username?: string;
        previews?: { 'preview-hq-mp3'?: string; 'preview-lq-mp3'?: string };
      }>;
    };
    return (json.results || [])
      .filter((r) => r.previews?.['preview-hq-mp3'] || r.previews?.['preview-lq-mp3'])
      .map((r) => {
        const audioUrl = r.previews!['preview-hq-mp3'] || r.previews!['preview-lq-mp3']!;
        return {
          id: `fs-${r.id}`,
          title: (r.name || `Freesound #${r.id}`).slice(0, 60),
          category,
          provider: 'freesound' as const,
          license: 'CC0 Public Domain (Freesound)',
          previewUrl: audioUrl,
          downloadUrl: audioUrl,
          durationSec: typeof r.duration === 'number' ? Math.round(r.duration) : undefined,
          attribution: r.username || 'Freesound CC0',
        };
      });
  } catch {
    return [];
  }
}

function getBuiltInStudioLibraryItems(category: LibraryMediaCategory): StockLibraryItem[] {
  if (category === 'bgm') {
    return BGM_TRACK_CATALOG.map((track) => ({
      id: `studio-bgm-${track.id}`,
      title: `${track.title} · ${track.bpm} BPM`,
      category: 'bgm',
      provider: 'studio_dsp',
      license: '۱۰۰٪ سنتز استودیویی (بدون کپی‌رایت مانیتایز)',
      previewUrl: `/api/library/bgm-preview/${track.id}`,
      downloadUrl: `/api/library/bgm-preview/${track.id}`,
      durationSec: 12,
      attribution: track.mood,
    }));
  }
  if (category === 'sfx') {
    return [
      { id: 'studio-sfx-whoosh', title: 'Whoosh گذار هوایی (استودیو)', kind: 'whoosh' },
      { id: 'studio-sfx-pop', title: 'Pop تاکید کارت عددی (استودیو)', kind: 'pop' },
      { id: 'studio-sfx-boom', title: 'Sub Boom ضربه قلاب (استودیو)', kind: 'boom' },
      { id: 'studio-sfx-ding', title: 'Ding زنگ نکته کلیدی (استودیو)', kind: 'ding' },
      { id: 'studio-sfx-riser', title: 'Riser افزایش تنش (استودیو)', kind: 'riser' },
    ].map((s) => ({
      id: s.id,
      title: s.title,
      category: 'sfx' as const,
      provider: 'studio_dsp' as const,
      license: '۱۰۰٪ سنتز استودیویی (CC0)',
      previewUrl: `/api/library/studio-asset/${s.id}`,
      downloadUrl: `/api/library/studio-asset/${s.id}`,
      durationSec: 1,
      attribution: 'Soheil Studio DSP',
    }));
  }
  if (category === 'video') {
    return [
      { id: 'studio-vid-finance', title: 'B-Roll پس‌زمینه طلایی جریان سرمایه' },
      { id: 'studio-vid-clock', title: 'B-Roll اتمسفر تنش و زمان' },
      { id: 'studio-vid-brain', title: 'B-Roll پس‌زمینه ذهن و تمرکز عمیق' },
    ].map((v) => ({
      id: v.id,
      title: v.title,
      category: 'video' as const,
      provider: 'studio_dsp' as const,
      license: '۱۰۰٪ رندر اختصاصی استودیو (بدون کپی‌رایت)',
      previewUrl: `/api/library/studio-asset/${v.id}`,
      downloadUrl: `/api/library/studio-asset/${v.id}`,
      durationSec: 5,
      attribution: 'Soheil Studio Motion',
    }));
  }
  return [
    { id: 'studio-img-finance', title: 'استودیو مالی و جریان پول (B-Roll)' },
    { id: 'studio-img-chart', title: 'کارت رشد سرمایه +۳۸٪ (B-Roll)' },
    { id: 'studio-img-clock', title: 'فشار زمان ۹۰ ثانیه (B-Roll)' },
    { id: 'studio-img-brain', title: 'استراتژی تمرکز و ذهن (B-Roll)' },
  ].map((img) => ({
    id: img.id,
    title: img.title,
    category: 'image' as const,
    provider: 'studio_dsp' as const,
    license: '۱۰۰٪ تولید اختصاصی استودیو (بدون کپی‌رایت)',
    previewUrl: `/api/library/studio-asset/${img.id}`,
    downloadUrl: `/api/library/studio-asset/${img.id}`,
    thumbUrl: `/api/library/studio-asset/${img.id}`,
    attribution: 'Soheil Studio Visuals',
  }));
}

export async function searchStockLibrary(
  rawQuery: string,
  category: LibraryMediaCategory
): Promise<StockLibraryItem[]> {
  const enQuery = normalizeQueryForEnglishMedia(rawQuery);
  const cacheKey = `${category}:${enQuery.toLowerCase()}`;
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.items;
  }

  let items: StockLibraryItem[] = [];
  if (category === 'bgm') {
    const studioBgm = getBuiltInStudioLibraryItems('bgm');
    const [openverseAud, freesoundAud] = await Promise.all([
      searchOpenverseAudio(enQuery, 'bgm'),
      searchFreesoundIfConfigured(enQuery, 'bgm'),
    ]);
    items = [...studioBgm, ...freesoundAud, ...openverseAud];
  } else if (category === 'sfx') {
    const studioSfx = getBuiltInStudioLibraryItems('sfx');
    const [freesoundSfx, openverseSfx] = await Promise.all([
      searchFreesoundIfConfigured(enQuery, 'sfx'),
      searchOpenverseAudio(enQuery, 'sfx'),
    ]);
    items = [...freesoundSfx, ...openverseSfx, ...studioSfx];
  } else if (category === 'video') {
    const [pexelsVids, pixabayVids, wikiVids] = await Promise.all([
      searchPexelsIfConfigured(enQuery, 'video'),
      searchPixabayIfConfigured(enQuery, 'video'),
      searchWikimediaCommons(enQuery, 'video'),
    ]);
    const studioVids = getBuiltInStudioLibraryItems('video');
    items = [...pexelsVids, ...pixabayVids, ...wikiVids, ...studioVids];
  } else {
    const [pexelsImgs, pixabayImgs, openverseImgs, wikiImgs] = await Promise.all([
      searchPexelsIfConfigured(enQuery, 'image'),
      searchPixabayIfConfigured(enQuery, 'image'),
      searchOpenverseImages(enQuery),
      searchWikimediaCommons(enQuery, 'image'),
    ]);
    const studioImgs = getBuiltInStudioLibraryItems('image');
    items = [...pexelsImgs, ...pixabayImgs, ...openverseImgs, ...wikiImgs];
    if (items.length < 2) {
      items = [...items, ...studioImgs];
    }
  }

  searchCache.set(cacheKey, {
    expiresAt: Date.now() + SEARCH_TTL_MS,
    items,
  });
  return items;
}

export async function cacheLibraryAssetToServer(params: {
  item: StockLibraryItem;
  assertPublicHost: (url: URL) => Promise<void>;
}): Promise<{ assetId: string; filename: string; localUrl: string; mediaType: LibraryMediaCategory }> {
  ensureStudioDirs();
  const hash = crypto
    .createHash('sha1')
    .update(`${params.item.id}:${params.item.downloadUrl}`)
    .digest('hex')
    .slice(0, 12);

  if (params.item.provider === 'studio_dsp' || params.item.id.startsWith('studio-')) {
    const ensured = await ensureStudioLibraryAssetFile(params.item.id);
    return {
      assetId: ensured.filename,
      filename: ensured.filename,
      localUrl: `/api/library/asset/${ensured.filename}`,
      mediaType: ensured.mediaType,
    };
  }

  const parsed = parseSafeExternalVideoUrl(params.item.downloadUrl);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }

  let currentUrl = parsed.url;
  let extRes: globalThis.Response | null = null;
  for (let hop = 0; hop < 3; hop += 1) {
    await params.assertPublicHost(currentUrl);
    const res = await fetch(currentUrl.toString(), {
      redirect: 'manual',
      headers: { 'User-Agent': 'SoheilClipperStudio/1.0' },
      signal: AbortSignal.timeout(25000),
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error('ریدایرکت فایل کتابخانه معتبر نیست.');
      const nextParsed = parseSafeExternalVideoUrl(new URL(loc, currentUrl).toString());
      if (!nextParsed.ok) throw new Error(nextParsed.error);
      currentUrl = nextParsed.url;
      continue;
    }
    if (!res.ok) {
      throw new Error(`دریافت فایل کتابخانه ناموفق بود (HTTP ${res.status}).`);
    }
    extRes = res;
    break;
  }

  if (!extRes || !extRes.body) {
    throw new Error('پاسخی از سرویس کتابخانه دریافت نشد.');
  }

  const maxBytes = 45 * 1024 * 1024;
  const contentLen = Number(extRes.headers.get('content-length') || 0);
  if (contentLen > maxBytes) {
    throw new Error('حجم فایل کتابخانه بیش از سقف مجاز ۴۵ مگابایت است.');
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  const reader = extRes.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new Error('حجم فایل دانلودی از سقف مجاز عبور کرد.');
      }
      chunks.push(Buffer.from(value));
    }
  }
  const rawBuffer = Buffer.concat(chunks);

  if (params.item.category === 'image') {
    const filename = `lib_img_${hash}.jpg`;
    const targetPath = resolveSafePath(LIBRARY_CACHE_DIR, filename);
    await sharp(rawBuffer)
      .resize(480, 480, { fit: 'cover', position: 'centre' })
      .jpeg({ quality: 88 })
      .toFile(targetPath);
    return {
      assetId: filename,
      filename,
      localUrl: `/api/library/asset/${filename}`,
      mediaType: 'image',
    };
  }

  if (params.item.category === 'sfx' || params.item.category === 'bgm') {
    const rawTmp = resolveSafePath(LIBRARY_CACHE_DIR, `raw_${hash}.bin`);
    const filename = `lib_${params.item.category}_${hash}.wav`;
    const targetPath = resolveSafePath(LIBRARY_CACHE_DIR, filename);
    fs.writeFileSync(rawTmp, rawBuffer);
    try {
      await execFileAsync(
        'ffmpeg',
        ['-y', '-i', rawTmp, '-ac', '1', '-ar', '44100', '-t', '90', targetPath],
        { timeout: 30000 }
      );
    } finally {
      fs.rmSync(rawTmp, { force: true });
    }
    return {
      assetId: filename,
      filename,
      localUrl: `/api/library/asset/${filename}`,
      mediaType: params.item.category,
    };
  }

  // Video B-Roll normalized to lightweight 480x480 MP4
  const rawTmp = resolveSafePath(LIBRARY_CACHE_DIR, `raw_${hash}.mp4`);
  const filename = `lib_vid_${hash}.mp4`;
  const targetPath = resolveSafePath(LIBRARY_CACHE_DIR, filename);
  fs.writeFileSync(rawTmp, rawBuffer);
  try {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        rawTmp,
        '-t',
        '8',
        '-an',
        '-vf',
        'scale=360:360:force_original_aspect_ratio=increase,crop=360:360',
        '-c:v',
        'libx264',
        '-preset',
        'superfast',
        '-crf',
        '24',
        '-pix_fmt',
        'yuv420p',
        targetPath,
      ],
      { timeout: 45000 }
    );
  } finally {
    fs.rmSync(rawTmp, { force: true });
  }
  return {
    assetId: filename,
    filename,
    localUrl: `/api/library/asset/${filename}`,
    mediaType: 'video',
  };
}
