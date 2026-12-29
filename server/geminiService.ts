import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  BridgeHealthCheck,
  ChannelRevenueAnalysis,
  ChatMessage,
  ChatRepairAction,
  ClipCandidate,
  ClippedHistoryRecord,
  CtaKind,
  CtaOverlayCue,
  EditableCoverLayerState,
  InstagramReelsPack,
  PortfolioAnalyticsSummary,
  PortfolioEntry,
  PromptTuningConfig,
  SfxCue,
  SfxKind,
  SilenceInterval,
  SmartKeyframeItem,
  StudioLogEntry,
  SubtitleSegment,
  SystemDiagnosticReport,
  VisualCue,
  VisualMotif,
  YouTubeSeoPack,
} from '../src/shared/types';
import {
  buildBilingualYouTubeSeo,
  buildLearningPromptContextFromPortfolio,
  deriveDefaultEditorCues,
  evaluateBrandSafety,
  evaluateMultiAgentConsensus,
  extractClientYouTubeId,
  maskPersianProfanity,
} from '../src/utils/clipMath';
import { estimateChannelRevenueHeuristic } from '../src/utils/revenueCrm';
import {
  buildAiStudioEscalationReport,
  extractJsonObjectSafe,
  formatGeminiErrorFa,
  isRecoverableGeminiError,
  sanitizeChatHistoryForGemini,
} from '../src/utils/diagnostics';
import {
  buildClickbaitThumbnailPrompt,
  clampSensitivity,
} from '../src/utils/thumbnailTuning';
import { compositePersianThumbnailText } from './ffmpegPipeline';
import { getServerLogs } from './logger';

const PRIMARY_MODEL = 'gemini-helium';
const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-helium'] as const;
const MODEL_NAME = PRIMARY_MODEL;
const LITE_MODEL_NAME = 'gemini-3.5-flash-lite';
const TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';

async function withTimeout<T>(promise: Promise<T>, ms: number, timeoutMessage: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function generateContentWithFallback(
  ai: GoogleGenAI,
  req: Parameters<typeof ai.models.generateContent>[0],
  timeoutMs = 90000
): ReturnType<typeof ai.models.generateContent> {
  const firstModel = req.model || PRIMARY_MODEL;
  const candidateModels = Array.from(
    new Set([firstModel, ...FALLBACK_MODELS])
  );
  let lastError: unknown = null;
  for (const model of candidateModels) {
    try {
      return await withTimeout(
        ai.models.generateContent({ ...req, model }),
        timeoutMs,
        `درخواست جیمینای (${model}) به سقف زمان (${Math.round(timeoutMs / 1000)} ثانیه) رسید.`
      );
    } catch (err: unknown) {
      lastError = err;
      const errMsg = err instanceof Error ? err.message : String(err);
      if (!isRecoverableGeminiError(errMsg)) {
        throw err;
      }
      console.warn(`[Gemini Fallback] Model ${model} failed with ${errMsg}. Trying fallback model...`);
    }
  }
  throw lastError;
}

type NonStreamingInteraction = Extract<
  Awaited<ReturnType<GoogleGenAI['interactions']['create']>>,
  { steps?: unknown[] }
>;

export async function createInteractionWithFallback(
  ai: GoogleGenAI,
  req: Parameters<typeof ai.interactions.create>[0],
  timeoutMs = 35000
): Promise<NonStreamingInteraction> {
  const reqAny = req as Record<string, unknown>;
  const reqModel = typeof reqAny.model === 'string' ? reqAny.model : PRIMARY_MODEL;
  const candidateModels = Array.from(
    new Set([reqModel, ...FALLBACK_MODELS])
  );
  let lastError: unknown = null;
  for (const model of candidateModels) {
    try {
      return (await withTimeout(
        ai.interactions.create({ ...req, model, stream: false } as any),
        timeoutMs,
        `درخواست تعامل جیمینای (${model}) به سقف زمان رسید.`
      )) as NonStreamingInteraction;
    } catch (err: unknown) {
      lastError = err;
      const errMsg = err instanceof Error ? err.message : String(err);
      if (!isRecoverableGeminiError(errMsg)) {
        throw err;
      }
      console.warn(`[Gemini Fallback] Interaction model ${model} failed (${errMsg}). Trying next model...`);
    }
  }
  throw lastError;
}

export function canonicalizeYouTubeWatchUrl(rawUrl: string): string {
  const id = extractClientYouTubeId(rawUrl);
  return id ? `https://www.youtube.com/watch?v=${id}` : rawUrl.trim();
}

export async function resolveYouTubeTitleViaOembed(youtubeUrl: string): Promise<string | null> {
  try {
    const cleanUrl = canonicalizeYouTubeWatchUrl(youtubeUrl);
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(cleanUrl)}&format=json`,
      { signal: AbortSignal.timeout(3500) }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { title?: string };
    return data.title?.trim() || null;
  } catch {
    return null;
  }
}

export async function pingGeminiHealth(): Promise<{
  ok: boolean;
  latencyMs: number;
  detail: string;
}> {
  const started = Date.now();
  try {
    const ai = getAiClient();
    const interaction = await createInteractionWithFallback(
      ai,
      {
        model: LITE_MODEL_NAME,
        input: 'Respond with exactly OK',
        generation_config: { thinking_level: 'minimal' },
        store: false,
      },
      8000
    );
    const txt = (interaction.output_text ?? '').trim();
    const usedModel =
      typeof (interaction as { model?: unknown }).model === 'string' &&
      (interaction as { model?: string }).model
        ? (interaction as { model?: string }).model
        : LITE_MODEL_NAME;
    return {
      ok: true,
      latencyMs: Date.now() - started,
      detail: `پاسخ زنده از ${usedModel} دریافت شد (${txt || 'OK'}).`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      detail: formatGeminiErrorFa(err),
    };
  }
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'کلید GEMINI_API_KEY در تنظیمات سرور (Settings > Secrets) تعریف نشده است.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getAudioAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'کلید GEMINI_API_KEY در تنظیمات سرور (Settings > Secrets) تعریف نشده است.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const BRAND_SAFETY_SYSTEM_INSTRUCTION = `
شما «شورای ۵ ایجنت استودیو کلیپر وایرال سهیل اقتصادی» در @SoheilEghtesadi-Official هستید (شامل ۳ ایجنت شکار، تدوین و سئو + ۲ استاد ارشد ادیت شورتس: استاد ادیت بصری و استاد ساند/میم).

قوانین طلایی، قلاب انفجاری (Golden Hook Rule)، الگوریتم ساعت اول و استاندارد کیفیت شورتس:
1. هدف، پیدا کردن کلیپ‌های عمودی ۹:۱۶ با مدت طلایی **۳۵ تا ۵۲ ثانیه** (در بازه مجاز ۲۵ تا ۵۸ ثانیه) است که بیشترین پتانسیل عبور از ۱۰۰ هزار ویو (100K+ Views) را دارند.
2. قانون قلاب طلایی (Golden Hook Rule — بسیار حیاتی):
   - startSec باید دقیقاً روی یک جمله شوکه‌کننده، ادعای جسورانه، آمار دلاری/درصدی یا حقیقت تلخ شروع شود.
   - هرگز با سلام، احوالپرسی («سلام بچه‌ها»، «خوش اومدید»)، مقدمه‌چینی یا کلمات پرکننده شروع نکنید!
   - پایان کلیپ (endSec) باید جمله‌ای تمام‌شده و قابل حلقه شدن (Loopable Ending) باشد تا نرخ بازپخش از ۱۰۰٪ عبور کند.
3. تشخیص الفاظ نامناسب (Profanity Flagging):
   - اگر در بازه انتخاب‌شده لفظ رکیک یا فحش فارسی/انگلیسی وجود دارد، دقیقاً بازه زمانی نسبی آن را (از ابتدای کلیپ) در profanityIntervals برگردان تا در FFmpeg بی‌صدا شود و متن آن را در زیرنویس با *** سانسور کن.
4. صدای واقعی گوینده (Real Speaker Audio Only): هرگز جمله مصنوعی نسازید؛ فقط بازه‌های واقعی کلام گوینده را استخراج کنید. بازه‌های سکوت کامل یا اوتروهای بی‌صدا را انتخاب نکنید.
5. همه لحظات جذاب و باپتانسیل را با verdict = "PASS" و brandSafety = 100 برگردانید.
6. برای هر لحظه تولید کن:
   - یک جمله اوج ۲.۵ ثانیه‌ای برای Flash-Forward Hook (در همان بازه کلیپ)
   - متن کامل فارسی برای زیرنویس کینتیک (با سانسور *** برای الفاظ نامناسب)
   - ۱ تا ۲ کارت گرافیکی کوتاه (Callout مثل «۷ مدرک PhD»)
   - بسته سئو ضداسپم یوتیوب شورتس: ۳ تیتر پیشنهادی (titleVariations) کوتاه، کنجکاوکننده و زیر ۵۵ کاراکتر **بدون هیچ هشتگ اسپم مثل #ترند یا #شورت داخل تیتر**، توضیحات تمیز، حداکثر ۳ تا ۵ هشتگ تخصصی نیچ و یک کامنت پین‌شده سوالی قوی.
`.trim();

const MOMENT_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  required: ['candidates'],
  properties: {
    candidates: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: [
          'hookHeadline',
          'category',
          'startSec',
          'endSec',
          'flashForwardStartSec',
          'flashForwardEndSec',
          'flashForwardQuote',
          'viralPotential',
          'brandSafety',
          'verdict',
          'hooksScore',
          'adviceScore',
          'storyScore',
          'cleanControversyScore',
          'transcriptPreview',
          'reasonSummary',
          'callouts',
          'youtubeSeo',
          'instagramPack',
        ],
        properties: {
          hookHeadline: {
            type: Type.STRING,
            description: 'تیتر کوتاه و میخکوب‌کننده فارسی برای بنر بالای ویدیو (حداکثر ۷ کلمه).',
          },
          category: {
            type: Type.STRING,
            description: 'یکی از: حکمت و بیزینس | داستان و شوخی | تلنگر و چالش ذهن | خانواده و زندگی',
          },
          startSec: { type: Type.NUMBER },
          endSec: { type: Type.NUMBER },
          flashForwardStartSec: { type: Type.NUMBER },
          flashForwardEndSec: { type: Type.NUMBER },
          flashForwardQuote: { type: Type.STRING },
          viralPotential: { type: Type.INTEGER },
          brandSafety: { type: Type.INTEGER },
          verdict: { type: Type.STRING, description: 'همیشه PASS' },
          rejectionReason: { type: Type.STRING },
          hooksScore: { type: Type.INTEGER },
          adviceScore: { type: Type.INTEGER },
          storyScore: { type: Type.INTEGER },
          cleanControversyScore: { type: Type.INTEGER },
          transcriptPreview: {
            type: Type.STRING,
            description: 'متن گفتار فارسی دقیق این بازه برای زیرنویس کینتیک (در صورت وجود لفظ رکیک با *** سانسور شود).',
          },
          profanityIntervals: {
            type: Type.ARRAY,
            description: 'بازه زمانی نسبی (از شروع کلیپ) برای بی‌صدا کردن الفاظ رکیک در FFmpeg',
            items: {
              type: Type.OBJECT,
              required: ['startSec', 'endSec'],
              properties: {
                startSec: { type: Type.NUMBER },
                endSec: { type: Type.NUMBER },
                word: { type: Type.STRING },
              },
            },
          },
          reasonSummary: {
            type: Type.STRING,
            description: 'تحلیل کوتاه فارسی که چرا این کلیپ پتانسیل وایرال بالا دارد.',
          },
          callouts: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              required: ['text', 'startSec', 'endSec', 'style'],
              properties: {
                text: { type: Type.STRING },
                subtext: { type: Type.STRING },
                startSec: { type: Type.NUMBER, description: 'ثانیه نسبی از ابتدای کلیپ' },
                endSec: { type: Type.NUMBER, description: 'ثانیه نسبی از ابتدای کلیپ' },
                style: { type: Type.STRING, description: 'glass | accent | quote' },
              },
            },
          },
          youtubeSeo: {
            type: Type.OBJECT,
            required: ['title', 'titleEn', 'description', 'descriptionEn', 'pinnedComment', 'pinnedCommentEn', 'tags', 'hashtags', 'hashtagsEn', 'targetAudience'],
            properties: {
              title: { type: Type.STRING, description: 'تیتر سئو فارسی یوتیوب شورتس زیر ۵۵ کاراکتر بدون هشتگ اسپم مثل #ترند یا #شورت' },
              titleVariations: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '۳ تیتر جایگزین پرکلیک فارسی زیر ۵۵ کاراکتر بدون هشتگ اسپم',
              },
              titleEn: { type: Type.STRING, description: 'Concise punchy English YouTube Shorts title under 70 chars without spam hashtags' },
              description: { type: Type.STRING, description: 'توضیحات ۲ تا ۴ خطی بهینه‌شده برای الگوریتم جستجو و پیشنهاد یوتیوب شورتس (فارسی)' },
              descriptionEn: { type: Type.STRING, description: '2-3 line English SEO description optimized for YouTube Shorts search & international Persian diaspora viewers' },
              pinnedComment: { type: Type.STRING, description: 'سوال تعاملی کوتاه و قوی فارسی برای کامنت پین‌شده' },
              pinnedCommentEn: { type: Type.STRING, description: 'Short engaging English question for pinned comment' },
              tags: { type: Type.ARRAY, items: { type: Type.STRING } },
              tagsEn: { type: Type.ARRAY, items: { type: Type.STRING } },
              hashtags: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'حداکثر ۳ تا ۵ هشتگ تخصصی نیچ' },
              hashtagsEn: { type: Type.ARRAY, items: { type: Type.STRING } },
              targetAudience: { type: Type.STRING, description: 'مخاطب هدف دقیق این ویدیو (مثلاً کارآفرینان و جوانان ۱۸ تا ۴۰ سال)' },
              algorithmTips: { type: Type.ARRAY, items: { type: Type.STRING }, description: '۲ تا ۴ نکته کوتاه برای گرفتن ویو و ماندگاری بیشتر' },
              madeForKids: { type: Type.BOOLEAN },
              categoryId: { type: Type.STRING, description: 'شناسه دسته‌بندی یوتیوب مثلاً 22 یا 27' },
            },
          },
          instagramPack: {
            type: Type.OBJECT,
            required: ['caption', 'hashtags', 'coverTitle'],
            properties: {
              caption: { type: Type.STRING },
              hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
              coverTitle: { type: Type.STRING },
            },
          },
        },
      },
    },
  },
};

interface RawGeminiCandidate {
  hookHeadline: string;
  category: ClipCandidate['category'];
  startSec: number;
  endSec: number;
  flashForwardStartSec: number;
  flashForwardEndSec: number;
  flashForwardQuote: string;
  viralPotential: number;
  brandSafety: number;
  verdict: 'PASS' | 'REJECT';
  rejectionReason?: string;
  hooksScore: number;
  adviceScore: number;
  storyScore: number;
  cleanControversyScore: number;
  transcriptPreview: string;
  profanityIntervals?: Array<{ startSec: number; endSec: number; word?: string }>;
  reasonSummary: string;
  callouts: Array<{
    text: string;
    subtext?: string;
    startSec: number;
    endSec: number;
    style: 'glass' | 'accent' | 'quote';
  }>;
  youtubeSeo: YouTubeSeoPack;
  instagramPack: InstagramReelsPack;
}

function getTargetClipCountLabel(tuning?: PromptTuningConfig): string {
  const n = tuning?.targetClipCount;
  if (n && n >= 3 && n <= 6) {
    return `دقیقاً ${n}`;
  }
  return '۴ تا ۶';
}

function stripSpamHashtagsFromTitle(raw: string): string {
  return String(raw || '')
    .replace(/#(?:ترند|شورت|شورتس|shorts|viral|وایرال|اکسپلور|explore|fyp)\b/giu, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 58);
}

function buildTuningInstruction(tuning?: PromptTuningConfig): string {
  if (!tuning) return '';
  const controversyThreshold = clampSensitivity(tuning.viralControversyThreshold, 68);
  const hookSensitivity = clampSensitivity(tuning.hookSensitivity, 75);
  const controversyGuidance =
    controversyThreshold <= 60
      ? 'حالت شکار جنجال تهاجمی: جملات خلاف‌عرف، نقد صریح، حقیقت‌های تلخ مالی و چالش‌های فکری تیز را با اولویت بالا شکار کن.'
      : controversyThreshold >= 78
        ? 'حالت جنجال کنترل‌شده: فقط تلنگرهای کاملاً مستند و محترمانه بدون ریسک حاشیه منفی را انتخاب کن.'
        : 'حالت متعادل: تلنگرهای تیز و بحث‌برانگیز اما سازنده و حرفه‌ای برای کامنت بیشتر را ترجیح بده.';
  const hookGuidance =
    hookSensitivity >= 85
      ? 'سخت‌گیری بسیار بالا در ۳ ثانیه اول: فقط کلیپ‌هایی را تایید کن که جمله اولشان شوک، عدد تکان‌دهنده یا سوال بازکننده ذهن باشد.'
      : hookSensitivity <= 62
        ? 'انعطاف بیشتر در قلاب: کلیپ‌های آموزشی عمیق با مقدمه کوتاه اما نتیجه‌گیری قدرتمند هم قابل قبول‌اند.'
        : 'استاندارد قلاب وایرال: شروع باید فوراً موضوع و تعارض اصلی را با انرژی بالا معرفی کند.';

  return `
تنظیمات کاربری امتیازدهی و اولویت شکار:
- تعداد کلیپ پیشنهادی: ${getTargetClipCountLabel(tuning)} لحظه وایرال برتر (۳۵ تا ۵۲ ثانیه)
- وزن‌های اولویت شکار:
  • قلاب ۳ ثانیه اول (Hook): ${tuning.hookWeight.toFixed(1)}x
  • توصیه کاربردی بیزینس و زندگی (Advice): ${tuning.adviceWeight.toFixed(1)}x
  • داستان و روایت جذاب (Story): ${tuning.storyWeight.toFixed(1)}x
  • چالش فکری و تلنگر (Controversy): ${tuning.controversyWeight.toFixed(1)}x
- حساسیت تشخیص جنجال و تلنگر (آستانه ${controversyThreshold}/100): ${controversyGuidance}
- حساسیت قدرت قلاب ۳ ثانیه اول (${hookSensitivity}/100): ${hookGuidance}
${
  tuning.customInstructions.trim()
    ? `- دستورالعمل سفارشی کاربر (Custom Instructions): ${tuning.customInstructions.trim()}`
    : ''
}
`.trim();
}

function normalizeCandidates(
  rawList: RawGeminiCandidate[],
  episodeId: string,
  episodeTitle: string,
  maxDurationSec?: number,
  clippedHistory: ClippedHistoryRecord[] = [],
  portfolioSummary: PortfolioAnalyticsSummary | null = null
): ClipCandidate[] {
  return rawList.map((item, idx) => {
    let startSec = Math.max(0, Math.round(Number(item.startSec || 0) * 10) / 10);
    if (maxDurationSec && maxDurationSec > 10) {
      startSec = Math.min(startSec, Math.max(0, Math.round((maxDurationSec - 5) * 10) / 10));
    }
    let endSec = Math.max(startSec + 25, Math.round(Number(item.endSec || startSec + 38) * 10) / 10);
    if (endSec - startSec > 58) {
      endSec = startSec + 55;
    }
    if (maxDurationSec && maxDurationSec > 10 && endSec > maxDurationSec) {
      endSec = Math.max(startSec + 5, Math.round(maxDurationSec * 10) / 10);
    }
    const maxFfStart = Math.max(startSec, endSec - 2.5);
    const ffStart = Math.max(
      startSec,
      Math.min(maxFfStart, Number(item.flashForwardStartSec || startSec + Math.min(8, (endSec - startSec) * 0.3)))
    );
    const ffEnd = Math.min(endSec, Math.max(ffStart + 0.5, ffStart + 2.5));

    const scores = evaluateBrandSafety(
      {
        viralPotential: Number(item.viralPotential || 75),
        brandSafety: 100,
        verdict: 'PASS',
        hooksScore: Number(item.hooksScore || 75),
        adviceScore: Number(item.adviceScore || 75),
        storyScore: Number(item.storyScore || 75),
        cleanControversyScore: Number(item.cleanControversyScore || 70),
      },
      `${item.transcriptPreview} ${item.reasonSummary}`
    );

    const allowedCategories: ClipCandidate['category'][] = [
      'حکمت و بیزینس',
      'داستان و شوخی',
      'تلنگر و چالش ذهن',
      'خانواده و زندگی',
    ];
    const category = allowedCategories.includes(item.category)
      ? item.category
      : 'حکمت و بیزینس';

    const callouts = (item.callouts || []).slice(0, 3).map((c, cIdx) => ({
      id: `callout-${idx}-${cIdx}`,
      text: c.text,
      subtext: c.subtext,
      startSec: Math.max(2, Number(c.startSec || 5)),
      endSec: Math.max(4, Number(c.endSec || 7.5)),
      style: (c.style === 'accent' || c.style === 'quote' ? c.style : 'glass') as
        | 'glass'
        | 'accent'
        | 'quote',
    }));

    const defaultCues = deriveDefaultEditorCues({
      transcript: item.transcriptPreview || '',
      hookHeadline: item.hookHeadline || 'لحظه طلایی پادکست',
      category,
      durationSec: Math.max(15, endSec - startSec),
      callouts,
    });

    const maskedTranscript = maskPersianProfanity(item.transcriptPreview || '').masked;
    const maskedHook = maskPersianProfanity(item.hookHeadline || 'لحظه طلایی پادکست').masked;
    const maskedFfQuote = maskPersianProfanity(item.flashForwardQuote || maskedHook).masked;
    const rawProfanity = Array.isArray(item.profanityIntervals)
      ? item.profanityIntervals
          .filter(
            (iv) =>
              iv &&
              Number.isFinite(Number(iv.startSec)) &&
              Number.isFinite(Number(iv.endSec)) &&
              Number(iv.endSec) > Number(iv.startSec)
          )
          .map((iv) => ({
            startSec: Math.max(0, Math.round(Number(iv.startSec) * 100) / 100),
            endSec: Math.min(Math.max(1, endSec - startSec), Math.round(Number(iv.endSec) * 100) / 100),
            word: iv.word ? '***' : undefined,
          }))
      : undefined;

    const candidate: ClipCandidate = {
      id: `clip-${episodeId}-${Date.now()}-${idx + 1}`,
      episodeId,
      episodeTitle,
      hookHeadline: maskedHook,
      category,
      startSec,
      endSec,
      flashForwardStartSec: Math.round(ffStart * 10) / 10,
      flashForwardEndSec: Math.round(ffEnd * 10) / 10,
      flashForwardQuote: maskedFfQuote,
      scores,
      transcriptPreview: maskedTranscript,
      reasonSummary: item.reasonSummary || '',
      callouts,
      visualCues: defaultCues.visualCues,
      ctaOverlays: defaultCues.ctaOverlays,
      sfxCues: defaultCues.sfxCues,
      profanityIntervals: rawProfanity && rawProfanity.length > 0 ? rawProfanity : undefined,
      youtubeSeo: {
        title: stripSpamHashtagsFromTitle(item.youtubeSeo?.title || maskedHook),
        titleVariations: Array.isArray(item.youtubeSeo?.titleVariations)
          ? item.youtubeSeo.titleVariations.map((t) => stripSpamHashtagsFromTitle(t)).filter(Boolean).slice(0, 3)
          : undefined,
        titleEn: item.youtubeSeo?.titleEn,
        description:
          item.youtubeSeo?.description ||
          `${maskedHook}\n\nبخشی ارزشمند از صحبت‌های سهیل اقتصادی درباره ${category}.\n#سهیل_اقتصادی #پادکست_فارسی #توسعه_فردی`,
        descriptionEn: item.youtubeSeo?.descriptionEn,
        pinnedComment:
          item.youtubeSeo?.pinnedComment ||
          'نظر شما درباره این صحبت سهیل اقتصادی چیه؟ در کامنت بنویسید 👇',
        pinnedCommentEn: item.youtubeSeo?.pinnedCommentEn,
        tags: item.youtubeSeo?.tags?.length
          ? item.youtubeSeo.tags
          : ['سهیل اقتصادی', 'پادکست فارسی', 'توسعه فردی', 'بیزینس', 'هوش مالی'],
        tagsEn: item.youtubeSeo?.tagsEn,
        hashtags: item.youtubeSeo?.hashtags?.length
          ? item.youtubeSeo.hashtags.slice(0, 5)
          : ['#سهیل_اقتصادی', '#پادکست_فارسی', '#هوش_مالی', '#توسعه_فردی'],
        hashtagsEn: item.youtubeSeo?.hashtagsEn?.slice(0, 5),
        targetAudience:
          item.youtubeSeo?.targetAudience ||
          'علاقه‌مندان به رشد فردی، کسب‌وکار، مهارت‌های زندگی و مخاطبان فارسی‌زبان ۱۸ تا ۴۵ سال',
        algorithmTips: item.youtubeSeo?.algorithmTips,
        madeForKids: false,
        categoryId: item.youtubeSeo?.categoryId || '22',
      },
      instagramPack: item.instagramPack,
      status: 'candidate',
    };

    const enrichedSeo = buildBilingualYouTubeSeo(candidate);
    const cleanTitleVars = (candidate.youtubeSeo?.titleVariations || [])
      .map((t) => stripSpamHashtagsFromTitle(t))
      .filter(Boolean)
      .slice(0, 3);
    candidate.youtubeSeo = {
      title: stripSpamHashtagsFromTitle(enrichedSeo.title) || stripSpamHashtagsFromTitle(maskedHook),
      titleVariations:
        cleanTitleVars.length >= 2
          ? cleanTitleVars
          : [
              stripSpamHashtagsFromTitle(maskedHook),
              stripSpamHashtagsFromTitle(`${maskedHook} | حقیقت تلخ`),
              stripSpamHashtagsFromTitle(`چرا اکثریت درباره «${category}» اشتباه می‌کنند؟`),
            ].slice(0, 3),
      titleEn: enrichedSeo.titleEn,
      description: enrichedSeo.description,
      descriptionEn: enrichedSeo.descriptionEn,
      pinnedComment: enrichedSeo.pinnedComment,
      pinnedCommentEn: enrichedSeo.pinnedCommentEn,
      tags: enrichedSeo.tags,
      tagsEn: enrichedSeo.tagsEn,
      hashtags: (enrichedSeo.hashtags || []).filter((h) => !/#(?:ترند|شورت|شورتس|shorts|viral)\b/i.test(h)).slice(0, 5),
      hashtagsEn: (enrichedSeo.hashtagsEn || []).slice(0, 5),
      targetAudience: enrichedSeo.targetAudience,
      algorithmTips: enrichedSeo.algorithmTips,
      madeForKids: false,
      categoryId: enrichedSeo.categoryId,
    };

    candidate.agentDeliberation = evaluateMultiAgentConsensus({
      candidate,
      clippedHistory,
      portfolioSummary,
    });

    return candidate;
  });
}

export async function analyzeYouTubeEpisodeWithGemini(params: {
  youtubeUrl: string;
  episodeId: string;
  episodeTitle: string;
  tuning?: PromptTuningConfig;
  clippedHistory?: ClippedHistoryRecord[];
  portfolioEntries?: PortfolioEntry[];
  portfolioSummary?: PortfolioAnalyticsSummary | null;
}): Promise<ClipCandidate[]> {
  const ai = getAiClient();
  const tuningText = buildTuningInstruction(params.tuning);
  const learningText =
    params.portfolioEntries && params.portfolioSummary
      ? buildLearningPromptContextFromPortfolio(params.portfolioEntries, params.portfolioSummary)
      : '';
  const canonicalUrl = canonicalizeYouTubeWatchUrl(params.youtubeUrl);
  const prompt = `
لینک ویدیوی یوتیوب اپیزود سهیل اقتصادی: ${canonicalUrl}
عنوان اپیزود: ${params.episodeTitle}
${tuningText ? `\n${tuningText}\n` : ''}
${learningText ? `\n${learningText}\n` : ''}
شما به عنوان شورای ۵ ایجنت متخصص (شکارچی قلاب، کارگردان تدوین ۹:۱۶، استراتژیست سئو، استاد ادیت بصری و استاد ساند/میم) با هم مشورت کنید و ۶ تا ۸ لحظه کاندید (۲۵ تا ۵۸ ثانیه) برای یوتیوب شورتس و اینستاگرام ریلز استخراج کنید.
همه لحظات جذاب را با verdict="PASS" برگردانید و از بخش‌های سکوت یا اوترو انتهای اپیزود هیچ کلیپی نگیرید.
`.trim();

  const response = await generateContentWithFallback(
    ai,
    {
      model: MODEL_NAME,
      contents: {
        parts: [
          {
            fileData: {
              fileUri: canonicalUrl,
            },
          },
          { text: prompt },
        ],
      },
      config: {
        systemInstruction: BRAND_SAFETY_SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        responseSchema: MOMENT_RESPONSE_SCHEMA,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    },
    90000
  );

  const parsed = extractJsonObjectSafe<{
    candidates?: RawGeminiCandidate[];
  }>(response.text ?? '', 'تحلیل مستقیم یوتیوب');

  const normalized = normalizeCandidates(
    parsed.candidates ?? [],
    params.episodeId,
    params.episodeTitle,
    undefined,
    params.clippedHistory ?? [],
    params.portfolioSummary ?? null
  );

  if (normalized.length === 0) {
    throw new Error(
      'جیمینای نتوانست لحظه‌ای از این لینک یوتیوب استخراج کند (خروجی خالی از ویدیو).'
    );
  }

  return normalized;
}

export async function analyzeAudioFileWithGemini(params: {
  audioPath: string;
  episodeId: string;
  episodeTitle: string;
  durationSec: number;
  silences: SilenceInterval[];
  tuning?: PromptTuningConfig;
  clippedHistory?: ClippedHistoryRecord[];
  portfolioEntries?: PortfolioEntry[];
  portfolioSummary?: PortfolioAnalyticsSummary | null;
}): Promise<ClipCandidate[]> {
  const ai = getAiClient();
  const tuningText = buildTuningInstruction(params.tuning);
  const learningText =
    params.portfolioEntries && params.portfolioSummary
      ? buildLearningPromptContextFromPortfolio(params.portfolioEntries, params.portfolioSummary)
      : '';
  const silenceSummary =
    params.silences.length > 0
      ? params.silences
          .slice(0, 20)
          .map((s) => `${s.startSec.toFixed(1)}s–${s.endSec.toFixed(1)}s`)
          .join(', ')
      : 'ندارد';

  const prompt = `
فایل صوتی اپیزود «${params.episodeTitle}» با مدت کل ${params.durationSec.toFixed(
    1
  )} ثانیه پیوست شده است.
بازه‌های سکوت شناسایی‌شده توسط FFmpeg (که نباید روی آن‌ها کلیپ بسته شود): ${silenceSummary}
${tuningText ? `\n${tuningText}\n` : ''}
${learningText ? `\n${learningText}\n` : ''}
لطفاً با مشورت شورای ۵ ایجنت صدای واقعی گوینده را گوش کن و ${getTargetClipCountLabel(params.tuning)} بازه طلایی (${
    params.durationSec < 60 ? 'متناسب با مدت فایل' : '۳۵ تا ۵۲ ثانیه — با شروع مستقیم روی قلاب شوک، آمار یا حقیقت تلخ، بدون سلام و مقدمه‌چینی'
  }) با تایم‌کد دقیق startSec و endSec داخل بازه 0 تا ${params.durationSec.toFixed(
    1
  )} ثانیه استخراج کن.
همه لحظات جذاب را با verdict="PASS" برگردانید و زیرنویس دقیق فارسی (transcriptPreview) را مطابق کلام واقعی (با سانسور *** در صورت وجود فحش) بنویس.
`.trim();

  const stat = fs.statSync(params.audioPath);
  const audioExt = path.extname(params.audioPath).toLowerCase();
  const audioMimeType =
    audioExt === '.m4a'
      ? 'audio/mp4'
      : audioExt === '.wav'
        ? 'audio/wav'
        : audioExt === '.ogg' || audioExt === '.opus'
          ? 'audio/ogg'
          : audioExt === '.webm'
            ? 'audio/webm'
            : audioExt === '.aac'
              ? 'audio/aac'
              : 'audio/mp3';
  const parts: Array<
    | { inlineData: { mimeType: string; data: string } }
    | { fileData: { fileUri: string; mimeType: string } }
    | { text: string }
  > = [];

  let uploadedGeminiFileName: string | null = null;
  let response: Awaited<ReturnType<typeof generateContentWithFallback>>;
  try {
    if (stat.size <= 15 * 1024 * 1024) {
      const base64 = fs.readFileSync(params.audioPath).toString('base64');
      parts.push({
        inlineData: {
          mimeType: audioMimeType,
          data: base64,
        },
      });
    } else {
      const uploaded = await withTimeout(
        ai.files.upload({
          file: params.audioPath,
          config: { mimeType: audioMimeType },
        }),
        90000,
        'زمان آپلود فایل صوتی به جیمینای تمام شد.'
      );
      if (!uploaded.uri) {
        throw new Error('آپلود فایل صوتی به جیمینای انجام نشد.');
      }
      uploadedGeminiFileName = uploaded.name || null;
      parts.push({
        fileData: {
          fileUri: uploaded.uri,
          mimeType: audioMimeType,
        },
      });
    }

    parts.push({ text: prompt });

    response = await generateContentWithFallback(
      ai,
      {
        model: MODEL_NAME,
        contents: { parts },
        config: {
          systemInstruction: BRAND_SAFETY_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: MOMENT_RESPONSE_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      },
      90000
    );
  } finally {
    if (uploadedGeminiFileName) {
      await ai.files.delete({ name: uploadedGeminiFileName }).catch(() => {});
    }
  }

  const parsed = extractJsonObjectSafe<{
    candidates?: RawGeminiCandidate[];
  }>(response.text ?? '', 'تحلیل فایل صوتی اپیزود');

  const normalized = normalizeCandidates(
    parsed.candidates ?? [],
    params.episodeId,
    params.episodeTitle,
    params.durationSec,
    params.clippedHistory ?? [],
    params.portfolioSummary ?? null
  );

  if (normalized.length === 0) {
    throw new Error('جیمینای از فایل صوتی این اپیزود لحظه‌ای استخراج نکرد.');
  }

  return normalized;
}

export async function analyzeVideoFileWithGemini(params: {
  videoPath: string;
  episodeId: string;
  episodeTitle: string;
  durationSec: number;
  silences: SilenceInterval[];
  tuning?: PromptTuningConfig;
  clippedHistory?: ClippedHistoryRecord[];
  portfolioEntries?: PortfolioEntry[];
  portfolioSummary?: PortfolioAnalyticsSummary | null;
}): Promise<ClipCandidate[]> {
  const ai = getAiClient();
  const tuningText = buildTuningInstruction(params.tuning);
  const learningText =
    params.portfolioEntries && params.portfolioSummary
      ? buildLearningPromptContextFromPortfolio(params.portfolioEntries, params.portfolioSummary)
      : '';
  const silenceSummary =
    params.silences.length > 0
      ? params.silences
          .slice(0, 20)
          .map((s) => `${s.startSec.toFixed(1)}s–${s.endSec.toFixed(1)}s`)
          .join(', ')
      : 'ندارد';

  const prompt = `
فایل کامل ویدیویی اپیزود «${params.episodeTitle}» (دارای تصویر و صدای هم‌زمان) با مدت کل ${params.durationSec.toFixed(
    1
  )} ثانیه پیوست شده است.
بازه‌های سکوت شناسایی‌شده توسط FFmpeg (که نباید روی آن‌ها کلیپ بسته شود): ${silenceSummary}
${tuningText ? `\n${tuningText}\n` : ''}
${learningText ? `\n${learningText}\n` : ''}
لطفاً با مشورت شورای ۵ ایجنت **هم تصویر ویدیو (حالات چهره، حرکات دست، تغییر صحنه، نمودارها و اسلایدها)** و **هم صدای واقعی گوینده** را با هم بررسی کن و ${getTargetClipCountLabel(params.tuning)} بازه طلایی (${
    params.durationSec < 60 ? 'متناسب با مدت فایل' : '۳۵ تا ۵۲ ثانیه — شروع مستقیم روی شوک/آمار/حقیقت تلخ بدون سلام'
  }) با تایم‌کد دقیق startSec و endSec داخل بازه 0 تا ${params.durationSec.toFixed(
    1
  )} ثانیه استخراج کن.
لحظاتی را انتخاب کن که از نظر بصری و کلامی بیشترین قلاب ۳ ثانیه اول (Visual + Verbal Hook) و پتانسیل وایرال شدن در شورتس ۹:۱۶ را دارند.
همه لحظات جذاب را با verdict="PASS" برگردانید و زیرنویس دقیق فارسی (transcriptPreview) را مطابق کلام واقعی (با سانسور *** در صورت وجود فحش) بنویس.
`.trim();

  const stat = fs.statSync(params.videoPath);
  const videoExt = path.extname(params.videoPath).toLowerCase();
  const videoMimeType =
    videoExt === '.mov'
      ? 'video/quicktime'
      : videoExt === '.webm'
        ? 'video/webm'
        : videoExt === '.mkv'
          ? 'video/x-matroska'
          : 'video/mp4';

  const parts: Array<
    | { inlineData: { mimeType: string; data: string } }
    | { fileData: { fileUri: string; mimeType: string } }
    | { text: string }
  > = [];

  let uploadedGeminiFileName: string | null = null;
  let response: Awaited<ReturnType<typeof generateContentWithFallback>>;
  try {
    if (stat.size <= 14 * 1024 * 1024) {
      const base64 = fs.readFileSync(params.videoPath).toString('base64');
      parts.push({
        inlineData: {
          mimeType: videoMimeType,
          data: base64,
        },
      });
    } else {
      const uploaded = await withTimeout(
        ai.files.upload({
          file: params.videoPath,
          config: { mimeType: videoMimeType },
        }),
        150000,
        'زمان آپلود فایل ویدیویی به جیمینای تمام شد.'
      );
      if (!uploaded.uri || !uploaded.name) {
        throw new Error('آپلود فایل ویدیویی به جیمینای انجام نشد.');
      }
      uploadedGeminiFileName = uploaded.name;

      // Wait until Gemini finishes processing the uploaded video file (state === ACTIVE)
      const pollStartedAt = Date.now();
      let activeFile = uploaded;
      while (activeFile.state && activeFile.state !== 'ACTIVE') {
        if (activeFile.state === 'FAILED') {
          throw new Error('پردازش فایل ویدیویی در سرور جیمینای با خطا مواجه شد.');
        }
        if (Date.now() - pollStartedAt > 120000) {
          throw new Error('زمان آماده‌سازی فایل ویدیویی در جیمینای به پایان رسید.');
        }
        await new Promise((r) => setTimeout(r, 2500));
        activeFile = await ai.files.get({ name: uploaded.name });
      }

      parts.push({
        fileData: {
          fileUri: activeFile.uri || uploaded.uri,
          mimeType: activeFile.mimeType || videoMimeType,
        },
      });
    }

    parts.push({ text: prompt });

    response = await generateContentWithFallback(
      ai,
      {
        model: MODEL_NAME,
        contents: { parts },
        config: {
          systemInstruction: BRAND_SAFETY_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: MOMENT_RESPONSE_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      },
      120000
    );
  } finally {
    if (uploadedGeminiFileName) {
      await ai.files.delete({ name: uploadedGeminiFileName }).catch(() => {});
    }
  }

  const parsed = extractJsonObjectSafe<{
    candidates?: RawGeminiCandidate[];
  }>(response.text ?? '', 'تحلیل کامل ویدیوی اپیزود');

  const normalized = normalizeCandidates(
    parsed.candidates ?? [],
    params.episodeId,
    params.episodeTitle,
    params.durationSec,
    params.clippedHistory ?? [],
    params.portfolioSummary ?? null
  );

  if (normalized.length === 0) {
    throw new Error('جیمینای از فایل ویدیویی این اپیزود لحظه‌ای استخراج نکرد.');
  }

  return normalized;
}

export async function analyzeAudioAndKeyframesWithGemini(params: {
  audioPath: string;
  audioMimeType?: string;
  keyframes: SmartKeyframeItem[];
  episodeId: string;
  episodeTitle: string;
  durationSec: number;
  silences: SilenceInterval[];
  tuning?: PromptTuningConfig;
  clippedHistory?: ClippedHistoryRecord[];
  portfolioEntries?: PortfolioEntry[];
  portfolioSummary?: PortfolioAnalyticsSummary | null;
}): Promise<ClipCandidate[]> {
  const ai = getAiClient();
  const tuningText = buildTuningInstruction(params.tuning);
  const learningText =
    params.portfolioEntries && params.portfolioSummary
      ? buildLearningPromptContextFromPortfolio(params.portfolioEntries, params.portfolioSummary)
      : '';
  const silenceSummary =
    params.silences.length > 0
      ? params.silences
          .slice(0, 20)
          .map((s) => `${s.startSec.toFixed(1)}s–${s.endSec.toFixed(1)}s`)
          .join(', ')
      : 'ندارد';

  const safeFrames = (params.keyframes || [])
    .filter((f) => f && typeof f.dataBase64 === 'string' && f.dataBase64.length > 64)
    .slice(0, 8);

  const frameTimestampsNote =
    safeFrames.length > 0
      ? `تعداد ${safeFrames.length} فریم کلیدی تصویری (Keyframes) در زمان‌های: ${safeFrames
          .map((f) => `${Number(f.timeSec || 0).toFixed(1)}s`)
          .join('، ')} پیوست شده است.`
      : 'فریم کلیدی تصویری ارسال نشد؛ تحلیل بر پایه صوت انجام شود.';

  const prompt = `
فایل صوتی کم‌حجم اپیزود «${params.episodeTitle}» با مدت کل ${params.durationSec.toFixed(
    1
  )} ثانیه به‌همراه فریم‌های کلیدی تصویری پیوست شده است.
${frameTimestampsNote}
بازه‌های سکوت شناسایی‌شده توسط FFmpeg (که نباید روی آن‌ها کلیپ بسته شود): ${silenceSummary}
${tuningText ? `\n${tuningText}\n` : ''}
${learningText ? `\n${learningText}\n` : ''}
لطفاً با مشورت شورای ۵ ایجنت **هم متن و لحن واقعی صدای گوینده** و **هم فضای بصری فریم‌های کلیدی (حالات چهره، موقعیت گوینده، لوکیشن، نمودار/اسلاید و نورپردازی)** را هم‌زمان بررسی کن و ${getTargetClipCountLabel(params.tuning)} بازه طلایی (${
    params.durationSec < 60 ? 'متناسب با مدت فایل' : '۳۵ تا ۵۲ ثانیه — شروع مستقیم روی قلاب شوک/آمار/حقیقت تلخ بدون سلام'
  }) با تایم‌کد دقیق startSec و endSec داخل بازه 0 تا ${params.durationSec.toFixed(
    1
  )} ثانیه استخراج کن.
همه لحظات جذاب را با verdict="PASS" برگردانید و زیرنویس دقیق فارسی (transcriptPreview) را مطابق کلام واقعی (با سانسور *** در صورت وجود فحش) بنویس.
`.trim();

  const stat = fs.statSync(params.audioPath);
  const audioExt = path.extname(params.audioPath).toLowerCase();
  const audioMimeType =
    params.audioMimeType ||
    (audioExt === '.m4a'
      ? 'audio/mp4'
      : audioExt === '.wav'
        ? 'audio/wav'
        : audioExt === '.ogg' || audioExt === '.opus'
          ? 'audio/ogg'
          : audioExt === '.webm'
            ? 'audio/webm'
            : audioExt === '.aac'
              ? 'audio/aac'
              : 'audio/mp3');

  const parts: Array<
    | { inlineData: { mimeType: string; data: string } }
    | { fileData: { fileUri: string; mimeType: string } }
    | { text: string }
  > = [];

  let uploadedGeminiFileName: string | null = null;
  let response: Awaited<ReturnType<typeof generateContentWithFallback>>;
  try {
    if (stat.size <= 14 * 1024 * 1024) {
      const base64 = fs.readFileSync(params.audioPath).toString('base64');
      parts.push({
        inlineData: {
          mimeType: audioMimeType,
          data: base64,
        },
      });
    } else {
      const uploaded = await withTimeout(
        ai.files.upload({
          file: params.audioPath,
          config: { mimeType: audioMimeType },
        }),
        90000,
        'زمان آپلود فایل صوتی به جیمینای تمام شد.'
      );
      if (!uploaded.uri || !uploaded.name) {
        throw new Error('آپلود فایل صوتی به جیمینای انجام نشد.');
      }
      uploadedGeminiFileName = uploaded.name;

      const pollStartedAt = Date.now();
      let activeFile = uploaded;
      while (activeFile.state && activeFile.state !== 'ACTIVE') {
        if (activeFile.state === 'FAILED') {
          throw new Error('پردازش فایل صوتی در سرور جیمینای با خطا مواجه شد.');
        }
        if (Date.now() - pollStartedAt > 90000) {
          throw new Error('زمان آماده‌سازی فایل صوتی در جیمینای به پایان رسید.');
        }
        await new Promise((r) => setTimeout(r, 2000));
        activeFile = await ai.files.get({ name: uploaded.name });
      }

      parts.push({
        fileData: {
          fileUri: activeFile.uri || uploaded.uri,
          mimeType: activeFile.mimeType || audioMimeType,
        },
      });
    }

    for (const frame of safeFrames) {
      const cleanBase64 = frame.dataBase64.replace(/^data:[^;]+;base64,/, '').trim();
      parts.push({
        text: `فریم کلیدی ویدیو در ثانیه ${Number(frame.timeSec || 0).toFixed(1)}:`,
      });
      parts.push({
        inlineData: {
          mimeType: frame.mimeType || 'image/jpeg',
          data: cleanBase64,
        },
      });
    }

    parts.push({ text: prompt });

    response = await generateContentWithFallback(
      ai,
      {
        model: MODEL_NAME,
        contents: { parts },
        config: {
          systemInstruction: BRAND_SAFETY_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: MOMENT_RESPONSE_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      },
      90000
    );
  } finally {
    if (uploadedGeminiFileName) {
      await ai.files.delete({ name: uploadedGeminiFileName }).catch(() => {});
    }
  }

  const parsed = extractJsonObjectSafe<{
    candidates?: RawGeminiCandidate[];
  }>(response.text ?? '', 'تحلیل هوشمند صوت و فریم‌های کلیدی');

  const normalized = normalizeCandidates(
    parsed.candidates ?? [],
    params.episodeId,
    params.episodeTitle,
    params.durationSec,
    params.clippedHistory ?? [],
    params.portfolioSummary ?? null
  );

  if (normalized.length === 0) {
    throw new Error('جیمینای از بسته صوت و فریم‌های کلیدی این اپیزود لحظه‌ای استخراج نکرد.');
  }

  return normalized;
}

export async function analyzeTranscriptCaptionsWithGemini(params: {
  transcriptText: string;
  episodeId: string;
  episodeTitle: string;
  durationSec?: number;
  tuning?: PromptTuningConfig;
  clippedHistory?: ClippedHistoryRecord[];
  portfolioEntries?: PortfolioEntry[];
  portfolioSummary?: PortfolioAnalyticsSummary | null;
}): Promise<ClipCandidate[]> {
  const ai = getAiClient();
  const tuningText = buildTuningInstruction(params.tuning);
  const learningText =
    params.portfolioEntries && params.portfolioSummary
      ? buildLearningPromptContextFromPortfolio(params.portfolioEntries, params.portfolioSummary)
      : '';
  const cleanTranscript = String(params.transcriptText || '').trim().slice(0, 85000);
  if (!cleanTranscript || cleanTranscript.length < 40) {
    throw new Error('متن زیرنویس برای تحلیل لحظات وایرال خیلی کوتاه یا خالی است.');
  }

  const prompt = `
متن کامل زیرنویس تایم‌کددار اپیزود «${params.episodeTitle}» (فرمت [ثانیه] متن):
${cleanTranscript}
${tuningText ? `\n${tuningText}\n` : ''}
${learningText ? `\n${learningText}\n` : ''}
بر اساس این زیرنویس تایم‌کددار، ${getTargetClipCountLabel(params.tuning)} لحظه وایرال طلایی (۳۵ تا ۵۲ ثانیه) استخراج کن.
- شروع (startSec) باید دقیقاً روی یک قلاب شوک، ادعای جسورانه، آمار دلاری/درصدی یا حقیقت تلخ باشد (هرگز سلام و مقدمه نگیر).
- پایان (endSec) باید جمله‌ای تمام‌شده و قابل حلقه شدن (Loopable) باشد.
- در صورت وجود فحش یا لفظ رکیک، بازه نسبی آن را در profanityIntervals برگردان و در transcriptPreview با *** سانسور کن.
- در youtubeSeo حتماً ۳ تیتر پیشنهادی (titleVariations) کوتاه زیر ۵۵ کاراکتر بدون هشتگ اسپم مثل #ترند یا #شورت تولید کن.
`.trim();

  const response = await generateContentWithFallback(
    ai,
    {
      model: LITE_MODEL_NAME,
      contents: prompt,
      config: {
        systemInstruction: BRAND_SAFETY_SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        responseSchema: MOMENT_RESPONSE_SCHEMA,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    },
    45000
  );

  const parsed = extractJsonObjectSafe<{
    candidates?: RawGeminiCandidate[];
  }>(response.text ?? '', 'تحلیل فوق‌سریع زیرنویس اپیزود');

  const normalized = normalizeCandidates(
    parsed.candidates ?? [],
    params.episodeId,
    params.episodeTitle,
    params.durationSec,
    params.clippedHistory ?? [],
    params.portfolioSummary ?? null
  );

  if (normalized.length === 0) {
    throw new Error('جیمینای از متن زیرنویس این اپیزود لحظه‌ای استخراج نکرد.');
  }

  return normalized;
}

const SUBTITLE_INTERACTIONS_SCHEMA = {
  type: 'object',
  required: ['segments'],
  properties: {
    segments: {
      type: 'array',
      items: {
        type: 'object',
        required: ['startSec', 'endSec', 'text', 'isEmphasis', 'words'],
        properties: {
          startSec: { type: 'number' },
          endSec: { type: 'number' },
          text: { type: 'string' },
          isEmphasis: { type: 'boolean' },
          words: {
            type: 'array',
            items: {
              type: 'object',
              required: ['word', 'startSec', 'endSec'],
              properties: {
                word: { type: 'string' },
                startSec: { type: 'number' },
                endSec: { type: 'number' },
              },
            },
          },
        },
      },
    },
  },
};

export async function extractTimedSubtitlesWithGemini(params: {
  audioPath: string;
  durationSec: number;
  contextHint?: string;
}): Promise<SubtitleSegment[]> {
  const ai = getAiClient();
  const audioAi = getAudioAiClient();
  const base64 = fs.readFileSync(params.audioPath).toString('base64');

  // Stage 1: Real Persian ASR transcription using gemini-3.5-transcribe (v1beta audioAi)
  let asrTranscript = '';
  try {
    const transcribeRes = await withTimeout(
      audioAi.interactions.create({
        model: TRANSCRIBE_MODEL,
        input: [
          {
            type: 'audio',
            data: base64,
            mime_type: 'audio/mp3',
          },
          {
            type: 'text',
            text: 'این فایل صوتی فارسی است. لطفاً تمام کلمات گفتاری گوینده را با املای صحیح فارسی کلمه‌به‌کلمه رونویسی کن.',
          },
        ],
        store: false,
      }),
      25000,
      'زمان پیاده‌سازی صوت (ASR) به پایان رسید.'
    );
    asrTranscript = (transcribeRes.output_text ?? '').trim();
  } catch {
    // Non-fatal: continue with multimodal audio alignment below
    asrTranscript = '';
  }

  const prompt = `
این فایل صوتی دقیقاً تایم‌لاین تدوین‌شده (پس از حذف سکوت‌ها و قلاب ابتدایی) به مدت ${params.durationSec.toFixed(
    2
  )} ثانیه است.
${asrTranscript ? `متن دقیق پیاده‌سازی‌شده توسط موتور صوتی ASR:\n${asrTranscript}\n` : ''}
${params.contextHint ? `راهنمای زمینه کلیپ: ${params.contextHint}\n` : ''}
لطفاً گفتار فارسی داخل این فایل صوتی را به قطعات کوتاه ۳ تا ۵ کلمه‌ای (سبک هورموزی / ریلز ایرانی) با تایم‌کد دقیق startSec و endSec در سطح عبارت و کلمه تبدیل کن.
همه زمان‌ها باید بین 0 تا ${params.durationSec.toFixed(2)} باشند.
`.trim();

  const interaction = await createInteractionWithFallback(
    ai,
    {
      model: MODEL_NAME,
      system_instruction:
        'شما سیستم دقیق همگام‌سازی زیرنویس کینتیک فارسی هستید. املای فارسی را تمیز و طبیعی بنویسید و تایم‌کدها را دقیقاً منطبق با صدای واقعی تولید کنید.',
      input: [
        { type: 'audio', data: base64, mime_type: 'audio/mp3' },
        { type: 'text', text: prompt },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: SUBTITLE_INTERACTIONS_SCHEMA,
      },
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
    },
    45000
  );

  const parsed = extractJsonObjectSafe<{
    segments?: Array<{
      startSec: number;
      endSec: number;
      text: string;
      isEmphasis?: boolean;
      words?: Array<{ word: string; startSec: number; endSec: number }>;
    }>;
  }>(String((interaction as any).output_text ?? ''), 'استخراج زیرنویس کینتیک');

  return (parsed.segments ?? []).map((seg, idx) => {
    const start = Math.max(0, Math.min(params.durationSec - 0.2, Number(seg.startSec || 0)));
    const end = Math.max(start + 0.25, Math.min(params.durationSec, Number(seg.endSec || start + 1)));
    const words =
      seg.words && seg.words.length > 0
        ? seg.words.map((w) => ({
            word: w.word,
            startSec: Math.max(start, Math.min(end, Number(w.startSec))),
            endSec: Math.max(start + 0.05, Math.min(end, Number(w.endSec))),
          }))
        : seg.text
            .trim()
            .split(/\s+/)
            .filter(Boolean)
            .map((word, wIdx, arr) => {
              const span = (end - start) / arr.length;
              return {
                word,
                startSec: Number((start + wIdx * span).toFixed(2)),
                endSec: Number((start + (wIdx + 1) * span).toFixed(2)),
              };
            });

    return {
      id: `gem-sub-${idx + 1}`,
      startSec: Number(start.toFixed(2)),
      endSec: Number(end.toFixed(2)),
      text: seg.text.trim(),
      words,
      isEmphasis: Boolean(seg.isEmphasis),
    };
  });
}

export async function detectSubjectFocusXWithGemini(framePaths: string[]): Promise<{
  focusX: number;
  speakerSide: 'left' | 'center' | 'right';
  reasoning: string;
}> {
  if (framePaths.length === 0) {
    return {
      focusX: 0.5,
      speakerSide: 'center',
      reasoning: 'فریم کلیدی استخراج نشد؛ کادر پیش‌فرض مرکز انتخاب شد.',
    };
  }

  const ai = getAiClient();
  const imageInputs = framePaths
    .filter((p) => fs.existsSync(p))
    .slice(0, 3)
    .map((p) => ({
      type: 'image' as const,
      mime_type: 'image/jpeg',
      data: fs.readFileSync(p).toString('base64'),
    }));

  if (imageInputs.length === 0) {
    return {
      focusX: 0.5,
      speakerSide: 'center',
      reasoning: 'فریمی برای تحلیل یافت نشد؛ کادر در مرکز حفظ شد.',
    };
  }

  const interaction = await createInteractionWithFallback(
    ai,
    {
      model: MODEL_NAME,
      system_instruction:
        'شما کارگردان فیلم‌برداری و کادربندی ۹:۱۶ هستید. موقعیت افقی گوینده اصلی را در فریم ۱۶:۹ بین 0.15 (چپ کامل) تا 0.85 (راست کامل) تشخیص دهید؛ مرکز تصویر برابر 0.50 است.',
      input: [
        ...imageInputs,
        {
          type: 'text',
          text: 'این فریم‌ها از یک ویدیوی پادکست ۱۶:۹ گرفته شده‌اند. چهره یا سوژه اصلی گوینده در چه موقعیت افقی (focusX بین 0.15 تا 0.85) قرار دارد تا هنگام برش عمودی ۹:۱۶، سوژه دقیقاً در وسط کادر بماند؟',
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          required: ['focusX', 'speakerSide', 'reasoning'],
          properties: {
            focusX: { type: 'number' },
            speakerSide: { type: 'string' },
            reasoning: { type: 'string' },
          },
        },
      },
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
    },
    25000
  );
  const rawText = (interaction.output_text ?? '{}').trim();

  const parsed = extractJsonObjectSafe<{
    focusX?: number;
    speakerSide?: string;
    reasoning?: string;
  }>(rawText || '{}', 'تشخیص کادر چهره');

  const clampedX = Math.max(0.15, Math.min(0.85, Number(parsed.focusX ?? 0.5)));
  const speakerSide: 'left' | 'center' | 'right' =
    clampedX < 0.42 ? 'left' : clampedX > 0.58 ? 'right' : 'center';

  return {
    focusX: Math.round(clampedX * 100) / 100,
    speakerSide,
    reasoning:
      parsed.reasoning?.trim() ||
      `سوژه اصلی در موقعیت افقی ${Math.round(clampedX * 100)}٪ کادر شناسایی شد.`,
  };
}

export async function generateSocialPackWithGemini(params: {
  hookHeadline: string;
  transcript: string;
  category: string;
}): Promise<{ youtubeSeo: YouTubeSeoPack; instagramPack: InstagramReelsPack }> {
  const ai = getAiClient();
  const response = await generateContentWithFallback(ai, {
    model: MODEL_NAME,
    contents: `
برای این کلیپ فارسی از سهیل اقتصادی بسته کامل **ضداسپم و دوزبانه (فارسی + انگلیسی)** سئو الگوریتم یوتیوب شورتس و اینستاگرام ریلز بساز:
تیتر قلاب: ${params.hookHeadline}
دسته‌بندی: ${params.category}
متن گفتار: ${params.transcript}
    `.trim(),
    config: {
      systemInstruction:
        'استراتژیست رشد الگوریتم یوتیوب شورتس و اینستاگرام ریلز. ۳ تیتر فارسی پرکلیک و کوتاه (titleVariations — هر کدام حداکثر ۵۵ کاراکتر، بدون هشتگ اسپم مثل #ترند یا #شورت)، توضیحات تمیز فارسی و انگلیسی، حداکثر ۳ تا ۵ هشتگ تخصصی نیچ، کامنت پین‌شده سوالی قوی برای ایجاد بحث در ساعت اول و ۳ نکته عملی افزایش بازدید (algorithmTips) تولید کن.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        required: ['youtubeSeo', 'instagramPack'],
        properties: {
          youtubeSeo: {
            type: Type.OBJECT,
            required: ['title', 'titleVariations', 'titleEn', 'description', 'descriptionEn', 'pinnedComment', 'pinnedCommentEn', 'tags', 'hashtags', 'hashtagsEn', 'targetAudience'],
            properties: {
              title: { type: Type.STRING, description: 'تیتر اصلی فارسی زیر ۵۵ کاراکتر بدون هشتگ اسپم' },
              titleVariations: { type: Type.ARRAY, items: { type: Type.STRING }, description: '۳ تیتر پرکلیک فارسی زیر ۵۵ کاراکتر بدون هشتگ اسپم' },
              titleEn: { type: Type.STRING },
              description: { type: Type.STRING },
              descriptionEn: { type: Type.STRING },
              pinnedComment: { type: Type.STRING },
              pinnedCommentEn: { type: Type.STRING },
              tags: { type: Type.ARRAY, items: { type: Type.STRING } },
              tagsEn: { type: Type.ARRAY, items: { type: Type.STRING } },
              hashtags: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'حداکثر ۳ تا ۵ هشتگ نیچ' },
              hashtagsEn: { type: Type.ARRAY, items: { type: Type.STRING } },
              targetAudience: { type: Type.STRING },
              algorithmTips: { type: Type.ARRAY, items: { type: Type.STRING } },
              madeForKids: { type: Type.BOOLEAN },
              categoryId: { type: Type.STRING },
            },
          },
          instagramPack: {
            type: Type.OBJECT,
            required: ['caption', 'hashtags', 'coverTitle'],
            properties: {
              caption: { type: Type.STRING },
              hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
              coverTitle: { type: Type.STRING },
            },
          },
        },
      },
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const parsed = extractJsonObjectSafe<{
    youtubeSeo: YouTubeSeoPack;
    instagramPack: InstagramReelsPack;
  }>(response.text ?? '', 'تولید بسته سئو دوزبانه یوتیوب و اینستاگرام');
  const enriched = buildBilingualYouTubeSeo({
    id: 'seo-tmp',
    episodeId: 'seo-tmp',
    episodeTitle: '',
    hookHeadline: params.hookHeadline,
    category: (['حکمت و بیزینس', 'داستان و شوخی', 'تلنگر و چالش ذهن', 'خانواده و زندگی'].includes(
      params.category
    )
      ? params.category
      : 'حکمت و بیزینس') as ClipCandidate['category'],
    startSec: 0,
    endSec: 35,
    flashForwardStartSec: 0,
    flashForwardEndSec: 2,
    flashForwardQuote: params.hookHeadline,
    scores: {
      viralPotential: 85,
      brandSafety: 100,
      verdict: 'PASS',
      hooksScore: 85,
      adviceScore: 80,
      storyScore: 75,
      cleanControversyScore: 70,
    },
    transcriptPreview: params.transcript,
    reasonSummary: params.hookHeadline,
    callouts: [],
    youtubeSeo: parsed.youtubeSeo,
    status: 'candidate',
  });
  const titleVariations = (parsed.youtubeSeo?.titleVariations || [])
    .map((t) => stripSpamHashtagsFromTitle(t))
    .filter(Boolean)
    .slice(0, 3);
  return {
    youtubeSeo: {
      title: stripSpamHashtagsFromTitle(parsed.youtubeSeo?.title || enriched.title),
      titleVariations:
        titleVariations.length >= 2
          ? titleVariations
          : [
              stripSpamHashtagsFromTitle(parsed.youtubeSeo?.title || enriched.title),
              stripSpamHashtagsFromTitle(params.hookHeadline),
              stripSpamHashtagsFromTitle(`${params.hookHeadline} | نکته مهم`),
            ].slice(0, 3),
      titleEn: enriched.titleEn,
      description: enriched.description,
      descriptionEn: enriched.descriptionEn,
      pinnedComment: enriched.pinnedComment,
      pinnedCommentEn: enriched.pinnedCommentEn,
      tags: enriched.tags,
      tagsEn: enriched.tagsEn,
      hashtags: (parsed.youtubeSeo?.hashtags || enriched.hashtags || [])
        .filter((h) => !/#(?:ترند|شورت|شورتس|shorts|viral)\b/i.test(h))
        .slice(0, 5),
      hashtagsEn: (parsed.youtubeSeo?.hashtagsEn || enriched.hashtagsEn || []).slice(0, 5),
      targetAudience: enriched.targetAudience,
      algorithmTips: enriched.algorithmTips,
      madeForKids: false,
      categoryId: enriched.categoryId || '22',
    },
    instagramPack: parsed.instagramPack,
  };
}

export async function generateCoverDesignWithGemini(params: {
  hookHeadline: string;
  category: string;
  transcript: string;
}): Promise<Partial<EditableCoverLayerState>> {
  const ai = getAiClient();
  const response = await generateContentWithFallback(ai, {
    model: MODEL_NAME,
    contents: `
برای این کلیپ ۹:۱۶ از سهیل اقتصادی یک طراحی کاور پرترافیک (High-CTR) برای ریلز و شورتس پیشنهاد بده:
تیتر قلاب فعلی: ${params.hookHeadline}
دسته: ${params.category}
متن: ${params.transcript.slice(0, 300)}
`.trim(),
    config: {
      systemInstruction:
        'طراح تامنیل و کاور وایرال یوتیوب شورتس و اینستاگرام ریلز برای پادکست فارسی. تیتر کوتاه، بولد، بدون کلیک‌بیت زرد و با کنتراست رنگی حرفه‌ای پیشنهاد بده.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        required: ['headline', 'subBadge', 'accentColor', 'bgTopColor', 'bgBottomColor'],
        properties: {
          headline: { type: Type.STRING, description: 'تیتر ۳ تا ۵ کلمه‌ای بسیار تیز برای کاور' },
          subBadge: { type: Type.STRING, description: 'نشان کوتاه بالای تیتر مثلاً راز ۵۰۰ هزار دلاری' },
          accentColor: { type: Type.STRING, description: 'کد رنگ هگز پرانرژی مثل #F59E0B یا #38BDF8' },
          bgTopColor: { type: Type.STRING, description: 'کد رنگ هگز تیره بالا مثل #1E293B' },
          bgBottomColor: { type: Type.STRING, description: 'کد رنگ هگز تیره پایین مثل #090B10' },
        },
      },
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  return extractJsonObjectSafe<Partial<EditableCoverLayerState>>(
    response.text ?? '',
    'طراحی کاور ریلز'
  );
}

export async function generateAnalyticsInsightsWithGemini(params: {
  entries: PortfolioEntry[];
  summary: PortfolioAnalyticsSummary;
}): Promise<{
  headline: string;
  winningFormula: string;
  actionPlan: string[];
  nextTopics?: Array<{
    topic: string;
    category: string;
    recommendedDurationSec: number;
    hookFormula: string;
    reason: string;
    confidenceScore: number;
  }>;
}> {
  const ai = getAiClient();
  const snapshot = params.entries.slice(0, 20).map((e) => ({
    title: e.clipTitle,
    platform: e.platform,
    durationSec: Math.round(e.endSec - e.startSec),
    views: e.views,
    category: e.category || 'عمومی',
    variantLabel: e.variantLabel || 'UNSPECIFIED',
    avgPercentViewed: e.avgPercentViewed,
    viewedVsSwipedPct: e.viewedVsSwipedPct,
  }));

  const response = await generateContentWithFallback(ai, {
    model: MODEL_NAME,
    contents: `
داده‌های پورتفولیو کلیپر سهیل اقتصادی:
بهترین مدت زمان فعلی: ${params.summary.bestDurationLabel}
بهترین پلتفرم فعلی: ${params.summary.bestPlatformLabel}
خلاصه بازه‌های زمانی: ${JSON.stringify(params.summary.byDuration)}
نمونه کلیپ‌ها (با برچسب تست A/B و درصد ماندگاری): ${JSON.stringify(snapshot)}
    `.trim(),
    config: {
      systemInstruction:
        'تحلیلگر رشد کانال و کوچ تیم کلیپرهای رسمی سهیل اقتصادی و محمد (هدف استخدام ۵٬۰۰۰ دلاری با تکرار کلیپ‌های +100K ویو). تحلیل دقیق، عددی و کاربردی به فارسی ارائه بده و حتماً ۳ موضوع پیشنهادی مشخص برای کلیپ بعدی (nextTopics) همراه با مدت طلایی و فرمول قلاب بساز.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        required: ['headline', 'winningFormula', 'actionPlan', 'nextTopics'],
        properties: {
          headline: { type: Type.STRING },
          winningFormula: { type: Type.STRING },
          actionPlan: { type: Type.ARRAY, items: { type: Type.STRING } },
          nextTopics: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              required: [
                'topic',
                'category',
                'recommendedDurationSec',
                'hookFormula',
                'reason',
                'confidenceScore',
              ],
              properties: {
                topic: { type: Type.STRING },
                category: { type: Type.STRING },
                recommendedDurationSec: { type: Type.NUMBER },
                hookFormula: { type: Type.STRING },
                reason: { type: Type.STRING },
                confidenceScore: { type: Type.NUMBER },
              },
            },
          },
        },
      },
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  return extractJsonObjectSafe<{
    headline: string;
    winningFormula: string;
    actionPlan: string[];
    nextTopics?: Array<{
      topic: string;
      category: string;
      recommendedDurationSec: number;
      hookFormula: string;
      reason: string;
      confidenceScore: number;
    }>;
  }>(response.text ?? '', 'تحلیلگر رشد پورتفولیو');
}

export async function chatWithClipperAssistant(params: {
  messages: ChatMessage[];
  contextSummary: string;
  attachedLogs?: StudioLogEntry[];
  runDiagnosticsFn?: () => Promise<SystemDiagnosticReport>;
  testTermuxFn?: () => Promise<BridgeHealthCheck & { online: boolean; tunnelUrl?: string }>;
}): Promise<{
  reply: string;
  repairActions: ChatRepairAction[];
  escalationReport?: string;
  usedTools: string[];
}> {
  const ai = getAiClient();
  const { priorTurns, latestUserText } = sanitizeChatHistoryForGemini(params.messages);
  const attachedLogs = Array.isArray(params.attachedLogs) ? params.attachedLogs : [];
  const serverLogsSnapshot = getServerLogs(25);

  const combinedLogsMap = new Map<string, StudioLogEntry>();
  for (const l of attachedLogs) combinedLogsMap.set(l.id, l);
  for (const l of serverLogsSnapshot) {
    if (!combinedLogsMap.has(l.id)) combinedLogsMap.set(l.id, l);
  }
  const combinedLogs = Array.from(combinedLogsMap.values()).slice(0, 30);

  const historyText =
    priorTurns.length > 0
      ? `تاریخچه مکالمه اخیر:\n${priorTurns
          .slice(-8)
          .map((t) => `${t.role === 'user' ? 'کاربر' : 'دستیار'}: ${t.text}`)
          .join('\n')}\n\n`
      : '';

  const attachedLogsText =
    attachedLogs.length > 0
      ? `لاگ‌های انتخاب‌شده توسط کاربر برای بررسی تخصصی (${attachedLogs.length} مورد):\n${attachedLogs
          .map(
            (l) =>
              `- [${l.level.toUpperCase()} | ${l.source}${l.httpStatus ? ` HTTP ${l.httpStatus}` : ''}] ${l.title} (${l.stage})\n  جزئیات: ${l.detail}${l.cause ? `\n  علت: ${l.cause}` : ''}${l.suggestion ? `\n  پیشنهاد: ${l.suggestion}` : ''}${l.endpoint ? `\n  مسیر: ${l.endpoint}` : ''}`
          )
          .join('\n')}\n\n`
      : '';

  const fullUserPrompt = `${historyText}${attachedLogsText}پیام فعلی کاربر:\n${latestUserText}`.trim();

  const systemInstruction = `
شما «دستیار هوشمند و مهندس عیب‌یاب استودیو کلیپر وایرال سهیل اقتصادی» هستید.
وظایف شما:
1. راهنمایی سریع درباره تولید شورتس وایرال (+100K)، صف خودکار اتوپایلت و سئو.
2. بررسی و عیب‌یابی لاگ‌های زنده سرور/کلاینت، اتصال پل Termux و تحلیل جیمینای با کمک ابزارهای تشخیصی واقعی که در اختیار دارید.
قوانین حیاتی:
- کاربر مسلط به زبان فارسی است و انگلیسی بلد نیست: تمام پاسخ‌های شما (از جمله ترجمه پیام‌های خطا، توضیحات و گزارش وضعیت) باید ۱۰۰٪ به زبان فارسی روان و صمیمی باشد. هرگز پاسخ یا خلاصه مشکل را به انگلیسی ننویسید؛ فقط در صورتی که ابزار prepare_ai_studio_bug_report خروجی ساخت، خود فیلد گزارش برای کپی به کاربر داده می‌شود و متن توضیحی شما باید کاملاً فارسی باشد.
- هرگز نگو «من دسترسی به لاگ‌ها ندارم» یا «نمی‌توانم لاگ‌ها را ببینم»! شما هم لاگ‌های ضمیمه‌شده را می‌بینید و هم ابزارهای inspect_live_logs، run_system_diagnostics، test_termux_bridge و prepare_ai_studio_bug_report دارید.
- روش اصلی دریافت اپیزود در این استودیو «Termux-First» است (دانلود مستقیم یوتیوب از سرور ابری به دلیل کپچا/ربات غیرفعال شده). هرگز پیشنهاد نکن کاربر تحلیل مستقیم لینک یوتیوب روی سرور را بزند؛ به جایش از تب «فایل‌های Termux» (پوشه ~/outputs/) یا آپلود مستقیم فایل MP4 استفاده کند. وقتی پل Termux آنلاین است وضعیت واقعی اتوپایلت، فایل‌های ~/outputs/ و وجود یا نبود فایل تست (isSample) را بررسی کن.
- اگر کاربر درباره یک خطا، باگ، توقف اتوپایلت، مشکل ترموکس یا لاگ سوال پرسید، حتماً ابزارهای مرتبط (مثلاً inspect_live_logs یا run_system_diagnostics یا test_termux_bridge) را صدا بزن و ریشه دقیق خطا و راه‌حل عملی را به فارسی روان توضیح بده.
- اگر اشکال از کد یا سرور باشد و با دکمه‌های اجرایی حل نشود، حتماً prepare_ai_studio_bug_report را فراخوانی کن تا گزارش آماده ارسال به AI Studio هم به کاربر داده شود.
وضعیت لحظه‌ای استودیو:
${params.contextSummary}
`.trim();

  const tools = [
    {
      type: 'function' as const,
      name: 'inspect_live_logs',
      description:
        'خواندن آخرین لاگ‌های زنده سرور و کلاینت استودیو برای کشف دلیل خطاها، وضعیت اتوپایلت، ترموکس، جیمینای و FFmpeg.',
      parameters: {
        type: 'object',
        properties: {
          level: {
            type: 'string',
            description: 'فیلتر سطح لاگ: all | error | warning | running | success',
          },
          limit: {
            type: 'number',
            description: 'تعداد لاگ درخواستی (۱ تا ۲۵)',
          },
        },
        required: [],
      },
    },
    {
      type: 'function' as const,
      name: 'run_system_diagnostics',
      description:
        'اجرای اسکن زنده سلامت کل زیرساخت استودیو شامل FFmpeg، کلید و اتصال زنده جیمینای، فضای دیسک، پل Termux و صف رندر.',
      parameters: {
        type: 'object',
        properties: {
          reason: { type: 'string', description: 'دلیل اسکن سلامت' },
        },
        required: [],
      },
    },
    {
      type: 'function' as const,
      name: 'test_termux_bridge',
      description:
        'پینگ مستقیم و لحظه‌ای آدرس تانل Termux گوشی (/health) برای بررسی متصل بودن یا قطع شدن پل موبایل.',
      parameters: {
        type: 'object',
        properties: {
          check: { type: 'boolean', description: 'ارسال درخواست بررسی سلامت' },
        },
        required: [],
      },
    },
    {
      type: 'function' as const,
      name: 'prepare_ai_studio_bug_report',
      description:
        'تولید گزارش فنی استاندارد برای کپی و ارسال به AI Studio وقتی خطا نیاز به اصلاح کد یا تنظیمات سرور دارد.',
      parameters: {
        type: 'object',
        properties: {
          summary_of_issue: {
            type: 'string',
            description: 'خلاصه علت ریشه‌ای باگ برای ثبت در گزارش AI Studio',
          },
        },
        required: ['summary_of_issue'],
      },
    },
  ];

  const usedTools: string[] = [];
  const toolState: {
    latestDiagnostics: SystemDiagnosticReport | null;
    termuxProbeResult: (BridgeHealthCheck & { online: boolean; tunnelUrl?: string }) | null;
    escalationRequested: boolean;
    escalationNote: string;
  } = {
    latestDiagnostics: null,
    termuxProbeResult: null,
    escalationRequested: false,
    escalationNote: '',
  };

  let interaction = await createInteractionWithFallback(
    ai,
    {
      model: LITE_MODEL_NAME,
      system_instruction: systemInstruction,
      input: fullUserPrompt,
      tools,
      generation_config: { thinking_level: 'low' },
      store: false,
    },
    25000
  );

  const activeChatModel: string =
    typeof (interaction as { model?: unknown }).model === 'string' &&
    (interaction as { model?: string }).model
      ? String((interaction as { model?: string }).model)
      : LITE_MODEL_NAME;
  const accumulatedSteps: unknown[] = [...(interaction.steps ?? [])];

  for (let round = 0; round < 3; round += 1) {
    const fnCalls = (interaction.steps ?? []).filter(
      (step): step is Extract<typeof step, { type: 'function_call' }> =>
        step.type === 'function_call'
    );
    if (fnCalls.length === 0) break;

    const collectedToolSummaries: string[] = [];
    const resultSteps = await Promise.all(
      fnCalls.map(async (call) => {
        usedTools.push(call.name);
        let output: unknown = { ok: true };
        const args = (call.arguments || {}) as Record<string, unknown>;

        if (call.name === 'inspect_live_logs') {
          const levelArg = String(args.level || 'all');
          const limitArg = Math.max(1, Math.min(25, Number(args.limit || 15)));
          const filtered = combinedLogs
            .filter((l) => (levelArg === 'all' ? true : l.level === levelArg))
            .slice(0, limitArg);
          output = {
            totalCount: filtered.length,
            logs: filtered.map((l) => ({
              source: l.source,
              level: l.level,
              stage: l.stage,
              title: l.title,
              detail: l.detail,
              cause: l.cause,
              suggestion: l.suggestion,
              endpoint: l.endpoint,
              httpStatus: l.httpStatus,
              durationMs: l.durationMs,
              timestamp: l.timestamp,
            })),
          };
        } else if (call.name === 'run_system_diagnostics') {
          if (params.runDiagnosticsFn) {
            toolState.latestDiagnostics = await params.runDiagnosticsFn();
            output = toolState.latestDiagnostics;
          } else {
            output = { error: 'Diagnostic runner unavailable' };
          }
        } else if (call.name === 'test_termux_bridge') {
          if (params.testTermuxFn) {
            toolState.termuxProbeResult = await params.testTermuxFn();
            output = toolState.termuxProbeResult;
          } else {
            output = { reachable: false, error: 'Bridge tester unavailable' };
          }
        } else if (call.name === 'prepare_ai_studio_bug_report') {
          toolState.escalationRequested = true;
          toolState.escalationNote = String(args.summary_of_issue || '');
          output = {
            prepared: true,
            note: 'گزارش کامل فنی به کاربر نمایش داده خواهد شد تا با یک کلیک کپی و در AI Studio پیست شود.',
          };
        }

        const serialized = JSON.stringify(output);
        collectedToolSummaries.push(`[${call.name}]: ${serialized.slice(0, 2200)}`);
        return {
          type: 'function_result' as const,
          call_id: call.id,
          name: call.name,
          result: serialized,
        };
      })
    );

    const nextInput = [
      { type: 'user_input' as const, content: [{ type: 'text' as const, text: fullUserPrompt }] },
      ...(accumulatedSteps as Array<Record<string, unknown>>),
      ...resultSteps,
    ];

    try {
      interaction = await createInteractionWithFallback(
        ai,
        {
          model: activeChatModel,
          system_instruction: systemInstruction,
          input: nextInput as Parameters<typeof ai.interactions.create>[0]['input'],
          tools,
          generation_config: { thinking_level: 'low' },
          store: false,
        },
        25000
      );
    } catch {
      // If step-replay format fails on continuation turn, synthesize with a clean stateless summary prompt
      interaction = await createInteractionWithFallback(
        ai,
        {
          model: activeChatModel,
          system_instruction: systemInstruction,
          input: `${fullUserPrompt}\n\nنتایج ابزارهای اجراشده:\n${collectedToolSummaries.join('\n')}\n\nبر اساس داده‌های واقعی بالا به فارسی روان و دقیق پاسخ بده.`,
          generation_config: { thinking_level: 'low' },
          store: false,
        },
        25000
      );
      accumulatedSteps.push(...(interaction.steps ?? []));
      break;
    }

    accumulatedSteps.push(...(interaction.steps ?? []));
  }

  const repairActions: ChatRepairAction[] = [];
  const hasErrorLogs = combinedLogs.some((l) => l.level === 'error');
  const termuxIssueDetected =
    Boolean(toolState.termuxProbeResult && !toolState.termuxProbeResult.reachable) ||
    combinedLogs.some(
      (l) =>
        (l.source === 'termux' || l.detail.toLowerCase().includes('termux')) &&
        l.level === 'error'
    );

  if (termuxIssueDetected || usedTools.includes('test_termux_bridge')) {
    repairActions.push(
      {
        id: 'test_termux_bridge',
        label: 'تست مجدد پل Termux',
        variant: 'primary',
      },
      {
        id: 'open_termux_modal',
        label: 'باز کردن تنظیمات Termux',
        variant: 'secondary',
      },
      {
        id: 'set_autopilot_screen_rec',
        label: 'سوییچ به ضبط/YTDLnis بدون ترموکس',
        variant: 'warning',
      }
    );
  }

  if (
    hasErrorLogs ||
    attachedLogs.length > 0 ||
    usedTools.includes('inspect_live_logs') ||
    usedTools.includes('run_system_diagnostics')
  ) {
    repairActions.push(
      {
        id: 'scan_diagnostics',
        label: 'اسکن کامل سلامت سیستم',
        variant: 'primary',
      },
      {
        id: 'switch_to_logs_tab',
        label: 'مشاهده صفحه لاگ زنده',
        variant: 'secondary',
      },
      {
        id: 'clear_errors_and_logs',
        label: 'پاک‌سازی خطاهای قبلی',
        variant: 'secondary',
      }
    );
  }

  // Deduplicate repairActions by id
  const uniqueActions = Array.from(
    new Map(repairActions.map((a) => [a.id, a])).values()
  );

  const shouldAttachEscalation =
    toolState.escalationRequested ||
    attachedLogs.some((l) => l.level === 'error') ||
    toolState.latestDiagnostics?.overallStatus === 'critical';

  const escalationReport = shouldAttachEscalation
    ? buildAiStudioEscalationReport({
        logs: attachedLogs.length > 0 ? attachedLogs : combinedLogs.filter((l) => l.level === 'error'),
        diagnostics: toolState.latestDiagnostics,
        contextSummary: toolState.escalationNote
          ? `${params.contextSummary}\n\nتشخیص دستیار:\n${toolState.escalationNote}`
          : params.contextSummary,
        userQuestion: latestUserText,
      })
    : undefined;

  return {
    reply: interaction.output_text?.trim() || 'بررسی انجام شد؛ جزئیات در دکمه‌های اقدام پایین آماده است.',
    repairActions: uniqueActions,
    escalationReport,
    usedTools: Array.from(new Set(usedTools)),
  };
}

const AI_EDIT_DIRECTOR_SCHEMA = {
  type: 'object',
  required: ['visualCues', 'ctaOverlays', 'sfxCues'],
  properties: {
    visualCues: {
      type: 'array',
      items: {
        type: 'object',
        required: ['title', 'subtitle', 'motif', 'startSec', 'endSec', 'boxPosition'],
        properties: {
          title: { type: 'string', description: 'تیتر کوتاه ۲ تا ۴ کلمه‌ای فارسی روی باکس تصویرسازی' },
          subtitle: { type: 'string', description: 'توضیح تک‌خطی کوتاه' },
          motif: {
            type: 'string',
            description:
              'یکی از: money_growth | chart_up | brain_focus | clock_pressure | warning_trap | trophy_win | degree_paper | shock_meme',
          },
          startSec: { type: 'number' },
          endSec: { type: 'number' },
          boxPosition: { type: 'string', description: 'auto | upper_left | upper_right' },
        },
      },
    },
    ctaOverlays: {
      type: 'array',
      items: {
        type: 'object',
        required: ['kind', 'label', 'startSec', 'endSec'],
        properties: {
          kind: { type: 'string', description: 'like | subscribe | comment | share' },
          label: { type: 'string', description: 'متن فارسی کوتاه CTA مثل برای نکات بیشتر سابسکرایب کن' },
          startSec: { type: 'number' },
          endSec: { type: 'number' },
        },
      },
    },
    sfxCues: {
      type: 'array',
      items: {
        type: 'object',
        required: ['timeSec', 'kind', 'label'],
        properties: {
          timeSec: { type: 'number' },
          kind: { type: 'string', description: 'whoosh | pop | boom | ding | riser | boing' },
          label: { type: 'string' },
        },
      },
    },
  },
};

export async function generateAiEditDirectorPlanWithGemini(params: {
  hookHeadline: string;
  transcript: string;
  durationSec: number;
  category: string;
  speakerSide?: 'left' | 'center' | 'right';
}): Promise<{
  visualCues: VisualCue[];
  ctaOverlays: CtaOverlayCue[];
  sfxCues: SfxCue[];
}> {
  const ai = getAiClient();
  const safeDur = Math.max(12, Math.min(90, Number(params.durationSec || 36)));
  const allowedMotifs: VisualMotif[] = [
    'money_growth',
    'chart_up',
    'brain_focus',
    'clock_pressure',
    'warning_trap',
    'trophy_win',
    'degree_paper',
    'shock_meme',
  ];
  const allowedCtas: CtaKind[] = ['like', 'subscribe', 'comment', 'share'];
  const allowedSfx: SfxKind[] = ['whoosh', 'pop', 'boom', 'ding', 'riser', 'boing'];

  const prompt = `
تو «۲ استاد ارشد ادیت شورتس» (استاد ادیت بصری و استاد میم/ساند دیزاین) در استودیو سهیل اقتصادی هستی.
برای این کلیپ ${safeDur.toFixed(1)} ثانیه‌ای (دسته: ${params.category}) یک نقشه ادیت ترنسفورمتیو بساز تا از فیلتر Reused Content یوتیوب عبور کند و نرخ Viewed >75% و تعامل ساعت اول بگیرد:
- تیتر قلاب: ${params.hookHeadline}
- موقعیت افقی چهره سهیل در کادر: ${params.speakerSide || 'center'}
- متن گفتار: ${params.transcript.slice(0, 1400)}

دستورالعمل دقیق:
1. دقیقاً ۲ تا ۳ باکس «تصویرسازی مفهومی» (visualCues) در نقاط کلیدی گفتار (هر کدام ۳ تا ۴ ثانیه، با فاصله منطقی از هم و در بازه 2 تا ${(safeDur - 1.5).toFixed(1)} ثانیه) طراحی کن.
2. ۱ تا ۲ استیکر CTA تمیز (ctaOverlays از نوع like, subscribe یا comment) برای تحریک تعامل (ترجیحاً در نیمه دوم یا انتهای کلیپ) قرار بده.
3. ۳ تا ۵ افکت صوتی هماهنگ (sfxCues شامل ding روی اعداد/نکات مالی، riser قبل از جمله اوج، boing روی شوخی یا telangor و whoosh/pop روی ورود باکس‌ها) زمان‌بندی کن.
`.trim();

  const interaction = await createInteractionWithFallback(
    ai,
    {
      model: MODEL_NAME,
      system_instruction:
        'دو استاد ادیت وایرال یوتیوب شورتس فارسی. خروجی را منحصراً با زمان‌بندی دقیق، بدون کلیپ‌بورد شلوغ، مطابق با لحن حرفه‌ای سهیل اقتصادی و ساختار JSON خواسته شده تولید کن.',
      input: prompt,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: AI_EDIT_DIRECTOR_SCHEMA,
      },
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
    },
    35000
  );

  const parsed = extractJsonObjectSafe<{
    visualCues?: Array<{
      title?: string;
      subtitle?: string;
      motif?: string;
      startSec?: number;
      endSec?: number;
      boxPosition?: string;
    }>;
    ctaOverlays?: Array<{
      kind?: string;
      label?: string;
      startSec?: number;
      endSec?: number;
    }>;
    sfxCues?: Array<{
      timeSec?: number;
      kind?: string;
      label?: string;
    }>;
  }>(String((interaction as any).output_text ?? '{}'), 'نقشه کارگردانی ادیت نامعتبر بود.');

  const visualCues: VisualCue[] = (parsed.visualCues || []).slice(0, 3).map((vc, idx) => {
    const startSec = Math.max(0.5, Math.min(safeDur - 2, Number(vc.startSec ?? 3.5 + idx * 9)));
    const endSec = Math.max(startSec + 2, Math.min(safeDur - 0.5, Number(vc.endSec ?? startSec + 3.5)));
    const motif = allowedMotifs.includes(vc.motif as VisualMotif)
      ? (vc.motif as VisualMotif)
      : 'chart_up';
    const boxPosition =
      vc.boxPosition === 'upper_left' || vc.boxPosition === 'upper_right' ? vc.boxPosition : 'auto';
    return {
      id: `vc-ai-${Date.now()}-${idx}`,
      title: (vc.title || 'نکته کلیدی').trim().slice(0, 36),
      subtitle: vc.subtitle?.trim().slice(0, 48),
      motif,
      startSec: Number(startSec.toFixed(1)),
      endSec: Number(endSec.toFixed(1)),
      boxPosition,
    };
  });

  const ctaOverlays: CtaOverlayCue[] = (parsed.ctaOverlays || []).slice(0, 2).map((cta, idx) => {
    const startSec = Math.max(4, Math.min(safeDur - 2.5, Number(cta.startSec ?? safeDur - 6)));
    const endSec = Math.max(startSec + 2, Math.min(safeDur - 0.4, Number(cta.endSec ?? startSec + 3.8)));
    const kind = allowedCtas.includes(cta.kind as CtaKind) ? (cta.kind as CtaKind) : 'subscribe';
    return {
      id: `cta-ai-${Date.now()}-${idx}`,
      kind,
      label: (cta.label || 'سابسکرایب و لایک فراموش نشه!').trim().slice(0, 42),
      startSec: Number(startSec.toFixed(1)),
      endSec: Number(endSec.toFixed(1)),
    };
  });

  const sfxCues: SfxCue[] = (parsed.sfxCues || []).slice(0, 6).map((s, idx) => {
    const timeSec = Math.max(0.05, Math.min(safeDur - 0.3, Number(s.timeSec ?? 1.0 + idx * 4)));
    const kind = allowedSfx.includes(s.kind as SfxKind) ? (s.kind as SfxKind) : 'ding';
    return {
      id: `sfx-ai-${Date.now()}-${idx}`,
      timeSec: Number(timeSec.toFixed(2)),
      kind,
      label: (s.label || kind).trim().slice(0, 28),
    };
  });

  return { visualCues, ctaOverlays, sfxCues };
}

export function buildFallbackClientPitch(params: {
  audience: 'iran_creator' | 'diaspora_farsi' | 'english_global';
  clientName: string;
  sampleTitle?: string;
}): {
  audience: 'iran_creator' | 'diaspora_farsi' | 'english_global';
  coldDm: string;
  followUpDm: string;
  offerMessage: string;
  recommendedPrice: string;
  generatedBy: 'template';
} {
  const name = (params.clientName || 'عزیز').trim();
  const sample = (params.sampleTitle || 'قسمت آخر پادکستت').trim();

  if (params.audience === 'english_global') {
    const cleanName = params.clientName?.trim() || 'there';
    return {
      audience: params.audience,
      coldDm: `Hey ${cleanName} — I watched "${sample}" and clipped a punchy 9:16 Short from it with tight jump-cuts, dynamic zoom, captions, and -14 LUFS mastering.\n\nNo pitch attached — want me to send the MP4 over so you can post it free?`,
      followUpDm: `Quick bump on that free vertical clip I cut from "${sample}". Happy to send it right here whenever you want to test how it performs on Shorts/Reels.`,
      offerMessage: `Glad you liked the sample! I turn 1 long-form episode into ready-to-post Shorts/Reels/TikToks (hooks, framing, captions, B-roll, audio master & title pack).\n\nStarter: 12 clips/mo — $180\nGrowth: 24 clips/mo — $320\nPayment via USDT (TRC20/ERC20) or PayPal/Wise. Want to start with this week's episode?`,
      recommendedPrice: '$180 – $320 / month (USDT or USD)',
      generatedBy: 'template',
    };
  }

  if (params.audience === 'diaspora_farsi') {
    return {
      audience: params.audience,
      coldDm: `سلام ${name} جان، قسمت «${sample}» رو دیدم و یک شورتس/ریلز ۹:۱۶ حرفه‌ای با قلاب ۳ ثانیه اول، زیرنویس کینتیک، زوم پویا و مستر صدای استاندارد ازش برش زدم.\n\nبدون هیچ تعهدی فایلش آماده است؛ اگه دوست داشتی بفرستم خودت ببینی و رایگان منتشرش کنی؟`,
      followUpDm: `سلام مجدد ${name} جان، اون نمونه ریلز رایگان از «${sample}» هنوز آماده ارساله. اگه فرصت کردی بگو همین‌جا بفرستمش که کیفیت تدوین رو ببینی.`,
      offerMessage: `خوشحالم نمونه به دلت نشست! من ویدیوهای بلندت رو به شورتس/ریلزهای آماده انتشار تبدیل می‌کنم (انتخاب قلاب + کادربندی ۹:۱۶ + حذف سکوت‌ها + زیرنویس و B-Roll + تیتر و سئو).\n\nپکیج استارتر: ۱۲ کلیپ ماهانه — ۹۵ دلار (تتر)\nپکیج رشد: ۲۴ کلیپ ماهانه — ۱۷۰ دلار (تتر)\nاگه موافقی از اپیزود این هفته‌ات شروع کنیم؟`,
      recommendedPrice: '۹۵ تا ۱۷۰ دلار / تتر در ماه',
      generatedBy: 'template',
    };
  }

  return {
    audience: params.audience,
    coldDm: `سلام ${name} عزیز، محتوای «${sample}» رو دیدم؛ یک تکه خیلی خوبش رو به‌صورت شورتس/ریلز عمودی ۹:۱۶ با قلاب ۳ ثانیه اول، حذف مکث‌ها و تدوین تمیز آماده کردم.\n\nفقط به‌عنوان نمونه رایگان ساختم؛ اگه دوست داشتی بفرستم همین‌جا ببینی و اگه به دردت خورد بذاری توی پیجت؟`,
    followUpDm: `سلام دوباره ${name} عزیز، مزاحم وقتت نمی‌شم — فقط خواستم بگم فایل نمونه رایگان از «${sample}» آماده‌ست، هر وقت دوست داشتی بفرستم تا کیفیتش رو چک کنی.`,
    offerMessage: `دمت گرم که خوشت اومد! من ماهانه ویدیوهای بلند یا لایوهات رو کامل به ریلز/شورتس آماده انتشار تبدیل می‌کنم (انتخاب بهترین لحظه، ادیت ۹:۱۶، زیرنویس، افکت صوتی، کاور و تیتر).\n\nپکیج اقتصادی: ۱۲ ریلز در ماه — ۴.۵ میلیون تومان\nپکیج حرفه‌ای: ۲۴ ریلز در ماه — ۷.۸ میلیون تومان\nمی‌خوای با یک هفته تستی (۳ ریلز) شروع کنیم؟`,
    recommendedPrice: '۴.۵ تا ۷.۸ میلیون تومان در ماه',
    generatedBy: 'template',
  };
}

export async function generateClientPitchWithGemini(params: {
  audience: 'iran_creator' | 'diaspora_farsi' | 'english_global';
  clientName: string;
  sampleTitle?: string;
}): Promise<{
  audience: 'iran_creator' | 'diaspora_farsi' | 'english_global';
  coldDm: string;
  followUpDm: string;
  offerMessage: string;
  recommendedPrice: string;
  generatedBy: 'gemini' | 'template';
}> {
  const fallback = buildFallbackClientPitch(params);
  try {
    const ai = getAiClient();
    const lang =
      params.audience === 'english_global'
        ? 'natural concise English (no hype, confident freelancer tone)'
        : 'natural friendly Persian (respectful, direct, zero begging tone)';
    const pricingHint =
      params.audience === 'english_global'
        ? 'USD/USDT monthly retainer ($180–$350)'
        : params.audience === 'diaspora_farsi'
          ? 'USDT/USD monthly retainer ($95–$180)'
          : 'Toman monthly retainer (4M–8M Toman)';

    const prompt = `Write 3 short high-converting outreach messages for a short-form video clipping editor in ${lang}.
Target creator/channel: "${params.clientName || 'Creator'}"
Sample episode/video: "${params.sampleTitle || 'their latest episode'}"
Pricing benchmark: ${pricingHint}

Return valid JSON with exact keys:
- coldDm: short first DM offering the free 9:16 clip sample already made (max 55 words)
- followUpDm: polite 48h follow-up (max 35 words)
- offerMessage: concise monthly package offer after they reply positively (max 85 words)
- recommendedPrice: single line pricing label`;

    const response = await generateContentWithFallback(ai, {
      model: MODEL_NAME,
      contents: prompt,
      config: { responseMimeType: 'application/json' },
    });
    const text = (response.text || '').trim();
    if (!text) return fallback;
    const parsed = JSON.parse(text) as Partial<{
      coldDm: string;
      followUpDm: string;
      offerMessage: string;
      recommendedPrice: string;
    }>;
    if (!parsed.coldDm || !parsed.offerMessage) return fallback;
    return {
      audience: params.audience,
      coldDm: String(parsed.coldDm).trim(),
      followUpDm: String(parsed.followUpDm || fallback.followUpDm).trim(),
      offerMessage: String(parsed.offerMessage).trim(),
      recommendedPrice: String(parsed.recommendedPrice || fallback.recommendedPrice).trim(),
      generatedBy: 'gemini',
    };
  } catch {
    return fallback;
  }
}

export async function analyzeChannelRevenueWithGemini(params: {
  channelTitle: string;
  handle: string;
  targetUrl: string;
  recentTitles: string[];
}): Promise<ChannelRevenueAnalysis> {
  const baseline = estimateChannelRevenueHeuristic(params);
  try {
    const ai = getAiClient();
    const titlesList = params.recentTitles.slice(0, 10).map((t, i) => `${i + 1}. ${t}`).join('\n');
    const interaction = await createInteractionWithFallback(
      ai,
      {
        model: PRIMARY_MODEL,
        store: false,
        system_instruction:
          'You are a YouTube Shorts & Reels monetization strategist for an Iranian/global freelance video editor. Reply strictly in fluent Persian (except USD/USDT numbers) matching the JSON schema.',
        input: `Analyze this target YouTube channel for selling monthly short-form clipping retainers:
Channel Title: ${params.channelTitle}
Handle: ${params.handle}
URL: ${params.targetUrl}
Recent Long-Form Titles (${params.recentTitles.length}):
${titlesList || '(no titles fetched yet — base on channel topic/handle)'}

Return JSON evaluating monthly Shorts cadence, realistic retainer pricing (both Toman for Iran and USDT/USD for diaspora/global), estimated monthly views, readinessScore (55-98), 3 specific hook angles based on the actual episode titles, auditSummaryFa, and samplePitchHeadline.`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              estimatedMonthlyShorts: { type: 'integer' },
              suggestedPackageName: { type: 'string' },
              suggestedPriceToman: { type: 'string' },
              suggestedPriceUsd: { type: 'string' },
              estimatedMonthlyViewPotential: { type: 'string' },
              readinessScore: { type: 'integer' },
              auditSummaryFa: { type: 'string' },
              samplePitchHeadline: { type: 'string' },
              topHookAngles: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    hookLine: { type: 'string' },
                    whyItWorks: { type: 'string' },
                  },
                  required: ['title', 'hookLine', 'whyItWorks'],
                },
              },
            },
            required: [
              'estimatedMonthlyShorts',
              'suggestedPackageName',
              'suggestedPriceToman',
              'suggestedPriceUsd',
              'estimatedMonthlyViewPotential',
              'readinessScore',
              'auditSummaryFa',
              'samplePitchHeadline',
              'topHookAngles',
            ],
          },
        },
      },
      20000
    );

    const parsed = extractJsonObjectSafe<Partial<ChannelRevenueAnalysis>>(
      interaction.output_text || '',
      'تحلیل درآمد کانال هدف'
    );
    if (!parsed.auditSummaryFa || !Array.isArray(parsed.topHookAngles) || parsed.topHookAngles.length === 0) {
      return baseline;
    }

    return {
      ...baseline,
      estimatedMonthlyShorts: Math.max(
        8,
        Math.min(40, Number(parsed.estimatedMonthlyShorts) || baseline.estimatedMonthlyShorts)
      ),
      suggestedPackageName: String(parsed.suggestedPackageName || baseline.suggestedPackageName).trim(),
      suggestedPriceToman: String(parsed.suggestedPriceToman || baseline.suggestedPriceToman).trim(),
      suggestedPriceUsd: String(parsed.suggestedPriceUsd || baseline.suggestedPriceUsd).trim(),
      estimatedMonthlyViewPotential: String(
        parsed.estimatedMonthlyViewPotential || baseline.estimatedMonthlyViewPotential
      ).trim(),
      readinessScore: Math.max(
        50,
        Math.min(99, Number(parsed.readinessScore) || baseline.readinessScore)
      ),
      topHookAngles: parsed.topHookAngles.slice(0, 3).map((a) => ({
        title: String(a.title || 'ایده قلاب').trim(),
        hookLine: String(a.hookLine || '').trim(),
        whyItWorks: String(a.whyItWorks || '').trim(),
      })),
      auditSummaryFa: String(parsed.auditSummaryFa).trim(),
      samplePitchHeadline: String(parsed.samplePitchHeadline || baseline.samplePitchHeadline).trim(),
      generatedBy: 'gemini',
      analyzedAt: new Date().toISOString(),
    };
  } catch {
    return baseline;
  }
}

export interface GeneratedThumbnailResult {
  outPath: string;
  prompt: string;
  usedAi: boolean;
  modelUsed: string;
  warning?: string;
}

const IMAGE_MODEL_CANDIDATES = ['gemini-2.5-flash-image', 'gemini-3.1-flash-lite-image'] as const;

export async function generateViralShortsThumbnail(
  speakerFramePath: string,
  clipTopic: string,
  hookTitleFa: string,
  outPath: string,
  subBadge?: string,
  watermarkHandle?: string,
  options?: { variant?: 'A' | 'B'; customIdea?: string }
): Promise<GeneratedThumbnailResult> {
  if (!fs.existsSync(speakerFramePath)) {
    throw new Error('فریم مرجع چهره گوینده یافت نشد.');
  }

  const prompt = buildClickbaitThumbnailPrompt(clipTopic, hookTitleFa, options);
  const rawAiPath = `${outPath}.raw_ai.png`;
  const frameBase64 = fs.readFileSync(speakerFramePath).toString('base64');

  let aiSucceeded = false;
  let modelUsed = 'studio-grade-fallback';
  let lastErrorMsg = '';

  try {
    const ai = getAiClient();
    for (const model of IMAGE_MODEL_CANDIDATES) {
      try {
        const interaction = (await withTimeout(
          ai.interactions.create({
            model,
            input: [
              { type: 'image', data: frameBase64, mime_type: 'image/jpeg' },
              { type: 'text', text: prompt },
            ],
            response_format: { type: 'image', aspect_ratio: '9:16' } as Record<string, unknown>,
            store: false,
          } as Parameters<typeof ai.interactions.create>[0]),
          60000,
          `تولید تصویر تامبنیل (${model}) به سقف زمان ۶۰ ثانیه رسید.`
        )) as unknown as {
          output_image?: { data?: string; mime_type?: string };
          steps?: Array<{ content?: Array<{ type?: string; data?: string; mime_type?: string }> }>;
        };

        let imgBase64 = interaction?.output_image?.data || '';
        if (!imgBase64 && Array.isArray(interaction?.steps)) {
          for (const step of interaction.steps) {
            if (!Array.isArray(step?.content)) continue;
            for (const block of step.content) {
              if (block?.type === 'image' && block.data) {
                imgBase64 = block.data;
                break;
              }
            }
            if (imgBase64) break;
          }
        }

        if (imgBase64) {
          fs.mkdirSync(path.dirname(outPath), { recursive: true });
          fs.writeFileSync(rawAiPath, Buffer.from(imgBase64, 'base64'));
          aiSucceeded = true;
          modelUsed = model;
          break;
        }
        lastErrorMsg = `مدل ${model} داده‌ای برای تصویر برنگرداند.`;
      } catch (err: unknown) {
        lastErrorMsg = err instanceof Error ? err.message : String(err);
        console.warn(`[Thumbnail AI] ${model} failed: ${lastErrorMsg}`);
      }
    }
  } catch (err: unknown) {
    lastErrorMsg = err instanceof Error ? err.message : String(err);
  }

  try {
    if (aiSucceeded && fs.existsSync(rawAiPath)) {
      await compositePersianThumbnailText({
        baseImgPath: rawAiPath,
        hookTitleFa,
        outPath,
        subBadge,
        watermarkHandle,
        applyFallbackStudioGrade: false,
      });
      return { outPath, prompt, usedAi: true, modelUsed };
    }

    await compositePersianThumbnailText({
      baseImgPath: speakerFramePath,
      hookTitleFa,
      outPath,
      subBadge,
      watermarkHandle,
      applyFallbackStudioGrade: true,
    });
    return {
      outPath,
      prompt,
      usedAi: false,
      modelUsed: 'studio-grade-fallback',
      warning: lastErrorMsg
        ? `مدل تصویرسازی هوش مصنوعی در دسترس نبود (${formatGeminiErrorFa(lastErrorMsg)})؛ کاور با نورپردازی زمردی/طلایی روی فریم واقعی گوینده ساخته شد.`
        : 'کاور با نورپردازی زمردی/طلایی روی فریم واقعی گوینده ساخته شد.',
    };
  } finally {
    fs.rmSync(rawAiPath, { force: true });
  }
}

export interface ClipChatEditResponse {
  replyFa: string;
  hookHeadline?: string;
  startSec?: number;
  endSec?: number;
  settingsPatch?: {
    dynamicPunchZoom?: boolean;
    jumpCutSilence?: boolean;
    flashForwardHook?: boolean;
    captionPalette?: 'amber_pop' | 'cyan_punch' | 'pure_contrast';
    captionMotionStyle?: 'word_pop' | 'gold_box' | 'kinetic_bold' | 'clean_static';
    bannerStyle?: 'cinematic_dark' | 'viral_yellow' | 'modern_glass';
    audioMode?: 'clean_voice_sfx' | 'voice_sfx_bgm';
    showCtaOverlays?: boolean;
    showCallouts?: boolean;
    prependCoverFrame02s?: boolean;
  };
  subtitleEdits?: Array<{
    id: string;
    text: string;
  }>;
  addCallout?: {
    startSec: number;
    endSec: number;
    text: string;
    subtext?: string;
  };
  applySixProStickers?: boolean;
}

export async function applyClipChatEditWithGemini(params: {
  instruction: string;
  currentTimeSec: number;
  hookHeadline: string;
  startSec: number;
  endSec: number;
  subtitles: SubtitleSegment[];
}): Promise<ClipChatEditResponse> {
  const ai = getAiClient();
  const compactSubs = params.subtitles.slice(0, 40).map((s) => ({
    id: s.id,
    startSec: Math.round(s.startSec * 10) / 10,
    endSec: Math.round(s.endSec * 10) / 10,
    text: s.text,
  }));

  const prompt = `تو تدوینگر ارشد ویدیوهای شورتس ۹:۱۶ استودیو سهیل اقتصادی هستی.
کاربر می‌خواهد روی این شورتس یک تغییر فوری و دقیق انجام دهد. درخواست کاربر را به یک آبجکت JSON معتبر تبدیل کن.
قوانین مهم:
- فقط فیلدهایی را پر کن که کاربر صریحاً درخواست تغییرشان را داده است.
- اگر کاربر گفت «اینجا» یا «الان» یا «این ثانیه»، منظور ثانیه ${params.currentTimeSec.toFixed(1)} از ابتدای کلیپ است.
- در replyFa یک پاسخ کوتاه، گرم و شفاف فارسی بنویس که دقیقاً چه تغییری اعمال شد.
- هرگز متن اضافه بیرون از JSON ننویس.

وضعیت فعلی کلیپ:
- تیتر بالای ویدیو (hookHeadline): "${params.hookHeadline}"
- بازه اصلی اپیزود: ${params.startSec.toFixed(1)}s تا ${params.endSec.toFixed(1)}s
- زمان فعلی پلیر: ${params.currentTimeSec.toFixed(1)}s
- زیرنویس‌ها: ${JSON.stringify(compactSubs)}

درخواست کاربر:
"${params.instruction.trim()}"

خروجی فقط JSON با این ساختار اختیاری:
{
  "replyFa": "توضیح کوتاه فارسی",
  "hookHeadline": "تیتر جدید اختیاری",
  "startSec": 12.5,
  "endSec": 52.0,
  "settingsPatch": {
    "dynamicPunchZoom": true,
    "jumpCutSilence": true,
    "flashForwardHook": true,
    "captionPalette": "amber_pop" | "cyan_punch" | "pure_contrast",
    "captionMotionStyle": "word_pop" | "gold_box" | "kinetic_bold" | "clean_static",
    "bannerStyle": "cinematic_dark" | "viral_yellow" | "modern_glass",
    "audioMode": "clean_voice_sfx" | "voice_sfx_bgm",
    "showCtaOverlays": true,
    "showCallouts": true,
    "prependCoverFrame02s": true
  },
  "subtitleEdits": [{ "id": "...", "text": "..." }],
  "addCallout": { "startSec": 5.0, "endSec": 7.5, "text": "...", "subtext": "..." },
  "applySixProStickers": true
}`;

  const interaction = await createInteractionWithFallback(
    ai,
    {
      model: LITE_MODEL_NAME,
      input: prompt,
      store: false,
    },
    25000
  );

  const parsed = extractJsonObjectSafe<ClipChatEditResponse>(
    interaction.output_text || '',
    'ویرایش هوشمند شورتس'
  );

  return {
    replyFa: String(parsed.replyFa || 'تغییر درخواستی روی این شورتس اعمال شد.').trim(),
    hookHeadline: typeof parsed.hookHeadline === 'string' && parsed.hookHeadline.trim()
      ? parsed.hookHeadline.trim().slice(0, 90)
      : undefined,
    startSec: typeof parsed.startSec === 'number' && Number.isFinite(parsed.startSec)
      ? Math.max(0, parsed.startSec)
      : undefined,
    endSec: typeof parsed.endSec === 'number' && Number.isFinite(parsed.endSec)
      ? Math.max(5, parsed.endSec)
      : undefined,
    settingsPatch: parsed.settingsPatch && typeof parsed.settingsPatch === 'object'
      ? parsed.settingsPatch
      : undefined,
    subtitleEdits: Array.isArray(parsed.subtitleEdits)
      ? parsed.subtitleEdits
          .filter((e) => e && typeof e.id === 'string' && typeof e.text === 'string' && e.text.trim())
          .slice(0, 20)
      : undefined,
    addCallout:
      parsed.addCallout &&
      typeof parsed.addCallout.text === 'string' &&
      parsed.addCallout.text.trim()
        ? {
            startSec: Math.max(0, Number(parsed.addCallout.startSec) || params.currentTimeSec),
            endSec: Math.max(
              (Number(parsed.addCallout.startSec) || params.currentTimeSec) + 1.5,
              Number(parsed.addCallout.endSec) || params.currentTimeSec + 3
            ),
            text: parsed.addCallout.text.trim().slice(0, 48),
            subtext: typeof parsed.addCallout.subtext === 'string'
              ? parsed.addCallout.subtext.trim().slice(0, 60)
              : undefined,
          }
        : undefined,
    applySixProStickers: Boolean(parsed.applySixProStickers),
  };
}





