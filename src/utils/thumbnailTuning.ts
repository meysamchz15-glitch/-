import type { PromptTuningConfig } from '../shared/types';

export interface TuningPreset {
  id: 'viral_balanced' | 'max_controversy' | 'deep_advice';
  label: string;
  description: string;
  config: Omit<PromptTuningConfig, 'customInstructions' | 'targetClipCount'>;
}

export const DEFAULT_OPTIMIZED_TUNING: PromptTuningConfig = {
  hookWeight: 1.6,
  adviceWeight: 1.0,
  storyWeight: 1.25,
  controversyWeight: 1.5,
  viralControversyThreshold: 68,
  hookSensitivity: 75,
  customInstructions: '',
  targetClipCount: 5,
};

export const TUNING_PRESETS: TuningPreset[] = [
  {
    id: 'viral_balanced',
    label: 'بالانس وایرال (پیشنهادی)',
    description: 'قلاب قوی + تلنگر هوشمند + ریتم داستانی متعادل',
    config: {
      hookWeight: 1.6,
      adviceWeight: 1.0,
      storyWeight: 1.25,
      controversyWeight: 1.5,
      viralControversyThreshold: 68,
      hookSensitivity: 75,
    },
  },
  {
    id: 'max_controversy',
    label: 'حداکثر جنجال و قلاب',
    description: 'شکار جملات تیز، خلاف‌عرف و شوک ۳ ثانیه اول',
    config: {
      hookWeight: 2.0,
      adviceWeight: 0.7,
      storyWeight: 1.0,
      controversyWeight: 2.0,
      viralControversyThreshold: 55,
      hookSensitivity: 90,
    },
  },
  {
    id: 'deep_advice',
    label: 'تحلیلی و آموزشی',
    description: 'تاکید بر توصیه کاربردی، مثال واقعی و حفظ اعتبار',
    config: {
      hookWeight: 1.2,
      adviceWeight: 1.8,
      storyWeight: 1.4,
      controversyWeight: 0.9,
      viralControversyThreshold: 80,
      hookSensitivity: 60,
    },
  },
];

export function clampSensitivity(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(40, Math.min(98, Math.round(value)));
}

export interface ThumbnailPromptOptions {
  variant?: 'A' | 'B';
  customIdea?: string;
}

export function buildClickbaitThumbnailPrompt(
  clipTopic: string,
  hookTitleFa: string,
  options?: ThumbnailPromptOptions
): string {
  const safeTopic = (clipTopic || 'Persian business, finance, and mindset podcast').trim();
  const safeHook = (hookTitleFa || 'Viral money lesson').trim();
  const variant = options?.variant === 'B' ? 'B' : 'A';
  const customIdea = (options?.customIdea || '').trim().slice(0, 320);

  const lightingBlock =
    variant === 'B'
      ? 'LIGHTING & GRADING (VARIANT B - HIGH URGENCY CONTRAST): Bold high-energy studio contrast with electric warm amber (#F59E0B) key rim-light on one side and crisp cool cyan/crimson (#38BDF8 / #EF4444) backlight edge on the opposite side, dramatic micro-contrast, intense eye sparkle, energetic viral stop-scroll mood.'
      : 'LIGHTING & GRADING (VARIANT A - LUXURY AUTHORITY): Dramatic cinematic studio lighting with crisp emerald green (#10B981) and luxury warm gold (#FACC15) dual rim-lights tracing his shoulders and jawline, high contrast, ultra-sharp eyes and skin texture, subtle rim glow separating him from the background.';

  const backgroundBlock =
    variant === 'B'
      ? `BACKGROUND: Sleek dark slate studio atmosphere with subtle dramatic glow streaks, blurred financial warning signals, glowing red/amber market shift bokeh, and dynamic depth tailored to: "${safeTopic}".`
      : `BACKGROUND: Dark moody obsidian-emerald luxury finance studio background with softly blurred bokeh financial charts, glowing upward/downward candlestick hints, subtle gold wealth accents, and atmospheric depth matching the topic: "${safeTopic}".`;

  const compositionBlock =
    variant === 'B'
      ? 'COMPOSITION & SAFE ZONE: Slightly tighter dramatic close-up angle framing the speaker in the lower-middle to center-bottom area (eyes around y=56% to 66%) with dynamic energy, leaving clean unobstructed dark negative space across the upper-middle safe zone (y=20% to 42%) strictly reserved for bold Persian typography overlay.'
      : 'COMPOSITION & SAFE ZONE: Frame the speaker in the lower-middle to center-bottom area (eyes around y=55% to 65%) looking engagingly toward the viewer, leaving clean, unobstructed dark negative space across the upper-middle safe zone (y=22% to 42%) specifically reserved for bold Persian typography overlay.';

  const parts = [
    'Create an ultra-high-CTR vertical 9:16 YouTube Shorts thumbnail portrait photograph using the exact man from the reference image (Soheil Eghtesadi).',
    'STRICT IDENTITY PRESERVATION: Keep his exact facial structure, beard/hair, age, skin tone, and authentic emotional expression from the reference photo.',
    lightingBlock,
    backgroundBlock,
    compositionBlock,
    `EMOTIONAL TONE & ENERGY: Intense, insightful, stop-scrolling curiosity inspired by the hook theme "${safeHook}".`,
  ];

  if (customIdea) {
    parts.push(
      `CREATIVE DIRECTION FROM USER (apply strictly to mood, background props, colors, and atmosphere without altering facial identity and without drawing any text): "${customIdea}".`
    );
  }

  parts.push(
    'CRITICAL NEGATIVE RULES: Do NOT draw or render ANY text, letters, Persian words, English words, numbers, watermarks, logos, stickers, UI buttons, or borders anywhere in the image.'
  );

  return parts.join(' ');
}

export interface ThumbnailWordToken {
  text: string;
  color: '#FFFFFF' | '#FACC15' | '#10B981';
}

/**
 * Splits a Persian cover hook into bold lines and marks key punch words
 * in bright yellow (#FACC15) or emerald (#10B981) for high-CTR readability.
 */
export function buildThumbnailWordLines(
  hookTitleFa: string,
  maxCharsPerLine = 16,
  maxLines = 3
): ThumbnailWordToken[][] {
  const cleaned = String(hookTitleFa || 'نکته طلایی سهیل اقتصادی')
    .replace(/\s+/g, ' ')
    .trim();
  const rawWords = cleaned.split(' ').filter(Boolean);
  if (rawWords.length === 0) return [[{ text: 'نکته طلایی', color: '#FACC15' }]];

  const lines: string[][] = [];
  let current: string[] = [];
  let currentLen = 0;

  for (const w of rawWords) {
    const projected = current.length === 0 ? w.length : currentLen + 1 + w.length;
    if (current.length > 0 && projected > maxCharsPerLine && lines.length < maxLines - 1) {
      lines.push(current);
      current = [w];
      currentLen = w.length;
    } else {
      current.push(w);
      currentLen = projected;
    }
  }
  if (current.length > 0 && lines.length < maxLines) {
    lines.push(current);
  }

  const punchKeywords = [
    'پول',
    'درآمد',
    'دلار',
    'ثروت',
    'ورشکست',
    'خطر',
    'راز',
    'اشتباه',
    'فقیر',
    'ثروتمند',
    'طلا',
    'قمار',
    'ریسک',
    'صفر',
    'میلیارد',
    'میلیون',
    'هیچ',
    'نکن',
    'هرگز',
    'فقط',
    'حقیقت',
    'قانون',
    'برنده',
    'بازنده',
    'شوک',
  ];

  let yellowUsed = false;
  let emeraldUsed = false;

  return lines.map((lineWords, lineIdx) =>
    lineWords.map((word, wordIdx) => {
      const normalized = word.replace(/[!?؟،.:؛«»"]/g, '');
      const isDigit = /[0-9۰-۹]+/.test(normalized);
      const isKeyword = punchKeywords.some((kw) => normalized.includes(kw));

      let color: '#FFFFFF' | '#FACC15' | '#10B981' = '#FFFFFF';
      if ((isDigit || isKeyword) && !yellowUsed) {
        color = '#FACC15';
        yellowUsed = true;
      } else if ((isDigit || isKeyword) && !emeraldUsed) {
        color = '#10B981';
        emeraldUsed = true;
      } else if (lineIdx === 0 && wordIdx === lineWords.length - 1 && !yellowUsed && lineWords.length > 1) {
        color = '#FACC15';
        yellowUsed = true;
      } else if (lineIdx === lines.length - 1 && wordIdx === 0 && !emeraldUsed && lines.length > 1) {
        color = '#10B981';
        emeraldUsed = true;
      }

      return { text: word, color };
    })
  );
}
