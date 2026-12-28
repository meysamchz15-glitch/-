import type { EditorSettings, TransformativeEditConfig } from '../shared/types';

export interface TransformativeAgentSpec {
  id: string;
  name: string;
  role: string;
  ffmpegAction: string;
  configKey: keyof Pick<
    TransformativeEditConfig,
    | 'pacingTrimTight'
    | 'autoColorGrade'
    | 'dynamicFraming'
    | 'subtleFilmTexture'
    | 'audioMasterBoost'
    | 'forceHookAndCallouts'
    | 'sourceAttributionBadge'
  >;
}

export const TRANSFORMATIVE_AGENTS: TransformativeAgentSpec[] = [
  {
    id: 'framing_pacing',
    name: 'ایجنت ریتم و قاب',
    role: 'برش مکث‌های مرده و کادربندی ۹:۱۶ پویا',
    ffmpegAction: 'Jump-Cut خودکار سکوت‌ها + زوم ضربتی متناوب 1.00x / 1.10x روی چهره گوینده',
    configKey: 'dynamicFraming',
  },
  {
    id: 'color_grade',
    name: 'ایجنت رنگ سینمایی',
    role: 'بازتعریف پالت رنگی و کنتراست اصیل',
    ffmpegAction: 'تنظیم contrast / saturation / colorbalance در FFmpeg برای هویت بصری متمایز',
    configKey: 'autoColorGrade',
  },
  {
    id: 'film_texture',
    name: 'ایجنت بافت و قاب بصری',
    role: 'وینیت و تکسچر ظریف فیلم',
    ffmpegAction: 'اعمال vignette ملایم + بافت ظریف grain برای ظاهر حرفه‌ای استودیویی',
    configKey: 'subtleFilmTexture',
  },
  {
    id: 'audio_master',
    name: 'ایجنت مسترینگ صدا',
    role: 'شفاف‌سازی دیالوگ و بالانس استاندارد',
    ffmpegAction: 'highpass 80Hz + حضور فرکانس صدا + کمپرسور ملایم + تراز -14 LUFS',
    configKey: 'audioMasterBoost',
  },
  {
    id: 'value_layers',
    name: 'ایجنت گرافیک و منبع',
    role: 'قلاب، زیرنویس، B-Roll و درج نام منبع',
    ffmpegAction: 'نصب خودکار نشان منبع (Attribution) + قلاب ۳ ثانیه + کال‌اوت و نوار پیشرفت',
    configKey: 'sourceAttributionBadge',
  },
];

export const DEFAULT_TRANSFORMATIVE_CONFIG: TransformativeEditConfig = {
  enabled: false,
  autoColorGrade: true,
  dynamicFraming: true,
  subtleFilmTexture: true,
  audioMasterBoost: true,
  audioMicroShift: true,
  antiRepeatMotion: true,
  sourceAttributionBadge: true,
  sourceAttributionLabel: '',
  pacingTrimTight: true,
  forceHookAndCallouts: true,
  originalAngleNote: '',
  licenseConfirmed: false,
};

export interface TransformativeCheckItem {
  id: string;
  label: string;
  passed: boolean;
  hint: string;
}

export interface TransformativeReadinessReport {
  scorePct: number;
  level: 'strong' | 'moderate' | 'minimal';
  levelLabelFa: string;
  checks: TransformativeCheckItem[];
  policyDisclaimerFa: string;
}

export function evaluateTransformativeReadiness(params: {
  config?: TransformativeEditConfig;
  hasSubtitles?: boolean;
  hasBroll?: boolean;
  sourceChannelLabel?: string;
}): TransformativeReadinessReport {
  const cfg = params.config ?? DEFAULT_TRANSFORMATIVE_CONFIG;
  const active = Boolean(cfg.enabled);
  const hasCredit = Boolean(
    active &&
      cfg.sourceAttributionBadge &&
      (cfg.sourceAttributionLabel?.trim() || params.sourceChannelLabel?.trim())
  );

  const checks: TransformativeCheckItem[] = [
    {
      id: 'framing_pacing',
      label: 'تغییر قاب ۹:۱۶، زوم پویا و حذف سکوت‌ها',
      passed: active && (cfg.dynamicFraming || cfg.pacingTrimTight),
      hint: 'باعث تفاوت ساختاری و افزایش ماندگاری مخاطب می‌شود.',
    },
    {
      id: 'color_texture',
      label: 'رنگ‌بندی سینمایی و بافت بصری جدید',
      passed: active && (cfg.autoColorGrade || cfg.subtleFilmTexture),
      hint: 'هویت بصری کانال خودت را از فایل خام متمایز می‌کند.',
    },
    {
      id: 'audio_master',
      label: 'مسترینگ شفاف صدای گوینده (-14 LUFS)',
      passed: active && cfg.audioMasterBoost,
      hint: 'حذف بم اضافی و تقویت وضوح دیالوگ برای موبایل.',
    },
    {
      id: 'value_add',
      label: 'لایه‌های ارزش افزوده (قلاب، کال‌اوت، زیرنویس/B-Roll)',
      passed: active && (cfg.forceHookAndCallouts || Boolean(params.hasSubtitles) || Boolean(params.hasBroll)),
      hint: 'افزودن متن و گرافیک توضیحی کلید اصلی خروج از محتوای تکراری است.',
    },
    {
      id: 'attribution',
      label: 'درج نشان منبع (Attribution) و یادداشت زاویه دید',
      passed: hasCredit,
      hint: 'نام سازنده اصلی روی ویدیو شفافیت را حفظ می‌کند.',
    },
    {
      id: 'anti_fingerprint_motion',
      label: 'فینگرپرینت صوتی ظریف و حرکت پیوسته کادر (Shield Pro)',
      passed: active && (cfg.audioMicroShift !== false || cfg.antiRepeatMotion !== false),
      hint: 'تغییر ریز امواج صدا و نفس‌گیری کادر برای خروج کامل از الگوی کپی‌رایت خودکار.',
    },
    {
      id: 'rights_review',
      label: 'تأیید مجوز استفاده / بررسی کپی‌رایت موسیقی',
      passed: Boolean(cfg.licenseConfirmed),
      hint: 'تغییر فنی جایگزین مجوز صاحب اثر یا موسیقی دارای کپی‌رایت نیست.',
    },
  ];

  const passedCount = checks.filter((c) => c.passed).length;
  const scorePct = Math.round((passedCount / checks.length) * 100);
  const level = scorePct >= 80 ? 'strong' : scorePct >= 50 ? 'moderate' : 'minimal';
  const levelLabelFa =
    level === 'strong'
      ? 'تحول محتوایی قوی'
      : level === 'moderate'
        ? 'تحول متوسط — قابل تقویت'
        : 'خام / ریسک بالای محتوای تکراری';

  return {
    scorePct,
    level,
    levelLabelFa,
    checks,
    policyDisclaimerFa:
      'این حالت با تدوین اصیل و افزودن ارزش گرافیکی/صوتی ریسک «محتوای تکراری» یوتیوب را کاهش می‌دهد، اما هیچ ادیتی جایگزین مجوز رسمی برای موسیقی یا ویدیوهای دارای کپی‌رایت نیست.',
  };
}

export function applyTransformativeConfigToSettings(
  base: EditorSettings,
  config: TransformativeEditConfig
): EditorSettings {
  if (!config.enabled) {
    return {
      ...base,
      transformativeEdit: config,
    };
  }
  return {
    ...base,
    dynamicPunchZoom: config.dynamicFraming ? true : base.dynamicPunchZoom,
    jumpCutSilence: config.pacingTrimTight ? true : base.jumpCutSilence,
    flashForwardHook: config.forceHookAndCallouts ? true : base.flashForwardHook,
    showCallouts: config.forceHookAndCallouts ? true : base.showCallouts,
    showProgressBar: config.forceHookAndCallouts ? true : base.showProgressBar,
    showVisualCues: config.forceHookAndCallouts ? true : base.showVisualCues,
    showCtaOverlays: config.forceHookAndCallouts ? true : base.showCtaOverlays,
    normalizeLufs: config.audioMasterBoost ? true : base.normalizeLufs,
    enableFilmGrain: config.subtleFilmTexture ? true : base.enableFilmGrain,
    transformativeEdit: config,
  };
}
