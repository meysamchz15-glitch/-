import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import type {
  BannerStyle,
  BgmTrackId,
  CaptionMotionStyle,
  CaptionPalette,
  CoverStyleTemplate,
  CtaOverlayCue,
  EditorSettings,
  GraphicCallout,
  SfxCue,
  SfxKind,
  SilenceInterval,
  SubtitleSegment,
  TimelineSegment,
  VisualCue,
  VisualMotif,
} from '../src/shared/types';
import { synthesizeBgmTrackWav } from './mediaLibrary';
import { LIBRARY_CACHE_DIR, resolveSafePath } from './storage';
import {
  buildTimelineSegments,
  computeCentered16by9Crop,
  computeCalloutSafeBox,
  computeCalloutSfxSchedule,
  computeCtaOverlayBox,
  computeVisualCueBox,
  detectEmeraldSlateTransitionFromLogs,
  parseCropDetectBox,
  type CropBox,
} from '../src/utils/clipMath';
import { buildThumbnailWordLines } from '../src/utils/thumbnailTuning';

const execFileAsync = promisify(execFile);

export interface ProbeResult {
  durationSec: number;
  width: number;
  height: number;
  hasAudio: boolean;
  fps: number;
}

function escapeXml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapPersianLines(text: string, maxCharsPerLine: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (current && candidate.length > maxCharsPerLine) {
      lines.push(current);
      current = w;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines.slice(0, 3) : [''];
}

export async function probeMedia(filePath: string): Promise<ProbeResult> {
  const { stdout } = await execFileAsync(
    'ffprobe',
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { timeout: 15000 }
  );

  const info = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      width?: number;
      height?: number;
      r_frame_rate?: string;
    }>;
  };

  const videoStream = info.streams?.find((s) => s.codec_type === 'video');
  const audioStream = info.streams?.find((s) => s.codec_type === 'audio');

  if (!videoStream) {
    throw new Error('فایل انتخاب‌شده فاقد ترک ویدیویی معتبر است.');
  }
  if (!audioStream) {
    throw new Error(
      'این ویدیو فاقد صدای گوینده است (Dead/Mute Video). طبق قوانین استودیو، کلیپ بدون صدای سهیل قابل پردازش نیست.'
    );
  }

  let fps = 30;
  if (videoStream.r_frame_rate && videoStream.r_frame_rate.includes('/')) {
    const [num, den] = videoStream.r_frame_rate.split('/').map(Number);
    if (num > 0 && den > 0) fps = Math.round((num / den) * 100) / 100;
  }

  const durationSec = Math.max(1, Number(info.format?.duration || 0));
  return {
    durationSec,
    width: Number(videoStream.width || 1280),
    height: Number(videoStream.height || 720),
    hasAudio: Boolean(audioStream),
    fps,
  };
}

export async function probeAudioOnly(filePath: string): Promise<ProbeResult> {
  const { stdout } = await execFileAsync(
    'ffprobe',
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { timeout: 15000 }
  );

  const info = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      width?: number;
      height?: number;
      r_frame_rate?: string;
    }>;
  };

  const videoStream = info.streams?.find((s) => s.codec_type === 'video');
  const audioStream = info.streams?.find((s) => s.codec_type === 'audio');

  if (!audioStream) {
    throw new Error('فایل صوتی ارسالی فاقد ترک صوتی معتبر است.');
  }

  let fps = 30;
  if (videoStream?.r_frame_rate && videoStream.r_frame_rate.includes('/')) {
    const [num, den] = videoStream.r_frame_rate.split('/').map(Number);
    if (num > 0 && den > 0) fps = Math.round((num / den) * 100) / 100;
  }

  const durationSec = Math.max(1, Number(info.format?.duration || 0));
  return {
    durationSec,
    width: Number(videoStream?.width || 1280),
    height: Number(videoStream?.height || 720),
    hasAudio: true,
    fps,
  };
}

export async function buildCompactAnalysisVideo(
  inputPath: string,
  outputMp4Path: string
): Promise<ProbeResult> {
  await probeMedia(inputPath);
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-i',
      inputPath,
      '-vf',
      "fps=0.5,scale='trunc(min(480,iw)/2)*2':-2",
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '30',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-b:a',
      '32k',
      '-movflags',
      '+faststart',
      outputMp4Path,
    ],
    { timeout: 180000, maxBuffer: 10 * 1024 * 1024 }
  );
  return probeMedia(outputMp4Path);
}

export async function normalizeUploadedMediaToMp4(
  inputPath: string,
  outputMp4Path: string
): Promise<ProbeResult> {
  await probeMedia(inputPath);
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-fflags',
      '+genpts',
      '-i',
      inputPath,
      '-c:v',
      'libx264',
      '-preset',
      'superfast',
      '-crf',
      '21',
      '-pix_fmt',
      'yuv420p',
      '-vf',
      'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-r',
      '30',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-ar',
      '48000',
      '-movflags',
      '+faststart',
      outputMp4Path,
    ],
    { timeout: 120000, maxBuffer: 10 * 1024 * 1024 }
  );
  return probeMedia(outputMp4Path);
}

export async function detectSilences(
  filePath: string,
  maxScanSeconds = 3600
): Promise<SilenceInterval[]> {
  try {
    const { stderr } = await execFileAsync(
      'ffmpeg',
      [
        '-t',
        String(Math.min(maxScanSeconds, 3600)),
        '-i',
        filePath,
        '-vn',
        '-af',
        'silencedetect=noise=-32dB:d=0.55',
        '-f',
        'null',
        '-',
      ],
      { timeout: 45000, maxBuffer: 10 * 1024 * 1024 }
    );

    const intervals: SilenceInterval[] = [];
    let currentStart: number | null = null;
    for (const line of stderr.split('\n')) {
      const startMatch = line.match(/silence_start:\s*([\d.]+)/);
      if (startMatch) {
        currentStart = Number(startMatch[1]);
        continue;
      }
      const endMatch = line.match(/silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/);
      if (endMatch && currentStart !== null) {
        const endSec = Number(endMatch[1]);
        const durationSec = Number(endMatch[2]);
        if (durationSec >= 0.55) {
          intervals.push({
            startSec: Math.round(currentStart * 100) / 100,
            endSec: Math.round(endSec * 100) / 100,
            durationSec: Math.round(durationSec * 100) / 100,
          });
        }
        currentStart = null;
      }
    }
    return intervals;
  } catch {
    return [];
  }
}

export async function extractCompressedAudio(
  sourcePath: string,
  outMp3Path: string
): Promise<void> {
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-i',
      sourcePath,
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-b:a',
      '48k',
      outMp3Path,
    ],
    { timeout: 60000 }
  );
}

export async function extractTimelineAudio(
  sourcePath: string,
  segments: TimelineSegment[],
  outMp3Path: string
): Promise<void> {
  const filterParts: string[] = [];
  const concatLabels: string[] = [];
  segments.forEach((seg, idx) => {
    filterParts.push(
      `[0:a]atrim=start=${seg.sourceStartSec.toFixed(3)}:end=${seg.sourceEndSec.toFixed(
        3
      )},asetpts=PTS-STARTPTS[a${idx}]`
    );
    concatLabels.push(`[a${idx}]`);
  });
  filterParts.push(`${concatLabels.join('')}concat=n=${segments.length}:v=0:a=1[aout]`);

  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-i',
      sourcePath,
      '-filter_complex',
      filterParts.join(';'),
      '-map',
      '[aout]',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-b:a',
      '64k',
      outMp3Path,
    ],
    { timeout: 45000 }
  );
}

export async function generateSamplePodcastVideo(outputPath: string): Promise<void> {
  const tempDir = path.dirname(outputPath);
  const bgSvgPath = path.join(tempDir, 'sample_studio_bg.png');

  const studioSvg = `
  <svg width="1280" height="720" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <radialGradient id="glow" cx="50%" cy="45%" r="60%">
        <stop offset="0%" stop-color="#272018"/>
        <stop offset="55%" stop-color="#141824"/>
        <stop offset="100%" stop-color="#090B10"/>
      </radialGradient>
      <linearGradient id="desk" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#1E2430"/>
        <stop offset="100%" stop-color="#0F131A"/>
      </linearGradient>
    </defs>
    <rect width="1280" height="720" fill="url(#glow)"/>
    <!-- Acoustic wall slats -->
    <g opacity="0.22" fill="#F59E0B">
      <rect x="110" y="90" width="12" height="440" rx="6"/>
      <rect x="145" y="90" width="12" height="440" rx="6"/>
      <rect x="180" y="90" width="12" height="440" rx="6"/>
      <rect x="1088" y="90" width="12" height="440" rx="6"/>
      <rect x="1123" y="90" width="12" height="440" rx="6"/>
      <rect x="1158" y="90" width="12" height="440" rx="6"/>
    </g>
    <!-- Studio badge -->
    <rect x="440" y="54" width="400" height="48" rx="12" fill="#0F131A" stroke="#F59E0B" stroke-opacity="0.45"/>
    <text x="640" y="86" text-anchor="middle" fill="#FDE68A" font-family="Vazirmatn, Noto Sans Arabic, sans-serif" font-size="22" font-weight="700">
      اپیزود نمونه استودیو سهیل اقتصادی
    </text>
    <!-- Host silhouette & podcast mic -->
    <circle cx="640" cy="275" r="88" fill="#1F2937" stroke="#374151" stroke-width="3"/>
    <circle cx="640" cy="255" r="38" fill="#D97706" fill-opacity="0.25" stroke="#F59E0B" stroke-width="2"/>
    <path d="M510 520 C510 410, 770 410, 770 520 Z" fill="#1E293B" stroke="#334155" stroke-width="2"/>
    <!-- Studio Mic -->
    <rect x="626" y="375" width="28" height="58" rx="14" fill="#111827" stroke="#9CA3AF" stroke-width="2"/>
    <rect x="637" y="433" width="6" height="87" fill="#6B7280"/>
    <!-- Desk -->
    <rect x="120" y="520" width="1040" height="200" rx="16" fill="url(#desk)" stroke="#283142"/>
    <text x="640" y="610" text-anchor="middle" fill="#94A3B8" font-family="Vazirmatn, Noto Sans Arabic, sans-serif" font-size="24" font-weight="600">
      صدای واقعی پادکست · فرمت ۱۶:۹ آماده برش خودکار به ۹:۱۶
    </text>
  </svg>`;

  await sharp(Buffer.from(studioSvg)).png().toFile(bgSvgPath);

  // Build 48-second synthetic spoken-cadence audio with two real 1.4s silent gaps at t=14s and t=31s
  const sampleRate = 44100;
  const totalSec = 48;
  const totalSamples = sampleRate * totalSec;
  const pcm = Buffer.alloc(totalSamples * 2);

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    // Intentional silent pauses to demonstrate silencedetect + jump-cutter
    const inSilence1 = t >= 14.0 && t <= 15.45;
    const inSilence2 = t >= 30.5 && t <= 31.9;
    const inOutroSilence = t >= 45.8;

    let sample = 0;
    if (!inSilence1 && !inSilence2 && !inOutroSilence) {
      // Speech-like cadence envelope (~3.5 syllables/sec)
      const syllableEnv = Math.max(0.12, Math.sin(2 * Math.PI * 3.4 * t) * 0.5 + 0.5);
      const phraseEnv = Math.max(0.25, Math.sin(2 * Math.PI * 0.45 * t) * 0.4 + 0.6);
      const f0 = 132 + 18 * Math.sin(2 * Math.PI * 0.8 * t);
      const tone =
        0.55 * Math.sin(2 * Math.PI * f0 * t) +
        0.28 * Math.sin(2 * Math.PI * f0 * 2 * t) +
        0.15 * Math.sin(2 * Math.PI * f0 * 3 * t);
      sample = tone * syllableEnv * phraseEnv * 0.36;
    }
    const clamped = Math.max(-0.98, Math.min(0.98, sample));
    pcm.writeInt16LE(Math.round(clamped * 32767), i * 2);
  }

  const wavPath = path.join(tempDir, 'sample_audio.wav');
  writeWavMono(wavPath, sampleRate, pcm);

  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-loop',
      '1',
      '-framerate',
      '30',
      '-i',
      bgSvgPath,
      '-i',
      wavPath,
      '-vf',
      "drawbox=x=240:y=650:w='800*(0.2+0.7*abs(sin(t*3)))':h=8:color=#F59E0B@0.85:t=fill",
      '-t',
      String(totalSec),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      outputPath,
    ],
    { timeout: 45000 }
  );

  fs.rmSync(bgSvgPath, { force: true });
  fs.rmSync(wavPath, { force: true });
}

function writeWavMono(filePath: string, sampleRate: number, pcmData: Buffer): void {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // Mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmData.length, 40);
  fs.writeFileSync(filePath, Buffer.concat([header, pcmData]));
}

function mixCustomWavIntoFloatBuffer(
  targetBuffer: Float32Array,
  wavPath: string,
  startSample: number,
  sampleRate = 44100,
  gain = 0.52
): boolean {
  try {
    if (!fs.existsSync(wavPath)) return false;
    const raw = fs.readFileSync(wavPath);
    if (raw.length <= 44 || raw.toString('ascii', 0, 4) !== 'RIFF') return false;
    const maxLen = Math.min(targetBuffer.length - startSample, Math.floor(3.5 * sampleRate));
    let offset = 44;
    for (let i = 0; i < maxLen && offset + 1 < raw.length; i += 1, offset += 2) {
      const sampleVal = raw.readInt16LE(offset) / 32768;
      targetBuffer[startSample + i] += sampleVal * gain;
    }
    return true;
  } catch {
    return false;
  }
}

function synthesizeSfxAndBgmWav(params: {
  workDir: string;
  durationSec: number;
  audioMode: EditorSettings['audioMode'];
  bgmTrackId?: BgmTrackId;
  customBgmAssetId?: string;
  sfxEvents: Array<{ timeSec: number; kind: SfxKind }>;
  customSfxCues?: SfxCue[];
}): { sfxWavPath: string; bgmWavPath: string | null } {
  const sampleRate = 44100;
  const totalSamples = Math.max(sampleRate, Math.ceil(params.durationSec * sampleRate));
  const sfxBuffer = new Float32Array(totalSamples);

  const addWhoosh = (startSample: number) => {
    const len = Math.floor(0.32 * sampleRate);
    for (let i = 0; i < len && startSample + i < totalSamples; i++) {
      const p = i / len;
      const env = Math.sin(Math.PI * p);
      const sweep = Math.sin(2 * Math.PI * (240 + 900 * p) * (i / sampleRate));
      const air = (Math.random() * 2 - 1) * 0.25;
      sfxBuffer[startSample + i] += (sweep * 0.35 + air) * env * 0.45;
    }
  };

  const addPop = (startSample: number) => {
    const len = Math.floor(0.14 * sampleRate);
    for (let i = 0; i < len && startSample + i < totalSamples; i++) {
      const p = i / len;
      const freq = 720 * Math.exp(-8 * p) + 180;
      const env = Math.exp(-16 * p);
      sfxBuffer[startSample + i] += Math.sin(2 * Math.PI * freq * (i / sampleRate)) * env * 0.42;
    }
  };

  const addBoom = (startSample: number) => {
    const len = Math.floor(0.45 * sampleRate);
    for (let i = 0; i < len && startSample + i < totalSamples; i++) {
      const p = i / len;
      const freq = 115 * Math.exp(-4.5 * p) + 42;
      const env = Math.exp(-6.5 * p);
      sfxBuffer[startSample + i] += Math.sin(2 * Math.PI * freq * (i / sampleRate)) * env * 0.55;
    }
  };

  const addDing = (startSample: number) => {
    const len = Math.floor(0.55 * sampleRate);
    for (let i = 0; i < len && startSample + i < totalSamples; i++) {
      const t = i / sampleRate;
      const p = i / len;
      const env = Math.exp(-6.2 * p);
      const chime =
        Math.sin(2 * Math.PI * 1046.5 * t) * 0.52 +
        Math.sin(2 * Math.PI * 1567.98 * t) * 0.3 +
        Math.sin(2 * Math.PI * 2093.0 * t) * 0.18;
      sfxBuffer[startSample + i] += chime * env * 0.4;
    }
  };

  const addRiser = (startSample: number) => {
    const len = Math.floor(0.68 * sampleRate);
    for (let i = 0; i < len && startSample + i < totalSamples; i++) {
      const t = i / sampleRate;
      const p = i / len;
      const env = Math.pow(p, 1.8) * (1 - Math.pow(Math.max(0, p - 0.9) * 10, 2));
      const freq = 180 * Math.pow(4.8, p);
      const tone = Math.sin(2 * Math.PI * freq * t);
      const shimmer = (Math.random() * 2 - 1) * 0.18;
      sfxBuffer[startSample + i] += (tone * 0.65 + shimmer) * Math.max(0, env) * 0.38;
    }
  };

  const addBoing = (startSample: number) => {
    const len = Math.floor(0.36 * sampleRate);
    for (let i = 0; i < len && startSample + i < totalSamples; i++) {
      const t = i / sampleRate;
      const p = i / len;
      const env = Math.exp(-5.5 * p);
      const freq = 260 + 170 * Math.sin(2 * Math.PI * 14 * t) * (1 - p * 0.5);
      sfxBuffer[startSample + i] += Math.sin(2 * Math.PI * freq * t) * env * 0.42;
    }
  };

  const addShutter = (startSample: number) => {
    const len = Math.floor(0.16 * sampleRate);
    for (let i = 0; i < len && startSample + i < totalSamples; i++) {
      const p = i / len;
      const c1 = Math.exp(-36 * p);
      const c2 = p > 0.42 ? Math.exp(-40 * (p - 0.42)) * 0.85 : 0;
      sfxBuffer[startSample + i] += (Math.random() * 2 - 1) * (c1 + c2) * 0.44;
    }
  };

  const addCash = (startSample: number) => {
    const len = Math.floor(0.55 * sampleRate);
    for (let i = 0; i < len && startSample + i < totalSamples; i++) {
      const t = i / sampleRate;
      const n1 = Math.sin(2 * Math.PI * 1567.98 * t) * Math.exp(-10 * t);
      const n2 = t > 0.045 ? Math.sin(2 * Math.PI * 2093.0 * (t - 0.045)) * Math.exp(-9 * (t - 0.045)) : 0;
      const n3 = t > 0.09 ? Math.sin(2 * Math.PI * 2637.02 * (t - 0.09)) * Math.exp(-7 * (t - 0.09)) : 0;
      sfxBuffer[startSample + i] += (n1 + n2 + n3) * 0.24;
    }
  };

  const addHeartbeat = (startSample: number) => {
    const len = Math.floor(0.45 * sampleRate);
    for (let i = 0; i < len && startSample + i < totalSamples; i++) {
      const t = i / sampleRate;
      const b1 = t < 0.18 ? Math.sin(2 * Math.PI * 74 * t) * Math.exp(-18 * t) : 0;
      const b2 = t >= 0.2 ? Math.sin(2 * Math.PI * 62 * (t - 0.2)) * Math.exp(-20 * (t - 0.2)) * 0.78 : 0;
      sfxBuffer[startSample + i] += (b1 + b2) * 0.56;
    }
  };

  const addGlitch = (startSample: number) => {
    const len = Math.floor(0.18 * sampleRate);
    for (let i = 0; i < len && startSample + i < totalSamples; i++) {
      const t = i / sampleRate;
      const p = i / len;
      const f = p < 0.25 ? 520 : p < 0.5 ? 140 : p < 0.75 ? 940 : 220;
      sfxBuffer[startSample + i] += Math.sign(Math.sin(2 * Math.PI * f * t)) * Math.exp(-6 * p) * 0.22;
    }
  };

  for (const ev of params.sfxEvents) {
    const idx = Math.max(0, Math.floor(ev.timeSec * sampleRate));
    if (ev.kind === 'whoosh') addWhoosh(idx);
    else if (ev.kind === 'pop') addPop(idx);
    else if (ev.kind === 'ding') addDing(idx);
    else if (ev.kind === 'riser') addRiser(idx);
    else if (ev.kind === 'boing') addBoing(idx);
    else if (ev.kind === 'shutter') addShutter(idx);
    else if (ev.kind === 'cash') addCash(idx);
    else if (ev.kind === 'heartbeat') addHeartbeat(idx);
    else if (ev.kind === 'glitch') addGlitch(idx);
    else addBoom(idx);
  }

  for (const customSfx of params.customSfxCues || []) {
    if (!customSfx.customAssetId) continue;
    try {
      const wavPath = resolveSafePath(LIBRARY_CACHE_DIR, customSfx.customAssetId);
      const idx = Math.max(0, Math.floor(customSfx.timeSec * sampleRate));
      mixCustomWavIntoFloatBuffer(sfxBuffer, wavPath, idx, sampleRate, 0.48);
    } catch {
      // Ignore unsafe or missing custom sfx path
    }
  }

  const sfxPcm = Buffer.alloc(totalSamples * 2);
  for (let i = 0; i < totalSamples; i++) {
    const s = Math.max(-0.95, Math.min(0.95, sfxBuffer[i]));
    sfxPcm.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  const sfxWavPath = path.join(params.workDir, 'sfx.wav');
  writeWavMono(sfxWavPath, sampleRate, sfxPcm);

  let bgmWavPath: string | null = null;
  if (params.audioMode === 'voice_sfx_bgm') {
    if (params.customBgmAssetId) {
      try {
        const candidateCustomPath = resolveSafePath(LIBRARY_CACHE_DIR, params.customBgmAssetId);
        if (fs.existsSync(candidateCustomPath)) {
          bgmWavPath = candidateCustomPath;
        }
      } catch {
        bgmWavPath = null;
      }
    }
    if (!bgmWavPath) {
      bgmWavPath = path.join(params.workDir, 'bgm.wav');
      synthesizeBgmTrackWav({
        trackId: params.bgmTrackId || 'doc_pulse',
        durationSec: params.durationSec,
        outPath: bgmWavPath,
      });
    }
  }

  return { sfxWavPath, bgmWavPath };
}

function getBannerColors(style: BannerStyle) {
  if (style === 'viral_yellow') {
    return {
      bg: '#FACC15',
      border: '#0B0D12',
      text: '#09090B',
      badgeBg: '#09090B',
      badgeText: '#FACC15',
    };
  }
  if (style === 'modern_glass') {
    return {
      bg: 'rgba(15, 23, 42, 0.78)',
      border: 'rgba(255, 255, 255, 0.28)',
      text: '#F8FAFC',
      badgeBg: 'rgba(245, 158, 11, 0.92)',
      badgeText: '#09090B',
    };
  }
  return {
    bg: '#111622',
    border: '#F59E0B',
    text: '#F8FAFC',
    badgeBg: '#F59E0B',
    badgeText: '#0B0D12',
  };
}

function getCaptionAccentColor(palette: CaptionPalette): string {
  if (palette === 'cyan_punch') return '#38BDF8';
  if (palette === 'pure_contrast') return '#FFFFFF';
  return '#FBBF24';
}

async function renderBannerOverlayPng(params: {
  outPath: string;
  hookHeadline: string;
  bannerStyle: BannerStyle;
}): Promise<void> {
  const c = getBannerColors(params.bannerStyle);
  const lines = wrapPersianLines(params.hookHeadline, 25).slice(0, 2);
  const boxHeight = lines.length > 1 ? 196 : 142;
  const line1Y = lines.length > 1 ? 76 : 90;
  const line2Y = 138;

  const svg = `
  <svg width="924" height="220" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <filter id="banShadow" x="-10%" y="-10%" width="120%" height="120%">
        <feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000000" flood-opacity="0.55"/>
      </filter>
    </defs>
    <g filter="url(#banShadow)">
      <rect x="12" y="12" width="900" height="${boxHeight}" rx="28"
        fill="${c.bg}" stroke="${c.border}" stroke-width="4" />
      <text x="462" y="${line1Y}" text-anchor="middle" direction="rtl"
        fill="${c.text}" font-family="Vazirmatn, Noto Sans Arabic, sans-serif" font-size="44" font-weight="800">
        ${escapeXml(lines[0] || '')}
      </text>
      ${
        lines[1]
          ? `<text x="462" y="${line2Y}" text-anchor="middle" direction="rtl"
              fill="${c.text}" font-family="Vazirmatn, Noto Sans Arabic, sans-serif" font-size="42" font-weight="800">
              ${escapeXml(lines[1])}
            </text>`
          : ''
      }
    </g>
  </svg>`;

  await sharp(Buffer.from(svg)).png().toFile(params.outPath);
}

async function renderWatermarkPng(params: {
  outPath: string;
  watermarkHandle: string;
}): Promise<void> {
  const handle = escapeXml(params.watermarkHandle.trim() || '@soheil_eghtesadi');
  const svg = `
  <svg width="340" height="54" xmlns="http://www.w3.org/2000/svg">
    <rect x="2" y="2" width="336" height="50" rx="14" fill="rgba(11,13,18,0.74)" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/>
    <text x="170" y="34" text-anchor="middle" fill="#FDE68A" font-family="IBM Plex Mono, Vazirmatn, sans-serif" font-size="22" font-weight="700">
      ${handle}
    </text>
  </svg>`;
  await sharp(Buffer.from(svg)).png().toFile(params.outPath);
}

async function renderAttributionBadgePng(params: {
  outPath: string;
  label: string;
}): Promise<void> {
  const clean = escapeXml(`Source: ${params.label.trim().slice(0, 28) || 'Original Creator'}`);
  const svg = `
  <svg width="360" height="44" xmlns="http://www.w3.org/2000/svg">
    <rect x="2" y="2" width="356" height="40" rx="12" fill="rgba(7,9,14,0.72)" stroke="rgba(245,166,35,0.45)" stroke-width="1.2"/>
    <text x="180" y="28" text-anchor="middle" fill="#F1F5F9" font-family="IBM Plex Mono, Vazirmatn, sans-serif" font-size="18" font-weight="600">
      ${clean}
    </text>
  </svg>`;
  await sharp(Buffer.from(svg)).png().toFile(params.outPath);
}

async function renderSubtitlePng(params: {
  outPath: string;
  segment: SubtitleSegment;
  palette: CaptionPalette;
  motionStyle?: CaptionMotionStyle;
}): Promise<void> {
  const accent = getCaptionAccentColor(params.palette);
  const style = params.motionStyle || 'word_pop';
  const words = params.segment.text.trim().split(/\s+/).filter(Boolean);
  const lines = wrapPersianLines(params.segment.text, style === 'kinetic_bold' ? 18 : 20).slice(0, 2);

  // Highlight key emphasis word (middle or energetic final word)
  const highlightWord =
    words.length > 2 ? words[Math.floor(words.length / 2)] : words[words.length - 1] || '';

  const renderLineTspans = (line: string) => {
    const parts = line.split(/\s+/).filter(Boolean);
    return parts
      .map((w) => {
        const isHot =
          (params.segment.isEmphasis || style === 'word_pop' || style === 'kinetic_bold') &&
          w === highlightWord;
        const fill = isHot ? accent : '#FFFFFF';
        return `<tspan fill="${fill}">${escapeXml(w)}</tspan>`;
      })
      .join(' ');
  };

  const fontSize1 = style === 'kinetic_bold' ? 56 : 52;
  const fontSize2 = style === 'kinetic_bold' ? 52 : 50;
  const strokeWidth = style === 'kinetic_bold' ? 13 : 11;
  const boxPlate =
    style === 'gold_box'
      ? `<rect x="44" y="40" width="732" height="${lines[1] ? 188 : 112}" rx="28" fill="rgba(9,12,18,0.82)" stroke="${accent}" stroke-opacity="0.65" stroke-width="2.5"/>`
      : '';

  // Sized 820px wide (drawn at x=56 so x<=876, safely avoiding right-edge Shorts action rail)
  const svg = `
  <svg width="820" height="270" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000000" flood-opacity="0.92"/>
      </filter>
    </defs>
    ${boxPlate}
    <g filter="url(#shadow)">
      <text x="410" y="110" text-anchor="middle" direction="rtl" unicode-bidi="embed" xml:space="preserve"
        font-family="Vazirmatn, Noto Sans Arabic, sans-serif" font-size="${fontSize1}" font-weight="900"
        stroke="#000000" stroke-width="${strokeWidth}" paint-order="stroke">
        ${renderLineTspans(lines[0] || '')}
      </text>
      ${
        lines[1]
          ? `<text x="410" y="190" text-anchor="middle" direction="rtl" unicode-bidi="embed" xml:space="preserve"
              font-family="Vazirmatn, Noto Sans Arabic, sans-serif" font-size="${fontSize2}" font-weight="900"
              stroke="#000000" stroke-width="${strokeWidth}" paint-order="stroke">
              ${renderLineTspans(lines[1])}
            </text>`
          : ''
      }
    </g>
  </svg>`;

  await sharp(Buffer.from(svg)).png().toFile(params.outPath);
}

async function renderCalloutPng(params: {
  outPath: string;
  callout: GraphicCallout;
}): Promise<void> {
  const isAccent = params.callout.style === 'accent';
  const gradStart = isAccent ? '#F59E0B' : '#0F172A';
  const gradEnd = isAccent ? '#D97706' : '#1E293B';
  const fg = isAccent ? '#09090B' : '#F8FAFC';
  const subFg = isAccent ? '#1E293B' : '#CBD5E1';
  const accentStrip = isAccent ? '#09090B' : '#F59E0B';

  const svg = `
  <svg width="790" height="164" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="coGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${gradStart}" stop-opacity="0.96"/>
        <stop offset="100%" stop-color="${gradEnd}" stop-opacity="0.95"/>
      </linearGradient>
      <filter id="coDrop" x="-10%" y="-15%" width="120%" height="140%">
        <feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="#000000" flood-opacity="0.65"/>
      </filter>
    </defs>
    <g filter="url(#coDrop)">
      <rect x="12" y="12" width="766" height="140" rx="24" fill="url(#coGrad)" stroke="rgba(255,255,255,0.34)" stroke-width="2.5"/>
      <rect x="744" y="34" width="10" height="96" rx="5" fill="${accentStrip}"/>
      <text x="395" y="76" text-anchor="middle" direction="rtl"
        fill="${fg}" font-family="Vazirmatn, Noto Sans Arabic, sans-serif" font-size="38" font-weight="900">
        ${escapeXml(params.callout.text)}
      </text>
      ${
        params.callout.subtext
          ? `<text x="395" y="122" text-anchor="middle" direction="rtl"
              fill="${subFg}" font-family="Vazirmatn, Noto Sans Arabic, sans-serif" font-size="24" font-weight="700">
              ${escapeXml(params.callout.subtext)}
            </text>`
          : ''
      }
    </g>
  </svg>`;

  await sharp(Buffer.from(svg)).png().toFile(params.outPath);
}

function getMotifVectorMarkup(motif: VisualMotif): { accent: string; artwork: string } {
  switch (motif) {
    case 'money_growth':
      return {
        accent: '#F59E0B',
        artwork: `
          <circle cx="140" cy="108" r="54" fill="rgba(245,158,11,0.16)" stroke="#F59E0B" stroke-width="5"/>
          <path d="M115 122 L134 102 L149 114 L172 86" fill="none" stroke="#FDE68A" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M158 86 H172 V100" fill="none" stroke="#FDE68A" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
        `,
      };
    case 'warning_trap':
    case 'shock_meme':
      return {
        accent: '#FB7185',
        artwork: `
          <polygon points="140,46 196,152 84,152" fill="rgba(251,113,133,0.18)" stroke="#FB7185" stroke-width="5" stroke-linejoin="round"/>
          <line x1="140" y1="86" x2="140" y2="118" stroke="#FFE4E6" stroke-width="7" stroke-linecap="round"/>
          <circle cx="140" cy="134" r="5" fill="#FFE4E6"/>
        `,
      };
    case 'brain_focus':
      return {
        accent: '#38BDF8',
        artwork: `
          <circle cx="140" cy="106" r="50" fill="rgba(56,189,248,0.16)" stroke="#38BDF8" stroke-width="5"/>
          <circle cx="140" cy="106" r="22" fill="none" stroke="#BAE6FD" stroke-width="4" stroke-dasharray="8 6"/>
          <circle cx="140" cy="106" r="8" fill="#38BDF8"/>
        `,
      };
    case 'clock_pressure':
      return {
        accent: '#A78BFA',
        artwork: `
          <circle cx="140" cy="106" r="50" fill="rgba(167,139,250,0.16)" stroke="#A78BFA" stroke-width="5"/>
          <path d="M140 76 V108 L164 120" fill="none" stroke="#EDE9FE" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
        `,
      };
    case 'trophy_win':
      return {
        accent: '#34D399',
        artwork: `
          <path d="M108 66 H172 V102 C172 126 156 140 140 140 C124 140 108 126 108 102 Z" fill="rgba(52,211,153,0.2)" stroke="#34D399" stroke-width="5"/>
          <line x1="140" y1="140" x2="140" y2="160" stroke="#34D399" stroke-width="6"/>
          <line x1="116" y1="160" x2="164" y2="160" stroke="#A7F3D0" stroke-width="6" stroke-linecap="round"/>
        `,
      };
    case 'degree_paper':
      return {
        accent: '#FBBF24',
        artwork: `
          <rect x="96" y="60" width="88" height="92" rx="12" fill="rgba(251,191,36,0.16)" stroke="#FBBF24" stroke-width="4"/>
          <line x1="114" y1="88" x2="166" y2="88" stroke="#FEF3C7" stroke-width="5" stroke-linecap="round"/>
          <line x1="114" y1="108" x2="166" y2="108" stroke="#FEF3C7" stroke-width="5" stroke-linecap="round"/>
          <line x1="114" y1="128" x2="148" y2="128" stroke="#FBBF24" stroke-width="5" stroke-linecap="round"/>
        `,
      };
    default:
      return {
        accent: '#34D399',
        artwork: `
          <rect x="86" y="60" width="108" height="92" rx="14" fill="rgba(52,211,153,0.12)" stroke="rgba(52,211,153,0.5)" stroke-width="3"/>
          <rect x="102" y="114" width="16" height="24" rx="4" fill="#34D399"/>
          <rect x="132" y="96" width="16" height="42" rx="4" fill="#6EE7B7"/>
          <rect x="162" y="76" width="16" height="62" rx="4" fill="#F59E0B"/>
        `,
      };
  }
}

async function renderVisualCuePng(params: {
  outPath: string;
  cue: VisualCue;
}): Promise<void> {
  const { accent, artwork } = getMotifVectorMarkup(params.cue.motif);
  const titleLines = wrapPersianLines(params.cue.title, 16).slice(0, 2);
  const sub = params.cue.subtitle ? escapeXml(params.cue.subtitle.slice(0, 26)) : '';

  // Check if user attached a cached stock image from the copyright-free library
  let cachedImgPath: string | null = null;
  if (params.cue.libraryAssetId && params.cue.mediaType !== 'video') {
    try {
      const candidatePath = resolveSafePath(LIBRARY_CACHE_DIR, params.cue.libraryAssetId);
      if (fs.existsSync(candidatePath) && /\.(jpg|jpeg|png|webp)$/i.test(candidatePath)) {
        cachedImgPath = candidatePath;
      }
    } catch {
      cachedImgPath = null;
    }
  }

  if (cachedImgPath) {
    const thumbBuf = await sharp(cachedImgPath)
      .resize(240, 176, { fit: 'cover', position: 'centre' })
      .png()
      .toBuffer();

    const frameSvg = `
    <svg width="280" height="280" xmlns="http://www.w3.org/2000/svg">
      <rect x="8" y="8" width="264" height="264" rx="24" fill="#0A0E17" stroke="${accent}" stroke-width="3.5"/>
      <rect x="14" y="198" width="252" height="66" rx="14" fill="rgba(10,14,23,0.94)"/>
      <text x="140" y="230" text-anchor="middle" direction="rtl" unicode-bidi="embed"
        fill="#F8FAFC" font-family="Vazirmatn, Noto Sans Arabic, sans-serif" font-size="22" font-weight="900">
        ${escapeXml(titleLines[0] || '')}
      </text>
      ${
        sub
          ? `<text x="140" y="254" text-anchor="middle" direction="rtl" unicode-bidi="embed"
              fill="${accent}" font-family="Vazirmatn, Noto Sans Arabic, sans-serif" font-size="16" font-weight="700">
              ${sub}
            </text>`
          : ''
      }
    </svg>`;

    await sharp(Buffer.from(frameSvg))
      .composite([{ input: thumbBuf, top: 18, left: 20 }])
      .png()
      .toFile(params.outPath);
    return;
  }

  const svg = `
  <svg width="280" height="280" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="vcGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#0F172A" stop-opacity="0.95"/>
        <stop offset="100%" stop-color="#090B10" stop-opacity="0.96"/>
      </linearGradient>
      <filter id="vcDrop" x="-12%" y="-12%" width="124%" height="124%">
        <feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="#000000" flood-opacity="0.72"/>
      </filter>
    </defs>
    <g filter="url(#vcDrop)">
      <rect x="10" y="10" width="260" height="260" rx="28" fill="url(#vcGrad)" stroke="${accent}" stroke-width="3.5"/>
      ${artwork}
      <text x="140" y="${titleLines.length > 1 ? 196 : 206}" text-anchor="middle" direction="rtl" unicode-bidi="embed"
        fill="#F8FAFC" font-family="Vazirmatn, Noto Sans Arabic, sans-serif" font-size="25" font-weight="900">
        ${escapeXml(titleLines[0] || '')}
      </text>
      ${
        titleLines[1]
          ? `<text x="140" y="228" text-anchor="middle" direction="rtl" unicode-bidi="embed"
              fill="${accent}" font-family="Vazirmatn, Noto Sans Arabic, sans-serif" font-size="22" font-weight="800">
              ${escapeXml(titleLines[1])}
            </text>`
          : sub
            ? `<text x="140" y="236" text-anchor="middle" direction="rtl" unicode-bidi="embed"
                fill="#94A3B8" font-family="Vazirmatn, Noto Sans Arabic, sans-serif" font-size="18" font-weight="700">
                ${sub}
              </text>`
            : ''
      }
    </g>
  </svg>`;

  await sharp(Buffer.from(svg)).png().toFile(params.outPath);
}

async function renderCtaBadgePng(params: {
  outPath: string;
  cta: CtaOverlayCue;
}): Promise<void> {
  const palette: Record<
    CtaOverlayCue['kind'],
    { accent: string; badgeBg: string; fallback: string; iconSvg: string; pillTag?: string }
  > = {
    subscribe: {
      accent: '#EF4444',
      badgeBg: '#DC2626',
      fallback: 'برای نکات بیشتر سابسکرایب کن',
      iconSvg: '<polygon points="392,33 412,44 392,55" fill="#FFFFFF"/>',
    },
    like: {
      accent: '#F59E0B',
      badgeBg: '#F59E0B',
      fallback: 'اگه مفید بود لایک یادت نره',
      iconSvg:
        '<path d="M393 48h4v-11h-4v11zm6-11v11h8.5c1.1 0 2-.8 2.2-1.9l1.2-6c.2-1.3-.8-2.5-2.1-2.5H404l.8-3.8c.2-.9-.5-1.8-1.5-1.8h-.5l-3.8 5z" fill="#0F172A"/>',
    },
    comment: {
      accent: '#38BDF8',
      badgeBg: '#0EA5E9',
      fallback: 'نظرت رو توی کامنت بنویس',
      iconSvg:
        '<path d="M389 36c0-2.2 1.8-4 4-4h16c2.2 0 4 1.8 4 4v11c0 2.2-1.8 4-4 4h-9l-6 5v-5h-1c-2.2 0-4-1.8-4-4V36z" fill="#FFFFFF"/>',
    },
    share: {
      accent: '#34D399',
      badgeBg: '#10B981',
      fallback: 'بفرست برای دوستان و آشنایان',
      iconSvg:
        '<path d="M402 33v6c-7 1-11 5.5-12 12 2.5-3.5 6.5-5.2 12-5.2v5.7l10-9.2-10-9.3z" fill="#062218"/>',
    },
    bell: {
      accent: '#FACC15',
      badgeBg: '#EAB308',
      fallback: 'زنگوله رو روی همه فعال کن',
      pillTag: 'همه',
      iconSvg:
        '<path d="M401 31c-4.4 0-7.5 3.3-7.5 7.5v5.5l-2.5 3v1.5h20V47l-2.5-3v-5.5c0-4.2-3.1-7.5-7.5-7.5zm0 22c1.9 0 3.4-1.3 3.8-3h-7.6c.4 1.7 1.9 3 3.8 3z" fill="#0F172A"/>',
    },
    pinned_comment: {
      accent: '#A855F7',
      badgeBg: '#9333EA',
      fallback: 'جواب سوال کامنت پین‌شده رو بده',
      iconSvg:
        '<path d="M396 32h10v3l-2 2v5l3.5 3.5v2h-5.2V55h-2.6v-7.5H394.5v-2L398 42v-5l-2-2v-3z" fill="#FFFFFF"/>',
    },
  };

  const cfg = palette[params.cta.kind] || palette.subscribe;
  const label = escapeXml(params.cta.label.trim().slice(0, 34) || cfg.fallback);

  const svg = `
  <svg width="448" height="88" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <filter id="ctaDrop" x="-10%" y="-15%" width="120%" height="140%">
        <feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000000" flood-opacity="0.78"/>
      </filter>
    </defs>
    <g filter="url(#ctaDrop)">
      <rect x="6" y="6" width="436" height="76" rx="22" fill="rgba(9,13,22,0.94)" stroke="${cfg.accent}" stroke-width="3.2"/>
      <circle cx="401" cy="44" r="24" fill="${cfg.badgeBg}"/>
      ${cfg.iconSvg}
      ${
        cfg.pillTag
          ? `<rect x="20" y="15" width="48" height="22" rx="8" fill="${cfg.accent}"/>
             <text x="44" y="31" text-anchor="middle" direction="rtl" fill="#090D16" font-family="Vazirmatn, Noto Sans Arabic, sans-serif" font-size="13" font-weight="900">${cfg.pillTag}</text>`
          : ''
      }
      <text x="${cfg.pillTag ? '220' : '198'}" y="51" text-anchor="middle" direction="rtl" unicode-bidi="embed"
        fill="#F8FAFC" font-family="Vazirmatn, Noto Sans Arabic, sans-serif" font-size="21" font-weight="900">
        ${label}
      </text>
    </g>
  </svg>`;

  await sharp(Buffer.from(svg)).png().toFile(params.outPath);
}

export async function embedCoverArtInMp4(
  mp4Path: string,
  coverPngPath: string
): Promise<boolean> {
  if (!fs.existsSync(mp4Path) || !fs.existsSync(coverPngPath)) {
    return false;
  }
  const tempOut = `${mp4Path}.cover.mp4`;
  try {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        mp4Path,
        '-i',
        coverPngPath,
        '-map',
        '0',
        '-map',
        '1',
        '-c',
        'copy',
        '-disposition:v:1',
        'attached_pic',
        '-movflags',
        '+faststart',
        tempOut,
      ],
      { timeout: 25000 }
    );
    if (fs.existsSync(tempOut) && fs.statSync(tempOut).size > 1000) {
      fs.renameSync(tempOut, mp4Path);
      return true;
    }
    return false;
  } catch {
    fs.rmSync(tempOut, { force: true });
    return false;
  }
}

export async function renderReelsCoverPng(params: {
  sourcePath?: string;
  sampleTimeSec: number;
  hookHeadline: string;
  subBadge?: string;
  watermarkHandle: string;
  template?: CoverStyleTemplate;
  customSvgOverride?: string;
  outPath: string;
}): Promise<void> {
  if (params.customSvgOverride) {
    await sharp(Buffer.from(params.customSvgOverride)).png().toFile(params.outPath);
    return;
  }

  const framePath = params.outPath.replace(/\.png$/, '.frame.jpg');
  let hasFrame = false;

  if (params.sourcePath && fs.existsSync(params.sourcePath)) {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-ss',
        String(Math.max(0, params.sampleTimeSec)),
        '-i',
        params.sourcePath,
        '-frames:v',
        '1',
        '-vf',
        'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920',
        framePath,
      ],
      { timeout: 15000 }
    );
    hasFrame = fs.existsSync(framePath);
  }

  const tpl = params.template || 'studio_dark';
  const accent =
    tpl === 'shock_amber' ? '#FACC15' : tpl === 'split_neon' ? '#38BDF8' : '#F59E0B';
  const boxFill =
    tpl === 'shock_amber'
      ? 'rgba(250,204,21,0.96)'
      : tpl === 'split_neon'
        ? 'rgba(15,23,42,0.9)'
        : 'rgba(11,13,18,0.88)';
  const titleFill = tpl === 'shock_amber' ? '#09090B' : '#FFFFFF';
  const subBadge = escapeXml(params.subBadge || 'سهیل اقتصادی · نسخه وایرال');
  const lines = wrapPersianLines(params.hookHeadline, 19).slice(0, 3);

  const coverOverlaySvg = `
  <svg width="1080" height="1920" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#090B10" stop-opacity="${hasFrame ? '0.52' : '1'}"/>
        <stop offset="50%" stop-color="#090B10" stop-opacity="${hasFrame ? '0.28' : '0.96'}"/>
        <stop offset="100%" stop-color="#090B10" stop-opacity="${hasFrame ? '0.9' : '1'}"/>
      </linearGradient>
    </defs>
    <rect width="1080" height="1920" fill="url(#scrim)"/>
    ${
      !hasFrame
        ? `<circle cx="540" cy="460" r="180" fill="#131926" stroke="${accent}" stroke-width="6"/>
           <circle cx="540" cy="420" r="70" fill="${accent}" fill-opacity="0.25" stroke="${accent}" stroke-width="3"/>
           <path d="M390 630 C390 530, 690 530, 690 630 Z" fill="#1E293B" stroke="#475569" stroke-width="3"/>`
        : ''
    }
    <rect x="270" y="655" width="540" height="68" rx="34" fill="${accent}"/>
    <text x="540" y="700" text-anchor="middle" direction="rtl" unicode-bidi="embed"
      fill="#09090B" font-family="Vazirmatn, Noto Sans Arabic, sans-serif" font-size="30" font-weight="900">
      ${subBadge}
    </text>
    <rect x="76" y="760" width="928" height="${125 + lines.length * 90}" rx="32" fill="${boxFill}" stroke="${accent}" stroke-width="5"/>
    ${lines
      .map(
        (ln, i) => `
      <text x="540" y="${860 + i * 86}" text-anchor="middle" direction="rtl" unicode-bidi="embed"
        fill="${titleFill}" font-family="Vazirmatn, Noto Sans Arabic, sans-serif" font-size="60" font-weight="900">
        ${escapeXml(ln)}
      </text>`
      )
      .join('')}
    <text x="540" y="1760" text-anchor="middle" fill="${accent}" font-family="IBM Plex Mono, Vazirmatn, sans-serif" font-size="30" font-weight="700">
      ${escapeXml(params.watermarkHandle || '@soheil_eghtesadi')}
    </text>
  </svg>`;

  if (hasFrame) {
    await sharp(framePath)
      .composite([{ input: Buffer.from(coverOverlaySvg), top: 0, left: 0 }])
      .png()
      .toFile(params.outPath);
    fs.rmSync(framePath, { force: true });
  } else {
    await sharp(Buffer.from(coverOverlaySvg)).png().toFile(params.outPath);
  }
}

export async function extractBestSpeakerFrame(
  clipPath: string,
  outputImgPath: string,
  rangeStartSec?: number,
  rangeEndSec?: number
): Promise<{ path: string; timeSec: number; sizeBytes: number }> {
  if (!fs.existsSync(clipPath)) {
    throw new Error('فایل ویدیویی برای استخراج چهره گوینده یافت نشد.');
  }
  const probe = await probeMedia(clipPath).catch(() => ({
    durationSec: 30,
    width: 1080,
    height: 1920,
    hasAudio: true,
    fps: 30,
  }));

  const safeStart =
    typeof rangeStartSec === 'number' && Number.isFinite(rangeStartSec) && rangeStartSec >= 0
      ? rangeStartSec
      : 0;
  const safeEnd =
    typeof rangeEndSec === 'number' &&
    Number.isFinite(rangeEndSec) &&
    rangeEndSec > safeStart + 1
      ? Math.min(rangeEndSec, Math.max(safeStart + 1, probe.durationSec || rangeEndSec))
      : Math.max(safeStart + 2, probe.durationSec || 30);

  const span = Math.max(1, safeEnd - safeStart);
  const candidateFractions = [0.25, 0.5, 0.75];
  const candidatePaths: Array<{ path: string; timeSec: number; sizeBytes: number }> = [];

  for (let i = 0; i < candidateFractions.length; i += 1) {
    const t = Math.round((safeStart + span * candidateFractions[i]) * 100) / 100;
    const tempPath = `${outputImgPath}.cand_${i}.jpg`;
    try {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-ss',
          String(Math.max(0, t)),
          '-i',
          clipPath,
          '-frames:v',
          '1',
          '-vf',
          'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920',
          '-q:v',
          '2',
          tempPath,
        ],
        { timeout: 15000 }
      );
      if (fs.existsSync(tempPath)) {
        const sizeBytes = fs.statSync(tempPath).size;
        candidatePaths.push({ path: tempPath, timeSec: t, sizeBytes });
      }
    } catch {
      fs.rmSync(tempPath, { force: true });
    }
  }

  if (candidatePaths.length === 0) {
    throw new Error('استخراج فریم باکیفیت از ویدیو ناموفق بود.');
  }

  candidatePaths.sort((a, b) => b.sizeBytes - a.sizeBytes);
  const winner = candidatePaths[0];
  fs.mkdirSync(path.dirname(outputImgPath), { recursive: true });
  fs.copyFileSync(winner.path, outputImgPath);

  for (const cand of candidatePaths) {
    fs.rmSync(cand.path, { force: true });
  }

  return {
    path: outputImgPath,
    timeSec: winner.timeSec,
    sizeBytes: winner.sizeBytes,
  };
}

export async function compositePersianThumbnailText(params: {
  baseImgPath: string;
  hookTitleFa: string;
  outPath: string;
  subBadge?: string;
  watermarkHandle?: string;
  applyFallbackStudioGrade?: boolean;
}): Promise<void> {
  const tokenLines = buildThumbnailWordLines(params.hookTitleFa, 16, 3);
  const subBadgeText = escapeXml(
    (params.subBadge || 'سهیل اقتصادی · وایرال').trim().slice(0, 36)
  );
  const handleText = escapeXml(
    (params.watermarkHandle || '@soheil_eghtesadi').trim().slice(0, 32)
  );

  // Upper-middle safe zone: y = 22% (422px) to 42% (806px) on 1080x1920
  const startLineY = tokenLines.length === 1 ? 650 : tokenLines.length === 2 ? 600 : 548;
  const lineStep = 104;
  const fontSize = tokenLines.length >= 3 ? 76 : tokenLines.length === 2 ? 84 : 92;

  const linesSvg = tokenLines
    .map((tokens, lineIdx) => {
      const y = startLineY + lineIdx * lineStep;
      const tspans = tokens
        .map((tk) => `<tspan fill="${tk.color}">${escapeXml(tk.text)}</tspan>`)
        .join(' ');
      return `
        <text x="540" y="${y}" text-anchor="middle" direction="rtl" unicode-bidi="embed"
          font-family="Vazirmatn, Noto Sans Arabic, sans-serif" font-size="${fontSize}" font-weight="900"
          stroke="#000000" stroke-width="18" stroke-linejoin="round" paint-order="stroke fill"
          filter="url(#textGlow)">
          ${tspans}
        </text>`;
    })
    .join('');

  const fallbackGradeOverlay = params.applyFallbackStudioGrade
    ? `
      <radialGradient id="emeraldRim" cx="12%" cy="55%" r="60%">
        <stop offset="0%" stop-color="#10B981" stop-opacity="0.48"/>
        <stop offset="100%" stop-color="#10B981" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="goldRim" cx="90%" cy="50%" r="55%">
        <stop offset="0%" stop-color="#FACC15" stop-opacity="0.42"/>
        <stop offset="100%" stop-color="#FACC15" stop-opacity="0"/>
      </radialGradient>`
    : '';

  const overlaySvg = `
  <svg width="1080" height="1920" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="topDarkScrim" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#05080D" stop-opacity="0.88"/>
        <stop offset="22%" stop-color="#05080D" stop-opacity="0.72"/>
        <stop offset="44%" stop-color="#05080D" stop-opacity="0.58"/>
        <stop offset="68%" stop-color="#05080D" stop-opacity="0.16"/>
        <stop offset="100%" stop-color="#05080D" stop-opacity="0.78"/>
      </linearGradient>
      <filter id="textGlow" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="#000000" flood-opacity="0.95"/>
      </filter>
      ${fallbackGradeOverlay}
    </defs>
    <rect width="1080" height="1920" fill="url(#topDarkScrim)"/>
    ${
      params.applyFallbackStudioGrade
        ? `<rect width="1080" height="1920" fill="url(#emeraldRim)"/>
           <rect width="1080" height="1920" fill="url(#goldRim)"/>`
        : ''
    }
    <rect x="275" y="422" width="530" height="62" rx="31" fill="#10B981" fill-opacity="0.96" stroke="#000000" stroke-width="4"/>
    <text x="540" y="464" text-anchor="middle" direction="rtl" unicode-bidi="embed"
      fill="#052E16" font-family="Vazirmatn, Noto Sans Arabic, sans-serif" font-size="30" font-weight="900">
      ${subBadgeText}
    </text>
    ${linesSvg}
    <rect x="330" y="1715" width="420" height="58" rx="29" fill="rgba(5,8,13,0.78)" stroke="#FACC15" stroke-width="3"/>
    <text x="540" y="1754" text-anchor="middle" fill="#FACC15"
      font-family="IBM Plex Mono, Vazirmatn, sans-serif" font-size="28" font-weight="800">
      ${handleText}
    </text>
  </svg>`;

  let pipeline = sharp(params.baseImgPath).resize(1080, 1920, { fit: 'cover', position: 'center' });
  if (params.applyFallbackStudioGrade) {
    pipeline = pipeline.modulate({ brightness: 0.94, saturation: 1.25 }).linear(1.16, -12);
  }
  await pipeline
    .composite([{ input: Buffer.from(overlaySvg), top: 0, left: 0 }])
    .png()
    .toFile(params.outPath);
}

export async function prependCoverFrameToMp4(
  mp4Path: string,
  coverImgPath: string,
  durationSec = 0.2
): Promise<boolean> {
  if (!fs.existsSync(mp4Path) || !fs.existsSync(coverImgPath)) {
    return false;
  }
  const safeDur = Math.max(0.1, Math.min(1.0, Number(durationSec) || 0.2));
  const tempOut = `${mp4Path}.leadcover.mp4`;
  try {
    const probe = await probeMedia(mp4Path).catch(() => ({
      durationSec: 30,
      width: 1080,
      height: 1920,
      hasAudio: true,
      fps: 30,
    }));
    const w = Math.max(360, probe.width || 1080);
    const h = Math.max(640, probe.height || 1920);
    const fps = Math.max(24, Math.min(60, Math.round(probe.fps || 30)));

    if (probe.hasAudio) {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-loop',
          '1',
          '-t',
          String(safeDur),
          '-framerate',
          String(fps),
          '-i',
          coverImgPath,
          '-f',
          'lavfi',
          '-t',
          String(safeDur),
          '-i',
          'anullsrc=channel_layout=stereo:sample_rate=48000',
          '-i',
          mp4Path,
          '-filter_complex',
          `[0:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,format=yuv420p[cv];` +
            `[2:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,format=yuv420p,fps=${fps}[mv];` +
            `[1:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[ca];` +
            `[2:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[ma];` +
            `[cv][ca][mv][ma]concat=n=2:v=1:a=1[outv][outa]`,
          '-map',
          '[outv]',
          '-map',
          '[outa]',
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '20',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '160k',
          '-movflags',
          '+faststart',
          tempOut,
        ],
        { timeout: 60000 }
      );
    } else {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-loop',
          '1',
          '-t',
          String(safeDur),
          '-framerate',
          String(fps),
          '-i',
          coverImgPath,
          '-i',
          mp4Path,
          '-filter_complex',
          `[0:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,format=yuv420p[cv];` +
            `[1:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,format=yuv420p,fps=${fps}[mv];` +
            `[cv][mv]concat=n=2:v=1:a=0[outv]`,
          '-map',
          '[outv]',
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '20',
          '-pix_fmt',
          'yuv420p',
          '-movflags',
          '+faststart',
          tempOut,
        ],
        { timeout: 60000 }
      );
    }

    if (fs.existsSync(tempOut) && fs.statSync(tempOut).size > 1000) {
      fs.renameSync(tempOut, mp4Path);
      return true;
    }
    return false;
  } catch {
    fs.rmSync(tempOut, { force: true });
    return false;
  }
}

export async function renderVerticalShort(params: {
  workDir: string;
  sourcePath: string;
  outputPath: string;
  startSec: number;
  endSec: number;
  flashForwardStartSec: number;
  flashForwardEndSec: number;
  silences: SilenceInterval[];
  settings: EditorSettings;
  hookHeadline: string;
  subtitles: SubtitleSegment[];
  callouts: GraphicCallout[];
  visualCues?: VisualCue[];
  ctaOverlays?: CtaOverlayCue[];
  sfxCues?: SfxCue[];
  profanityIntervals?: Array<{ startSec: number; endSec: number; word?: string }>;
  onProgress?: (progress: number, message: string) => void;
}): Promise<{ finalDurationSec: number; jumpCutsRemovedSec: number; sfxCount: number }> {
  fs.mkdirSync(params.workDir, { recursive: true });
  const {
    segments,
    totalOutputSec,
    removedSilenceSec,
    flashForwardDurationSec,
  } = buildTimelineSegments({
    clipStartSec: params.startSec,
    clipEndSec: params.endSec,
    silences: params.silences,
    jumpCutSilence: params.settings.jumpCutSilence,
    flashForwardHook: params.settings.flashForwardHook,
    flashForwardStartSec: params.flashForwardStartSec,
    flashForwardEndSec: params.flashForwardEndSec,
  });

  params.onProgress?.(18, 'در حال رندر گرافیک بنر، تصویرسازی کادری و زیرنویس فارسی...');

  const bannerPng = path.join(params.workDir, 'banner.png');
  await renderBannerOverlayPng({
    outPath: bannerPng,
    hookHeadline: params.hookHeadline,
    bannerStyle: params.settings.bannerStyle,
  });
  const watermarkPng = path.join(params.workDir, 'watermark.png');
  await renderWatermarkPng({
    outPath: watermarkPng,
    watermarkHandle: params.settings.watermarkHandle,
  });

  const tf = params.settings.transformativeEdit;
  let attributionPng: string | null = null;
  if (tf?.enabled && tf.sourceAttributionBadge) {
    attributionPng = path.join(params.workDir, 'attribution.png');
    await renderAttributionBadgePng({
      outPath: attributionPng,
      label: tf.sourceAttributionLabel || params.settings.watermarkHandle || 'Creator',
    });
  }

  const motionStyle: CaptionMotionStyle = params.settings.captionMotionStyle || 'word_pop';
  const activeSubtitles = params.subtitles.slice(0, 26);
  const subOverlayPaths: Array<{ path: string; startSec: number; endSec: number }> = [];
  for (let i = 0; i < activeSubtitles.length; i++) {
    const sub = activeSubtitles[i];
    const p = path.join(params.workDir, `sub_${i}.png`);
    await renderSubtitlePng({
      outPath: p,
      segment: sub,
      palette: params.settings.captionPalette,
      motionStyle,
    });
    subOverlayPaths.push({ path: p, startSec: sub.startSec, endSec: sub.endSec });
  }

  const calloutOverlayPaths: Array<{ path: string; startSec: number; endSec: number }> = [];
  if (params.settings.showCallouts) {
    for (let i = 0; i < Math.min(3, params.callouts.length); i++) {
      const c = params.callouts[i];
      const p = path.join(params.workDir, `callout_${i}.png`);
      await renderCalloutPng({ outPath: p, callout: c });
      calloutOverlayPaths.push({ path: p, startSec: c.startSec, endSec: c.endSec });
    }
  }

  const visualCuePaths: Array<{ path: string; cue: VisualCue; isVideoBroll: boolean }> = [];
  if (params.settings.showVisualCues !== false && params.visualCues?.length) {
    for (let i = 0; i < Math.min(3, params.visualCues.length); i++) {
      const vc = params.visualCues[i];
      let usedVideoBroll = false;
      if (vc.mediaType === 'video' && vc.libraryAssetId) {
        try {
          const vidPath = resolveSafePath(LIBRARY_CACHE_DIR, vc.libraryAssetId);
          if (fs.existsSync(vidPath)) {
            visualCuePaths.push({ path: vidPath, cue: vc, isVideoBroll: true });
            usedVideoBroll = true;
          }
        } catch {
          usedVideoBroll = false;
        }
      }
      if (!usedVideoBroll) {
        const p = path.join(params.workDir, `visual_${i}.png`);
        await renderVisualCuePng({ outPath: p, cue: vc });
        visualCuePaths.push({ path: p, cue: vc, isVideoBroll: false });
      }
    }
  }

  const ctaOverlayPaths: Array<{ path: string; cta: CtaOverlayCue }> = [];
  if (params.settings.showCtaOverlays !== false && params.ctaOverlays?.length) {
    for (let i = 0; i < Math.min(6, params.ctaOverlays.length); i++) {
      const cta = params.ctaOverlays[i];
      const p = path.join(params.workDir, `cta_${i}.png`);
      await renderCtaBadgePng({ outPath: p, cta });
      ctaOverlayPaths.push({ path: p, cta });
    }
  }

  params.onProgress?.(36, 'در حال ساخت افکت‌های صوتی ترند (Ding/Riser/Boing/Whoosh) و تراز -14 LUFS...');

  const sfxEvents = computeCalloutSfxSchedule({
    callouts: params.settings.showCallouts ? params.callouts.slice(0, 3) : [],
    visualCues: params.settings.showVisualCues !== false ? params.visualCues : [],
    ctaOverlays: params.settings.showCtaOverlays !== false ? params.ctaOverlays : [],
    sfxCues: params.sfxCues,
    totalOutputSec,
    flashForwardDurationSec,
    dynamicPunchZoom: params.settings.dynamicPunchZoom,
    enableSfx: params.settings.enableSfx !== false,
  });

  const { sfxWavPath, bgmWavPath } = synthesizeSfxAndBgmWav({
    workDir: params.workDir,
    durationSec: totalOutputSec,
    audioMode: params.settings.audioMode,
    bgmTrackId: params.settings.bgmTrackId,
    customBgmAssetId: params.settings.customBgmAssetId,
    sfxEvents,
    customSfxCues: params.sfxCues,
  });

  params.onProgress?.(55, 'در حال اجرای پایپ‌لاین FFmpeg عمودی ۹:۱۶ (۱۰۸۰×۱۹۲۰)...');

  const inputArgs: string[] = ['-y', '-i', params.sourcePath, '-i', sfxWavPath];
  let nextInputIdx = 2;
  let bgmInputIdx = -1;
  if (bgmWavPath) {
    if (params.settings.customBgmAssetId && bgmWavPath.includes('lib_bgm_')) {
      inputArgs.push('-stream_loop', '-1');
    }
    inputArgs.push('-i', bgmWavPath);
    bgmInputIdx = nextInputIdx++;
  }
  const bannerInputIdx = nextInputIdx++;
  inputArgs.push('-i', bannerPng);
  const watermarkInputIdx = nextInputIdx++;
  inputArgs.push('-i', watermarkPng);
  let attributionInputIdx = -1;
  if (attributionPng) {
    attributionInputIdx = nextInputIdx++;
    inputArgs.push('-i', attributionPng);
  }

  const subInputs: Array<{ idx: number; startSec: number; endSec: number }> = [];
  for (const sub of subOverlayPaths) {
    inputArgs.push('-i', sub.path);
    subInputs.push({ idx: nextInputIdx++, startSec: sub.startSec, endSec: sub.endSec });
  }

  const calloutInputs: Array<{ idx: number; startSec: number; endSec: number }> = [];
  for (const co of calloutOverlayPaths) {
    inputArgs.push('-i', co.path);
    calloutInputs.push({ idx: nextInputIdx++, startSec: co.startSec, endSec: co.endSec });
  }

  const visualInputs: Array<{ idx: number; cue: VisualCue; isVideoBroll: boolean }> = [];
  for (const vc of visualCuePaths) {
    if (vc.isVideoBroll) {
      inputArgs.push('-stream_loop', '-1', '-i', vc.path);
    } else {
      inputArgs.push('-i', vc.path);
    }
    visualInputs.push({ idx: nextInputIdx++, cue: vc.cue, isVideoBroll: vc.isVideoBroll });
  }

  const ctaInputs: Array<{ idx: number; cta: CtaOverlayCue }> = [];
  for (const cta of ctaOverlayPaths) {
    inputArgs.push('-i', cta.path);
    ctaInputs.push({ idx: nextInputIdx++, cta: cta.cta });
  }

  // Build filter_complex
  const filters: string[] = [];

  // 1. Cut & concat video + audio segments
  const vConcatInputs: string[] = [];
  const aConcatInputs: string[] = [];
  segments.forEach((seg, i) => {
    filters.push(
      `[0:v]trim=start=${seg.sourceStartSec.toFixed(3)}:end=${seg.sourceEndSec.toFixed(
        3
      )},setpts=PTS-STARTPTS[vseg${i}]`
    );
    filters.push(
      `[0:a]atrim=start=${seg.sourceStartSec.toFixed(3)}:end=${seg.sourceEndSec.toFixed(
        3
      )},asetpts=PTS-STARTPTS[aseg${i}]`
    );
    vConcatInputs.push(`[vseg${i}]`);
    aConcatInputs.push(`[aseg${i}]`);
  });

  if (segments.length > 1) {
    filters.push(
      `${vConcatInputs.join('')}concat=n=${segments.length}:v=1:a=0[vcut]`
    );
    filters.push(
      `${aConcatInputs.join('')}concat=n=${segments.length}:v=0:a=1[acut]`
    );
  } else {
    filters.push('[vseg0]copy[vcut]');
    filters.push('[aseg0]acopy[acut]');
  }

  // 2. Smart 9:16 Reframe + Subject Horizontal Focus + Dynamic Punch-in Zoom
  const rawFocus = Number(params.settings.subjectFocusX ?? 0.5);
  const clampedFocus = Math.max(0.15, Math.min(0.85, Number.isFinite(rawFocus) ? rawFocus : 0.5));
  const normFocus = ((clampedFocus - 0.15) / 0.7).toFixed(3);

  if (params.settings.reframeMode === 'full_zoom') {
    if (params.settings.dynamicPunchZoom) {
      // Scale with aspect guarantee (>= 1188x2112), crop to speaker X focus, and alternate 1.00x vs 1.10x
      filters.push(
        `[vcut]scale=1188:2112:force_original_aspect_ratio=increase,crop=w=1188:h=2112:x='(iw-1188)*${normFocus}':y='(ih-2112)/2',crop=w='if(lt(mod(t\\,9)\\,4.5)\\,1188\\,1080)':h='if(lt(mod(t\\,9)\\,4.5)\\,2112\\,1920)':x='(iw-ow)/2':y='(ih-oh)/2',scale=1080:1920,setsar=1[vreframed]`
      );
    } else {
      filters.push(
        `[vcut]scale=1080:1920:force_original_aspect_ratio=increase,crop=w=1080:h=1920:x='(iw-1080)*${normFocus}':y='(ih-1920)/2',setsar=1[vreframed]`
      );
    }
  } else {
    // Blur background + crisp 16:9 center frame with optional 1.00x -> 1.10x punch-in zoom focused on speaker X
    filters.push(`[vcut]split=2[vbg_in][vfg_in]`);
    filters.push(
      `[vbg_in]scale=270:480:force_original_aspect_ratio=increase,crop=270:480,boxblur=6:2,scale=1080:1920:flags=bilinear,eq=brightness=-0.12[vbg]`
    );
    if (params.settings.dynamicPunchZoom) {
      filters.push(
        `[vfg_in]scale=1188:-2,crop=w='if(lt(mod(t\\,9)\\,4.5)\\,1188\\,1080)':h='if(lt(mod(t\\,9)\\,4.5)\\,ih\\,ih*0.909)':x='(iw-ow)*${normFocus}':y='(ih-oh)/2',scale=1080:-2[vfg]`
      );
    } else {
      filters.push(`[vfg_in]scale=1080:-2[vfg]`);
    }
    filters.push(`[vbg][vfg]overlay=(W-w)/2:(H-h)/2,setsar=1[vreframed]`);
  }

  // 3. Overlay Top Hook Banner + Watermark inside Safe Zone
  let lastV = 'vreframed';
  filters.push(`[${lastV}][${bannerInputIdx}:v]overlay=52:114[vban]`);
  filters.push(`[vban][${watermarkInputIdx}:v]overlay=54:1444[vwm]`);
  lastV = 'vwm';
  if (attributionInputIdx >= 0) {
    filters.push(`[${lastV}][${attributionInputIdx}:v]overlay=668:1449[vattr]`);
    lastV = 'vattr';
  }

  // 4. Overlay Picture-in-Box Visual Illustrations or Stock B-Roll opposite Speaker Face
  visualInputs.forEach((vi, idx) => {
    const outLabel = `vvis${idx}`;
    const box = computeVisualCueBox(clampedFocus, idx, vi.cue.boxPosition);
    const overlapsCallout = calloutInputs.some(
      (co) => !(vi.cue.endSec <= co.startSec || vi.cue.startSec >= co.endSec)
    );
    const safeY = overlapsCallout ? Math.min(720, box.y + 185) : box.y;
    const st = vi.cue.startSec.toFixed(2);
    const en = vi.cue.endSec.toFixed(2);
    if (vi.isVideoBroll) {
      const scaledLabel = `vbroll${idx}`;
      filters.push(`[${vi.idx}:v]scale=${box.width}:${box.height},setsar=1[${scaledLabel}]`);
      filters.push(
        `[${lastV}][${scaledLabel}]overlay=${box.x}:${safeY}:enable='between(t,${st},${en})':shortest=1[${outLabel}]`
      );
    } else {
      filters.push(
        `[${lastV}][${vi.idx}:v]overlay=${box.x}:${safeY}:enable='between(t,${st},${en})'[${outLabel}]`
      );
    }
    lastV = outLabel;
  });

  // 5. Overlay Animated Graphic Callouts inside YouTube Shorts Safe Zone (smooth slide-in)
  calloutInputs.forEach((co, idx) => {
    const outLabel = `vco${idx}`;
    const box = computeCalloutSafeBox(idx);
    const st = co.startSec.toFixed(2);
    const en = co.endSec.toFixed(2);
    filters.push(
      `[${lastV}][${co.idx}:v]overlay=x='if(lt(t-${st}\\,0.32)\\,${box.x}-((0.32-(t-${st}))*260)\\,${box.x})':y=${box.y}:enable='between(t,${st},${en})'[${outLabel}]`
    );
    lastV = outLabel;
  });

  // 6. Overlay Kinetic Persian Subtitles inside Safe Zone (with optional pop entrance)
  subInputs.forEach((sub, idx) => {
    const outLabel = `vsub${idx}`;
    const st = sub.startSec.toFixed(2);
    const en = sub.endSec.toFixed(2);
    const yExpr =
      motionStyle === 'word_pop' || motionStyle === 'kinetic_bold'
        ? `'if(lt(t-${st}\\,0.16)\\,1165+(1-(t-${st})/0.16)*26\\,1165)'`
        : '1165';
    filters.push(
      `[${lastV}][${sub.idx}:v]overlay=56:${yExpr}:enable='between(t,${st},${en})'[${outLabel}]`
    );
    lastV = outLabel;
  });

  // 7. Overlay Animated CTA Stickers cleanly above subtitles inside Safe Zone
  ctaInputs.forEach((ci, idx) => {
    const outLabel = `vcta${idx}`;
    const box = computeCtaOverlayBox(idx);
    const st = ci.cta.startSec.toFixed(2);
    const en = ci.cta.endSec.toFixed(2);
    filters.push(
      `[${lastV}][${ci.idx}:v]overlay=${box.x}:${box.y}:enable='between(t,${st},${en})'[${outLabel}]`
    );
    lastV = outLabel;
  });

  // 6. Optional Progress Bar at Bottom Safe Edge
  if (params.settings.showProgressBar) {
    filters.push(
      `[${lastV}]drawbox=x=0:y=ih-10:w='iw*min(1\\,t/${Math.max(
        1,
        totalOutputSec
      ).toFixed(2)})':h=10:color=#F59E0B@0.95:t=fill[vfinal]`
    );
    lastV = 'vfinal';
  }

  // 6b. Subtle Hook Visual FX (VFX) in the first 3 seconds for retention boost
  const vfxPreset = params.settings.hookVfxPreset || 'none';
  if (vfxPreset === 'cinematic_vignette') {
    filters.push(`[${lastV}]vignette=angle=PI/4.5:eval=init[vfx_out]`);
    lastV = 'vfx_out';
  } else if (vfxPreset === 'pulse_flash') {
    filters.push(
      `[${lastV}]eq=brightness='if(lt(t\\,0.45)\\,0.14*(1-t/0.45)\\,0)':contrast='if(lt(t\\,2.8)\\,1.08\\,1.02)':eval=frame[vfx_out]`
    );
    lastV = 'vfx_out';
  } else if (vfxPreset === 'rgb_glitch') {
    filters.push(
      `[${lastV}]rgbashift=rh=6:bh=-6:edge=smear:enable='lt(t,0.55)'[vfx_out]`
    );
    lastV = 'vfx_out';
  } else if (vfxPreset === 'zoom_burst') {
    filters.push(
      `[${lastV}]eq=contrast='if(lt(t\\,2.5)\\,1.12\\,1.03)':saturation='if(lt(t\\,2.5)\\,1.18\\,1.04)':eval=frame[vfx_out]`
    );
    lastV = 'vfx_out';
  }

  // 6c. Transformative 5-Agent Editorial Grade, Micro-Speed & Anti-Copyright Shield (when enabled)
  if (tf?.enabled && tf.autoColorGrade) {
    filters.push(
      `[${lastV}]eq=contrast=1.06:saturation=1.08:brightness=0.01,unsharp=3:3:0.4,colorbalance=rs=0.02:gs=0.0:bs=-0.02[vgrade]`
    );
    lastV = 'vgrade';
  }
  if ((tf?.enabled && tf.subtleFilmTexture) || params.settings.enableFilmGrain) {
    filters.push(`[${lastV}]noise=alls=4:allf=t+u[vgrain]`);
    lastV = 'vgrain';
    if (vfxPreset !== 'cinematic_vignette') {
      filters.push(`[${lastV}]vignette=angle=PI/5:eval=init[vtvig]`);
      lastV = 'vtvig';
    }
  }

  if (tf?.enabled && tf.antiRepeatMotion) {
    // Smooth continuous micro-zoom between 1.04x and 1.12x to break static frame fingerprints
    filters.push(
      `[${lastV}]crop=w='iw/(1.04+0.08*0.5*(1+sin(t*0.55)))':h='ih/(1.04+0.08*0.5*(1+sin(t*0.55)))':x='(iw-ow)/2':y='(ih-oh)/2',scale=1080:1920[varm]`
    );
    lastV = 'varm';
  }

  const useAntiCopyrightSpeed = Boolean(tf?.enabled && tf.audioMicroShift);
  if (useAntiCopyrightSpeed) {
    filters.push(`[${lastV}]setpts=0.9708*PTS[vspd]`);
    lastV = 'vspd';
  }

  // 7. Audio Mix: Profanity Mute + Transformative Pitch/Speed Shift + Speech Clarity + -14 LUFS + SFX + -16dB Ducked BGM
  const voiceChainParts: string[] = [];
  if (Array.isArray(params.profanityIntervals) && params.profanityIntervals.length > 0) {
    for (const iv of params.profanityIntervals.slice(0, 12)) {
      const s = Math.max(0, Number(iv.startSec));
      const e = Math.max(s + 0.15, Number(iv.endSec));
      if (Number.isFinite(s) && Number.isFinite(e)) {
        voiceChainParts.push(`volume=0:enable='between(t,${s.toFixed(2)},${e.toFixed(2)})'`);
      }
    }
  }
  if (useAntiCopyrightSpeed) {
    // 1.025 * 1.005 = 1.030125 ≈ 1 / 0.9708 (matched to video setpts for zero lip-sync drift)
    voiceChainParts.push('asetrate=44100*1.025', 'aresample=44100', 'atempo=1.005');
  }
  if (tf?.enabled && tf.audioMasterBoost) {
    voiceChainParts.push(
      'highpass=f=110',
      'lowpass=f=8000',
      'equalizer=f=220:width_type=q:width=1.2:g=1.2',
      'equalizer=f=3200:width_type=q:width=1.4:g=2.5',
      'acompressor=threshold=-18dB:ratio=3:attack=15:release=120'
    );
  }
  if (params.settings.normalizeLufs || (tf?.enabled && tf.audioMasterBoost)) {
    voiceChainParts.push('loudnorm=I=-14:TP=-1.5:LRA=11');
  }
  if (voiceChainParts.length > 0) {
    filters.push(`[acut]${voiceChainParts.join(',')}[avoice]`);
  } else {
    filters.push(`[acut]acopy[avoice]`);
  }

  if (bgmInputIdx >= 0) {
    const pct = Math.max(5, Math.min(35, params.settings.bgmVolumePct ?? 11));
    const bgmGain = Number((pct / 70).toFixed(3)); // maps 11% -> ~0.157 (-16dB under speech)
    filters.push(`[avoice]asplit=2[av1][avsc]`);
    filters.push(
      `[${bgmInputIdx}:a]volume=${bgmGain}[abgm_raw];[abgm_raw][avsc]sidechaincompress=threshold=0.02:ratio=6:attack=25:release=320[abgm_ducked]`
    );
    filters.push(
      `[av1][1:a][abgm_ducked]amix=inputs=3:duration=first:dropout_transition=0:normalize=0[afinal]`
    );
  } else {
    filters.push(
      `[avoice][1:a]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[afinal]`
    );
  }

  const args = [
    ...inputArgs,
    '-filter_threads',
    '2',
    '-filter_complex_threads',
    '1',
    '-filter_complex',
    filters.join(';'),
    '-map',
    `[${lastV}]`,
    '-map',
    '[afinal]',
    '-map_metadata',
    '-1',
    '-metadata',
    `title=${params.hookHeadline.slice(0, 80)}`,
    '-metadata',
    `comment=${tf?.enabled ? 'Edited with transformative vertical framing, captions & audio mastering' : 'Studio Vertical Short'}`,
    '-c:v',
    'libx264',
    '-preset',
    'superfast',
    '-crf',
    '23',
    '-threads',
    '2',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    params.outputPath,
  ];

  await execFileAsync('ffmpeg', args, {
    timeout: 180000,
    maxBuffer: 20 * 1024 * 1024,
  });

  params.onProgress?.(95, 'در حال نهایی‌سازی فایل MP4 و پاک‌سازی فایل‌های موقت...');

  return {
    finalDurationSec: totalOutputSec,
    jumpCutsRemovedSec: removedSilenceSec,
    sfxCount: sfxEvents.length,
  };
}

export async function detectMobilePlayerCrop(
  inputPath: string,
  probe: ProbeResult
): Promise<CropBox> {
  const isPortrait = probe.height > probe.width;
  const sampleSec = Math.min(Math.max(1.0, probe.durationSec * 0.45), 10);

  if (isPortrait) {
    // Strip top 12% status bar & bottom 12% nav bar first so phone icons don't pollute cropdetect
    const offsetY = Math.floor(probe.height * 0.12) & ~1;
    const bandH = Math.floor(probe.height * 0.76) & ~1;
    try {
      const { stderr } = await execFileAsync(
        'ffmpeg',
        [
          '-ss',
          sampleSec.toFixed(2),
          '-t',
          '2.5',
          '-i',
          inputPath,
          '-vf',
          `crop=${probe.width}:${bandH}:0:${offsetY},cropdetect=24:2:0`,
          '-f',
          'null',
          '-',
        ],
        { timeout: 25000, maxBuffer: 10 * 1024 * 1024 }
      );
      return parseCropDetectBox(stderr, probe.width, probe.height, offsetY);
    } catch {
      return computeCentered16by9Crop(probe.width, probe.height);
    }
  }

  // Landscape phone or desktop recording
  try {
    const { stderr } = await execFileAsync(
      'ffmpeg',
      [
        '-ss',
        sampleSec.toFixed(2),
        '-t',
        '2.5',
        '-i',
        inputPath,
        '-vf',
        'cropdetect=24:2:0',
        '-f',
        'null',
        '-',
      ],
      { timeout: 25000, maxBuffer: 10 * 1024 * 1024 }
    );
    return parseCropDetectBox(stderr, probe.width, probe.height, 0);
  } catch {
    return computeCentered16by9Crop(probe.width, probe.height);
  }
}

export async function detectSyncSlateEndSec(
  inputPath: string,
  cropBox: CropBox,
  maxScanSec = 35
): Promise<number | null> {
  try {
    const { stderr } = await execFileAsync(
      'ffmpeg',
      [
        '-t',
        String(Math.min(maxScanSec, 45)),
        '-i',
        inputPath,
        '-vf',
        `crop=${cropBox.w}:${cropBox.h}:${cropBox.x}:${cropBox.y},fps=10,scale=16:9,signalstats,metadata=print`,
        '-an',
        '-f',
        'null',
        '-',
      ],
      { timeout: 30000, maxBuffer: 10 * 1024 * 1024 }
    );
    return detectEmeraldSlateTransitionFromLogs(stderr);
  } catch {
    return null;
  }
}

export async function extractAndCropClipSegment(
  inputPath: string,
  outputMp4Path: string,
  cropBox: CropBox,
  segStartSec: number,
  segDurationSec: number
): Promise<ProbeResult> {
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-ss',
      Math.max(0, segStartSec).toFixed(3),
      '-t',
      Math.max(3, segDurationSec).toFixed(3),
      '-i',
      inputPath,
      '-vf',
      `crop=${cropBox.w}:${cropBox.h}:${cropBox.x}:${cropBox.y},scale=trunc(iw/2)*2:trunc(ih/2)*2`,
      '-c:v',
      'libx264',
      '-preset',
      'superfast',
      '-crf',
      '21',
      '-threads',
      '2',
      '-pix_fmt',
      'yuv420p',
      '-r',
      '30',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-ar',
      '48000',
      '-movflags',
      '+faststart',
      outputMp4Path,
    ],
    { timeout: 90000, maxBuffer: 10 * 1024 * 1024 }
  );
  return probeMedia(outputMp4Path);
}

export async function extractKeyframesForFraming(
  sourcePath: string,
  startSec: number,
  endSec: number,
  outDir: string
): Promise<string[]> {
  fs.mkdirSync(outDir, { recursive: true });
  const span = Math.max(4, endSec - startSec);
  const sampleOffsets = [0.2, 0.5, 0.8].map((pct) =>
    Math.max(0, Number((startSec + span * pct).toFixed(2)))
  );
  const paths: string[] = [];
  for (let i = 0; i < sampleOffsets.length; i += 1) {
    const outPath = path.join(outDir, `frame_${i}.jpg`);
    try {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-ss',
          String(sampleOffsets[i]),
          '-i',
          sourcePath,
          '-frames:v',
          '1',
          '-vf',
          'scale=640:-2',
          '-threads',
          '2',
          outPath,
        ],
        { timeout: 15000 }
      );
      if (fs.existsSync(outPath)) {
        paths.push(outPath);
      }
    } catch {
      // Skip individual failed frame
    }
  }
  return paths;
}

