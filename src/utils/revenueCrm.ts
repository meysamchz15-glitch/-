import type {
  ChannelRevenueAnalysis,
  CrmLead,
  CrmLeadStage,
  SampleAuditPack,
} from '../shared/types';

export const CRM_STAGE_ORDER: CrmLeadStage[] = [
  'new',
  'sample_sent',
  'negotiating',
  'active_client',
  'archived',
];

export const CRM_STAGE_LABELS: Record<CrmLeadStage, string> = {
  new: 'سرنخ جدید',
  sample_sent: 'نمونه ارسالی',
  negotiating: 'در حال مذاکره',
  active_client: 'مشتری فعال',
  archived: 'بایگانی',
};

export function getNextCrmStage(current: CrmLeadStage): CrmLeadStage {
  const idx = CRM_STAGE_ORDER.indexOf(current);
  if (idx < 0 || idx >= CRM_STAGE_ORDER.length - 1) return 'new';
  return CRM_STAGE_ORDER[idx + 1];
}

export function isCrmFollowUpOverdue(
  nextFollowUpDate: string,
  stage: CrmLeadStage,
  todayYmd = new Date().toISOString().slice(0, 10)
): boolean {
  if (!nextFollowUpDate || stage === 'active_client' || stage === 'archived') {
    return false;
  }
  const normalized = nextFollowUpDate.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return false;
  return normalized <= todayYmd;
}

export interface CrmPipelineStats {
  totalLeads: number;
  activeClients: number;
  negotiatingCount: number;
  overdueFollowUps: number;
  monthlyActiveToman: number;
  monthlyActiveUsdt: number;
  pipelinePotentialToman: number;
  pipelinePotentialUsdt: number;
}

export function computeCrmPipelineStats(
  leads: CrmLead[],
  todayYmd = new Date().toISOString().slice(0, 10)
): CrmPipelineStats {
  let activeClients = 0;
  let negotiatingCount = 0;
  let overdueFollowUps = 0;
  let monthlyActiveToman = 0;
  let monthlyActiveUsdt = 0;
  let pipelinePotentialToman = 0;
  let pipelinePotentialUsdt = 0;

  for (const lead of leads) {
    if (lead.stage === 'archived') continue;
    const val = Math.max(0, Number(lead.dealValue) || 0);
    if (isCrmFollowUpOverdue(lead.nextFollowUpDate, lead.stage, todayYmd)) {
      overdueFollowUps += 1;
    }
    if (lead.stage === 'active_client') {
      activeClients += 1;
      if (lead.currency === 'USDT') monthlyActiveUsdt += val;
      else monthlyActiveToman += val;
    } else {
      if (lead.stage === 'negotiating') negotiatingCount += 1;
      if (lead.currency === 'USDT') pipelinePotentialUsdt += val;
      else pipelinePotentialToman += val;
    }
  }

  return {
    totalLeads: leads.filter((l) => l.stage !== 'archived').length,
    activeClients,
    negotiatingCount,
    overdueFollowUps,
    monthlyActiveToman,
    monthlyActiveUsdt,
    pipelinePotentialToman,
    pipelinePotentialUsdt,
  };
}

export function estimateChannelRevenueHeuristic(params: {
  channelTitle: string;
  handle: string;
  targetUrl: string;
  recentTitles: string[];
}): ChannelRevenueAnalysis {
  const count = params.recentTitles.length;
  const isFarsi = /[\u0600-\u06FF]/.test(
    `${params.channelTitle} ${params.recentTitles.join(' ')}`
  );
  const estimatedMonthlyShorts = count >= 8 ? 24 : count >= 4 ? 16 : 12;
  const suggestedPackageName =
    estimatedMonthlyShorts >= 20
      ? 'پکیج رشد ماهانه (۲۴ شورتس + کاور و سئو)'
      : 'پکیج استارتر ماهانه (۱۲ تا ۱۶ شورتس)';

  const suggestedPriceToman =
    estimatedMonthlyShorts >= 20 ? '۷,۸۰۰,۰۰۰ تومان / ماه' : '۴,۵۰۰,۰۰۰ تومان / ماه';
  const suggestedPriceUsd = isFarsi
    ? estimatedMonthlyShorts >= 20
      ? '$170 / ماه (USDT)'
      : '$95 / ماه (USDT)'
    : estimatedMonthlyShorts >= 20
      ? '$320 / mo (USDT/USD)'
      : '$180 / mo (USDT/USD)';

  const estimatedMonthlyViewPotential =
    estimatedMonthlyShorts >= 20 ? '۱۸۰K تا ۴۵۰K ویو ارگانیک/ماه' : '۶۰K تا ۱۸۰K ویو ارگانیک/ماه';
  const readinessScore = Math.min(96, Math.max(64, 62 + count * 2));

  const sample1 = params.recentTitles[0] || 'اپیزود جدید کانال';
  const sample2 = params.recentTitles[1] || 'موضوع اصلی مخاطبان';

  const topHookAngles = [
    {
      title: 'قلاب ۳ ثانیه اول با تضاد ذهنی',
      hookLine: `چرا ۹۰٪ آدم‌ها درباره «${sample1.slice(0, 42)}» اشتباه فکر می‌کنن؟`,
      whyItWorks: 'کنجکاوی فوری ایجاد می‌کند و جلوی اسوایپ در ثانیه ۱ تا ۳ را می‌گیرد.',
    },
    {
      title: 'قلاب عدد و نتیجه ملموس',
      hookLine: `این اشتباه تکراری درباره «${sample2.slice(0, 38)}» کل درآمدت رو قفل می‌کنه!`,
      whyItWorks: 'مخاطب با یک ریسک مشخص و وعده راه‌حل ۲۵ ثانیه‌ای تا انتها می‌ماند.',
    },
    {
      title: 'قلاب دیالوگ داستانی + زیرنویس کینتیک',
      hookLine: 'یه جمله کلیدی از دل پادکست که با تایپوگرافی طلایی و B-Roll بولد می‌شود.',
      whyItWorks: 'میانگین درصد تماشا (Avg % Viewed) را برای الگوریتم شورتس بالا می‌برد.',
    },
  ];

  return {
    channelTitle: params.channelTitle || 'کانال هدف',
    handle: params.handle || '@target',
    targetUrl: params.targetUrl,
    videoCountAnalyzed: count,
    estimatedMonthlyShorts,
    suggestedPackageName,
    suggestedPriceToman,
    suggestedPriceUsd,
    estimatedMonthlyViewPotential,
    readinessScore,
    topHookAngles,
    auditSummaryFa: `کانال «${params.channelTitle}» با ${count || 'چند'} ویدیوی بلند اخیر پتانسیل بالایی برای تبدیل به ${estimatedMonthlyShorts} شورتس ۹:۱۶ ماهانه با سپر تحول‌آفرین دارد.`,
    samplePitchHeadline: `پیشنهاد تبدیل اپیزودهای «${params.channelTitle}» به ${estimatedMonthlyShorts} شورتس وایرال در ماه`,
    generatedBy: 'heuristic',
    analyzedAt: new Date().toISOString(),
  };
}

export function buildSampleAuditPack(analysis: ChannelRevenueAnalysis): SampleAuditPack {
  const hookIdeas = analysis.topHookAngles.map((h) => `${h.title}: «${h.hookLine}»`);
  const shieldGuarantees = [
    'تدوین تحول‌آفرین کامل: قلاب ۳ ثانیه، کادربندی پویا ۹:۱۶، حذف مکث‌ها و B-Roll اختصاصی',
    'زیرنویس کینتیک فارسی همگام با صدا در ناحیه امن YouTube Shorts و Instagram Reels',
    'مسترینگ استاندارد صدا (-14 LUFS) + موسیقی بدون کپی‌رایت با داکینگ خودکار روی دیالوگ',
    'پکیج کامل تیتر سئو دوزبانه (فارسی/انگلیسی)، کپشن، تگ و کاور آماده انتشار',
  ];

  const markdownReport = [
    `# گزارش ممیزی و بسته نمونه شورتس — ${analysis.channelTitle}`,
    `لینک کانال: ${analysis.targetUrl || analysis.handle}`,
    '',
    `## خلاصه فرصت رشد`,
    analysis.auditSummaryFa,
    `- ظرفیت پیشنهادی تولید: ${analysis.estimatedMonthlyShorts} شورتس در ماه`,
    `- پتانسیل بازدید ماهانه: ${analysis.estimatedMonthlyViewPotential}`,
    `- امتیاز آمادگی کانال برای شورتس: ${analysis.readinessScore}/100`,
    '',
    `## ۳ ایده قلاب آماده تست از آخرین ویدیوها`,
    ...hookIdeas.map((line, i) => `${i + 1}. ${line}`),
    '',
    `## استاندارد تدوین و ایمنی درآمدزایی`,
    ...shieldGuarantees.map((line) => `- ${line}`),
    '',
    `## پیشنهاد همکاری ماهانه (${analysis.suggestedPackageName})`,
    `- نرخ داخل ایران: ${analysis.suggestedPriceToman}`,
    `- نرخ خارج از کشور (تتر/دلار): ${analysis.suggestedPriceUsd}`,
  ].join('\n');

  return {
    channelTitle: analysis.channelTitle,
    handle: analysis.handle,
    targetUrl: analysis.targetUrl,
    executiveSummary: analysis.auditSummaryFa,
    hookIdeas,
    shieldGuarantees,
    recommendedTierFa: analysis.suggestedPriceToman,
    recommendedTierUsd: analysis.suggestedPriceUsd,
    markdownReport,
  };
}
