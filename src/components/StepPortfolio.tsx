import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Bot,
  Check,
  Copy,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Trophy,
} from 'lucide-react';
import type {
  AbVariantLabel,
  ClippedHistoryRecord,
  NextTopicRecommendation,
  PortfolioEntry,
} from '../shared/types';
import {
  buildPortfolioMetrics,
  computeAbVariantStats,
  computeNextTopicRecommendations,
  computePortfolioAnalytics,
  formatTimecode,
} from '../utils/clipMath';

interface StepPortfolioProps {
  portfolio: PortfolioEntry[];
  clippedHistory: ClippedHistoryRecord[];
  onAddPortfolioEntry: (entry: Omit<PortfolioEntry, 'id' | 'createdAt' | 'milestone'>) => void;
  onUpdatePortfolioViews: (id: string, views: number) => void;
  onUpdatePortfolioRetention?: (
    id: string,
    patch: { viewedVsSwipedPct?: number; avgPercentViewed?: number }
  ) => void;
  onDeletePortfolioEntry: (id: string) => void;
  onSyncYouTubeStats?: () => Promise<{ syncedCount: number; notice?: string }>;
}

export const StepPortfolio: React.FC<StepPortfolioProps> = ({
  portfolio,
  clippedHistory,
  onAddPortfolioEntry,
  onUpdatePortfolioViews,
  onUpdatePortfolioRetention,
  onDeletePortfolioEntry,
  onSyncYouTubeStats,
}) => {
  const [clipTitle, setClipTitle] = useState('');
  const [episodeTitle, setEpisodeTitle] = useState('');
  const [platform, setPlatform] = useState<'YouTube Shorts' | 'Instagram Reels' | 'TikTok'>(
    'YouTube Shorts'
  );
  const [category, setCategory] = useState('حکمت و بیزینس');
  const [publishedUrl, setPublishedUrl] = useState('');
  const [views, setViews] = useState('12000');
  const [viewedVsSwipedInput, setViewedVsSwipedInput] = useState('');
  const [avgPercentViewedInput, setAvgPercentViewedInput] = useState('');
  const [variantLabel, setVariantLabel] = useState<AbVariantLabel | ''>('');
  const [copiedSummary, setCopiedSummary] = useState(false);

  const [aiInsights, setAiInsights] = useState<{
    headline: string;
    winningPattern: string;
    nextClipFormula: string;
    actionSteps: string[];
    nextTopics?: NextTopicRecommendation[];
  } | null>(null);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [insightsError, setInsightsError] = useState<string | null>(null);
  const [syncingStats, setSyncingStats] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);

  const metrics = useMemo(() => buildPortfolioMetrics(portfolio), [portfolio]);
  const analytics = useMemo(() => computePortfolioAnalytics(portfolio), [portfolio]);
  const abComparison = useMemo(() => computeAbVariantStats(portfolio), [portfolio]);
  const nextTopicRecs = useMemo(
    () =>
      aiInsights?.nextTopics && aiInsights.nextTopics.length > 0
        ? aiInsights.nextTopics
        : computeNextTopicRecommendations(portfolio, analytics),
    [aiInsights, portfolio, analytics]
  );

  const maxBucketViews = useMemo(() => {
    const all = [
      ...analytics.byDuration,
      ...analytics.byPlatform,
      ...analytics.byCategory,
    ];
    return Math.max(1000, ...all.map((b) => b.avgViews));
  }, [analytics]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!clipTitle.trim()) return;
    const vwsVal = viewedVsSwipedInput.trim();
    const apvVal = avgPercentViewedInput.trim();
    onAddPortfolioEntry({
      episodeId: `manual-${Date.now()}`,
      episodeTitle: episodeTitle.trim() || 'اپیزود پادکست سهیل اقتصادی',
      clipTitle: clipTitle.trim(),
      startSec: 0,
      endSec: 42,
      platform,
      category,
      publishedUrl: publishedUrl.trim() || 'https://youtube.com/@SoheilEghtesadi-Official',
      views: Math.max(0, Number(views) || 0),
      viewedVsSwipedPct: vwsVal !== '' ? Math.max(0, Math.min(100, Number(vwsVal) || 0)) : undefined,
      avgPercentViewed: apvVal !== '' ? Math.max(0, Math.min(300, Number(apvVal) || 0)) : undefined,
      variantLabel: variantLabel || undefined,
    });
    setClipTitle('');
    setEpisodeTitle('');
    setPublishedUrl('');
    setViewedVsSwipedInput('');
    setAvgPercentViewedInput('');
    setVariantLabel('');
  };

  const handleRunAiAnalytics = async () => {
    setInsightsLoading(true);
    setInsightsError(null);
    try {
      const res = await fetch('/api/analytics/insights', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries: portfolio, summary: analytics }),
      });
      const data = await res.json();
      if (!res.ok || !data.insights) {
        throw new Error(data.error || 'تحلیل هوشمند پورتفولیو ناموفق بود.');
      }
      setAiInsights(data.insights);
    } catch (err) {
      setInsightsError(
        err instanceof Error ? err.message : 'خطا در دریافت تحلیل هوشمند جیمینای.'
      );
    } finally {
      setInsightsLoading(false);
    }
  };

  const handleCopyPitchSummary = () => {
    const lines = [
      'خلاصه پورتفولیو کلیپر رسمی سهیل اقتصادی (@SoheilEghtesadi-Official)',
      `تعداد کلیپ‌های تولید و منتشرشده: ${metrics.totalClips}`,
      `مجموع بازدید ثبت‌شده: ${metrics.totalViews.toLocaleString('fa-IR')}`,
      `تعداد کلیپ‌های عبور کرده از ۱۰۰ هزار ویو (+100K): ${metrics.hits100k}`,
      `امتیاز آمادگی تیم رسمی ۵٬۰۰۰ دلاری: ${metrics.readiness}/100`,
      '',
      'فهرست نمونه کارها:',
      ...portfolio.map(
        (p, i) =>
          `${i + 1}. ${p.clipTitle} | ${p.platform} | ${p.views.toLocaleString(
            'en-US'
          )} views (${p.milestone}) | ${p.publishedUrl}`
      ),
    ];
    void navigator.clipboard?.writeText(lines.join('\n'));
    setCopiedSummary(true);
    setTimeout(() => setCopiedSummary(false), 2000);
  };

  return (
    <div className="space-y-8 studio-enter">
      {/* Header & Pitch Export */}
      <div className="flex flex-col gap-3 border-b border-white/[0.08] pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-100">
            پورتفولیو رشد فن‌پیج و آنالیتیکس هوشمند +100K
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-400">
            رصد رکوردهای 10K / 50K / +100K ویو، نرخ Viewed vs Swiped و ماندگاری واقعی برای حلقه یادگیری ایجنت‌ها
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {onSyncYouTubeStats && (
            <button
              type="button"
              data-testid="sync-youtube-stats-btn"
              disabled={syncingStats}
              onClick={async () => {
                setSyncingStats(true);
                setSyncFeedback(null);
                try {
                  const res = await onSyncYouTubeStats();
                  setSyncFeedback(
                    res.notice ||
                      (res.syncedCount > 0
                        ? `آمار زنده ${res.syncedCount} شورتس از یوتیوب همگام‌سازی شد و در حلقه یادگیری ثبت گردید.`
                        : 'ویدیوی یوتیوبی منطبق برای همگام‌سازی یافت نشد.')
                  );
                } catch (err) {
                  setSyncFeedback(
                    err instanceof Error ? err.message : 'همگام‌سازی با یوتیوب ناموفق بود.'
                  );
                } finally {
                  setSyncingStats(false);
                }
              }}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-[#0E131D] px-4 py-2 text-xs sm:text-sm font-bold text-slate-100 hover:border-amber-400/60 hover:text-amber-300 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <RefreshCw
                className={`h-4 w-4 text-amber-400 ${syncingStats ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>
                {syncingStats ? 'در حال دریافت آمار...' : 'همگام‌سازی آمار زنده یوتیوب'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={handleCopyPitchSummary}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#F5A623] px-4 py-2 text-xs sm:text-sm font-black text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
          >
            {copiedSummary ? (
              <Check className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Copy className="h-4 w-4" aria-hidden="true" />
            )}
            <span>
              {copiedSummary
                ? 'خلاصه پورتفولیو کپی شد'
                : 'کپی خلاصه پورتفولیو برای تیم سهیل'}
            </span>
          </button>
        </div>
      </div>

      {syncFeedback && (
        <div
          role="status"
          data-testid="youtube-sync-feedback"
          className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs font-semibold text-amber-200"
        >
          {syncFeedback}
        </div>
      )}

      {/* 4-Column KPI Strip */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          { label: 'کل کلیپ‌های منتشرشده', value: metrics.totalClips.toLocaleString('fa-IR') },
          { label: 'مجموع بازدید (Views)', value: metrics.totalViews.toLocaleString('fa-IR') },
          {
            label: 'رکوردهای +100K ویو',
            value: metrics.hits100k.toLocaleString('fa-IR'),
            accent: true,
          },
          { label: 'آمادگی تیم ماهانه ۵K$', value: `${metrics.readiness}%` },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="studio-card p-4 space-y-1"
          >
            <div className="text-xs text-slate-400">{kpi.label}</div>
            <div
              className={`text-2xl font-black font-mono-num ${
                kpi.accent ? 'text-amber-400' : 'text-slate-100'
              }`}
            >
              {kpi.value}
            </div>
          </div>
        ))}
      </section>

      {/* AI-Powered Analytics Tracker Section */}
      <section
        data-testid="portfolio-analytics-section"
        className="studio-card p-5 space-y-5"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-amber-400" aria-hidden="true" />
            <div>
              <h2 className="text-base font-bold text-slate-100">
                آنالیتیکس عملکرد سبک قلاب، طول کلیپ و ماندگاری
              </h2>
              <p className="text-xs text-slate-400">
                بهترین بازه: <strong className="text-amber-300">{analytics.bestDurationLabel}</strong> · پلتفرم:{' '}
                <strong className="text-emerald-400">{analytics.bestPlatformLabel}</strong>
                {typeof analytics.avgViewedVsSwipedPct === 'number' && (
                  <>
                    {' '}
                    · ضداسواپ:{' '}
                    <strong className="font-mono-num text-amber-300">
                      {analytics.avgViewedVsSwipedPct}%
                    </strong>
                  </>
                )}
                {typeof analytics.avgPercentViewed === 'number' && (
                  <>
                    {' '}
                    · میانگین ماندگاری:{' '}
                    <strong className="font-mono-num text-sky-300">
                      {analytics.avgPercentViewed}%
                    </strong>
                  </>
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRunAiAnalytics}
            disabled={insightsLoading}
            data-testid="run-ai-analytics-btn"
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg border border-amber-500/50 bg-amber-500/10 px-4 py-2 text-xs font-bold text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            <span>
              {insightsLoading
                ? 'در حال تحلیل الگوهای وایرال...'
                : 'تحلیل هوشمند جیمینای برای فرمول +100K'}
            </span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          {/* Duration Buckets */}
          <div className="rounded-lg border border-slate-800 bg-[#0B0D12] p-4 space-y-3">
            <div className="text-xs font-bold text-slate-200">میانگین ویو بر اساس مدت کلیپ</div>
            <div className="space-y-2.5">
              {analytics.byDuration.map((b) => (
                <div key={b.label} className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-300">{b.label}</span>
                    <span className="font-mono-num text-amber-300">
                      {b.avgViews.toLocaleString('fa-IR')} ({b.count})
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-amber-400"
                      style={{
                        width: `${Math.min(100, Math.round((b.avgViews / maxBucketViews) * 100))}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Platform Breakdown */}
          <div className="rounded-lg border border-slate-800 bg-[#0B0D12] p-4 space-y-3">
            <div className="text-xs font-bold text-slate-200">عملکرد بر اساس پلتفرم</div>
            <div className="space-y-2.5">
              {analytics.byPlatform.map((b) => (
                <div key={b.label} className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-300">{b.label}</span>
                    <span className="font-mono-num text-emerald-400">
                      {b.avgViews.toLocaleString('fa-IR')} ({b.count})
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-emerald-400"
                      style={{
                        width: `${Math.min(100, Math.round((b.avgViews / maxBucketViews) * 100))}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Category Breakdown */}
          <div className="rounded-lg border border-slate-800 bg-[#0B0D12] p-4 space-y-3">
            <div className="text-xs font-bold text-slate-200">عملکرد موضوع و سبک قلاب</div>
            <div className="space-y-2.5">
              {analytics.byCategory.slice(0, 4).map((b) => (
                <div key={b.label} className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-300">{b.label}</span>
                    <span className="font-mono-num text-sky-400">
                      {b.avgViews.toLocaleString('fa-IR')} ({b.count})
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-sky-400"
                      style={{
                        width: `${Math.min(100, Math.round((b.avgViews / maxBucketViews) * 100))}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* A/B Hook Variant Comparison & AI Next-Topic Advisor */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div
            data-testid="ab-variant-comparison-card"
            className="rounded-xl border border-amber-500/30 bg-[#0B0D12] p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-extrabold text-amber-300">
                مقایسه علمی تست A/B قلاب (Flash-Forward مقابل شروع خطی)
              </div>
              <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-slate-200">
                {abComparison.winner === 'A_HOOK'
                  ? 'برنده: نسخه A'
                  : abComparison.winner === 'B_ORIGINAL'
                    ? 'برنده: نسخه B'
                    : abComparison.winner === 'TIE'
                      ? 'رقابت نزدیک'
                      : 'در انتظار داده'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {[abComparison.variantA, abComparison.variantB].map((bucket) => {
                const isWin = abComparison.winner === bucket.variant;
                return (
                  <div
                    key={bucket.variant}
                    className={`rounded-lg border p-3 space-y-1 ${
                      isWin
                        ? 'border-emerald-500/50 bg-emerald-500/10'
                        : 'border-white/[0.08] bg-[#10141D]'
                    }`}
                  >
                    <div className="text-[11px] font-bold text-slate-200">{bucket.label}</div>
                    <div className="text-base font-black font-mono-num text-amber-300">
                      {bucket.avgViews.toLocaleString('fa-IR')} ویو
                    </div>
                    <div className="text-[10px] text-slate-400 font-mono-num">
                      {bucket.count} کلیپ · ماندگاری:{' '}
                      {bucket.avgRetentionPct != null ? `${bucket.avgRetentionPct}%` : '--'}
                    </div>
                  </div>
                );
              })}
            </div>

            <p className="text-[11px] leading-relaxed text-slate-300">
              {abComparison.summaryFa}
            </p>
          </div>

          <div
            data-testid="next-topic-advisor-card"
            className="rounded-xl border border-sky-500/30 bg-[#0B0D12] p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-extrabold text-sky-300">
                پیشنهادگر هوشمند موضوع و فرمت کلیپ بعدی
              </div>
              <span className="text-[10px] font-bold text-slate-400">
                {aiInsights?.nextTopics?.length ? 'به‌روزشده با جیمینای' : 'بر اساس آمار پورتفولیو'}
              </span>
            </div>
            <div className="space-y-2">
              {nextTopicRecs.slice(0, 3).map((rec, idx) => (
                <div
                  key={`${rec.category}-${idx}`}
                  className="rounded-lg border border-white/[0.07] bg-[#10141D] p-2.5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-slate-100">{rec.topic}</span>
                    <span className="shrink-0 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-mono-num font-bold text-sky-300">
                      {rec.recommendedDurationSec}s · {rec.confidenceScore}%
                    </span>
                  </div>
                  <div className="text-[11px] text-amber-300/90">
                    فرمول قلاب: {rec.hookFormula}
                  </div>
                  <div className="text-[11px] text-slate-400 leading-snug">{rec.reason}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Strategist Learning Loop Banner */}
        <div
          data-testid="learning-loop-banner"
          className="flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-950/15 px-3.5 py-2.5 text-xs text-slate-200"
        >
          <Bot className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="leading-relaxed">
            <strong className="text-emerald-300">حلقه یادگیری خودکار ایجنت استراتژیست: </strong>
            الگوی برنده فعلی شما ({analytics.bestDurationLabel} · موضوع{' '}
            {analytics.byCategory[0]?.label || 'حکمت و بیزینس'}) در شکارهای بعدی به‌طور خودکار به جیمینای و شورای ۴ ایجنت منتقل می‌شود تا شانس عبور از +100K بیشتر شود.
          </div>
        </div>

        {insightsError && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200">
            {insightsError}
          </div>
        )}

        {aiInsights && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 space-y-2.5">
            <div className="text-sm font-black text-amber-300">{aiInsights.headline}</div>
            <p className="text-xs leading-relaxed text-slate-200">{aiInsights.winningPattern}</p>
            <div className="text-xs font-semibold text-emerald-300">
              فرمول کلیپ بعدی: {aiInsights.nextClipFormula}
            </div>
            <ul className="list-disc pr-5 space-y-1 text-xs text-slate-300">
              {aiInsights.actionSteps.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Add Entry Form + Published Table */}
        <section className="lg:col-span-8 studio-card p-5 space-y-5">
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <h2 className="text-base font-bold text-slate-100">
              دفترکل کلیپ‌های منتشرشده، مایلستون‌های ویو و ماندگاری واقعی شورتس
            </h2>
          </div>

          <form
            onSubmit={handleSubmit}
            className="grid grid-cols-1 gap-3 sm:grid-cols-12 border-b border-white/[0.08] pb-5"
          >
            <input
              type="text"
              value={clipTitle}
              onChange={(e) => setClipTitle(e.target.value)}
              placeholder="عنوان کلیپ (مثلاً: قانون ۹۰ ثانیه)"
              aria-label="عنوان کلیپ منتشرشده"
              className="sm:col-span-4 min-h-[42px] rounded-lg border border-white/[0.1] bg-[#090C12] px-3 text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
            />
            <select
              value={platform}
              onChange={(e) =>
                setPlatform(
                  e.target.value as 'YouTube Shorts' | 'Instagram Reels' | 'TikTok'
                )
              }
              aria-label="پلتفرم انتشار"
              className="sm:col-span-3 min-h-[42px] rounded-lg border border-white/[0.1] bg-[#090C12] px-3 text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
            >
              <option value="YouTube Shorts">YouTube Shorts</option>
              <option value="Instagram Reels">Instagram Reels</option>
              <option value="TikTok">TikTok</option>
            </select>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              aria-label="موضوع کلیپ"
              className="sm:col-span-3 min-h-[42px] rounded-lg border border-white/[0.1] bg-[#090C12] px-3 text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
            >
              <option value="حکمت و بیزینس">حکمت و بیزینس</option>
              <option value="داستان و شوخی">داستان و شوخی</option>
              <option value="تلنگر و چالش ذهن">تلنگر و چالش ذهن</option>
              <option value="خانواده و زندگی">خانواده و زندگی</option>
            </select>
            <input
              type="number"
              min={0}
              value={views}
              onChange={(e) => setViews(e.target.value)}
              placeholder="تعداد ویو"
              aria-label="تعداد بازدید"
              className="sm:col-span-2 min-h-[42px] rounded-lg border border-white/[0.1] bg-[#090C12] px-3 text-xs font-mono-num text-slate-100 focus:border-amber-400 focus:outline-none"
            />
            <input
              type="text"
              value={episodeTitle}
              onChange={(e) => setEpisodeTitle(e.target.value)}
              placeholder="نام اپیزود منبع (اختیاری)"
              aria-label="نام اپیزود منبع"
              className="sm:col-span-4 min-h-[40px] rounded-lg border border-white/[0.1] bg-[#090C12] px-3 text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
            />
            <input
              type="number"
              min={0}
              max={100}
              value={viewedVsSwipedInput}
              onChange={(e) => setViewedVsSwipedInput(e.target.value)}
              placeholder="دیده‌شده ٪"
              aria-label="درصد Viewed vs Swiped"
              className="sm:col-span-2 min-h-[40px] rounded-lg border border-white/[0.1] bg-[#090C12] px-2.5 text-xs font-mono-num text-slate-100 focus:border-amber-400 focus:outline-none"
            />
            <input
              type="number"
              min={0}
              max={300}
              value={avgPercentViewedInput}
              onChange={(e) => setAvgPercentViewedInput(e.target.value)}
              placeholder="ماندگاری ٪"
              aria-label="درصد میانگین ماندگاری"
              className="sm:col-span-2 min-h-[40px] rounded-lg border border-white/[0.1] bg-[#090C12] px-2.5 text-xs font-mono-num text-slate-100 focus:border-amber-400 focus:outline-none"
            />
            <select
              value={variantLabel}
              onChange={(e) => setVariantLabel(e.target.value as AbVariantLabel | '')}
              aria-label="نوع نسخه A/B"
              className="sm:col-span-2 min-h-[40px] rounded-lg border border-white/[0.1] bg-[#090C12] px-2 text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
            >
              <option value="">نوع نسخه (اختیاری)</option>
              <option value="A_HOOK">نسخه A (قلاب Flash-Forward)</option>
              <option value="B_ORIGINAL">نسخه B (اصلی بدون پرش)</option>
            </select>
            <input
              type="url"
              dir="ltr"
              value={publishedUrl}
              onChange={(e) => setPublishedUrl(e.target.value)}
              placeholder="https://youtube.com/shorts/..."
              aria-label="لینک کلیپ منتشرشده"
              className="sm:col-span-2 min-h-[40px] rounded-lg border border-white/[0.1] bg-[#090C12] px-3 text-xs font-mono-num text-slate-100 focus:border-amber-400 focus:outline-none"
            />
            <button
              type="submit"
              className="sm:col-span-12 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-[#F5A623] px-3 text-xs font-extrabold text-slate-950 hover:bg-amber-400 transition-colors"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>افزودن به پورتفولیو</span>
            </button>
          </form>

          <div className="space-y-2.5">
            {portfolio.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-col gap-3 rounded-lg border border-white/[0.07] bg-[#090C12] p-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-slate-100">{entry.clipTitle}</span>
                    {entry.variantLabel && (
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          entry.variantLabel === 'A_HOOK'
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-sky-500/20 text-sky-300'
                        }`}
                      >
                        {entry.variantLabel === 'A_HOOK' ? 'نسخه A (قلاب)' : 'نسخه B (اصلی)'}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span>{entry.platform}</span>
                    {entry.category && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{entry.category}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span
                      className={`font-mono-num font-bold ${
                        entry.milestone === '100K+'
                          ? 'text-amber-300'
                          : entry.milestone === '50K+'
                            ? 'text-emerald-400'
                            : 'text-slate-300'
                      }`}
                    >
                      مایلستون {entry.milestone}
                    </span>
                    {typeof entry.likes === 'number' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num text-emerald-400">
                          {entry.likes.toLocaleString('fa-IR')} لایک
                        </span>
                      </>
                    )}
                    {typeof entry.commentsCount === 'number' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num text-sky-400">
                          {entry.commentsCount.toLocaleString('fa-IR')} کامنت
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {onUpdatePortfolioRetention && (
                    <>
                      <label className="flex items-center gap-1 text-[10px] text-slate-400">
                        <span>اسواپ٪</span>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={entry.viewedVsSwipedPct ?? ''}
                          placeholder="--"
                          aria-label={`نرخ دیده شدن برای ${entry.clipTitle}`}
                          onChange={(e) => {
                            const raw = e.target.value;
                            onUpdatePortfolioRetention(entry.id, {
                              viewedVsSwipedPct:
                                raw === '' ? undefined : Math.max(0, Math.min(100, Number(raw))),
                            });
                          }}
                          className="w-14 min-h-[34px] rounded border border-white/[0.1] bg-[#0E131D] px-1.5 text-xs font-mono-num text-amber-300"
                        />
                      </label>
                      <label className="flex items-center gap-1 text-[10px] text-slate-400">
                        <span>ماندگاری٪</span>
                        <input
                          type="number"
                          min={0}
                          max={300}
                          value={entry.avgPercentViewed ?? ''}
                          placeholder="--"
                          aria-label={`میانگین ماندگاری برای ${entry.clipTitle}`}
                          onChange={(e) => {
                            const raw = e.target.value;
                            onUpdatePortfolioRetention(entry.id, {
                              avgPercentViewed:
                                raw === '' ? undefined : Math.max(0, Math.min(300, Number(raw))),
                            });
                          }}
                          className="w-14 min-h-[34px] rounded border border-white/[0.1] bg-[#0E131D] px-1.5 text-xs font-mono-num text-sky-300"
                        />
                      </label>
                    </>
                  )}
                  <input
                    type="number"
                    min={0}
                    step={500}
                    value={entry.views}
                    aria-label={`به‌روزرسانی ویو برای ${entry.clipTitle}`}
                    onChange={(e) =>
                      onUpdatePortfolioViews(entry.id, Math.max(0, Number(e.target.value)))
                    }
                    className="w-24 min-h-[36px] rounded border border-white/[0.1] bg-[#0E131D] px-2 text-xs font-mono-num text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => onDeletePortfolioEntry(entry.id)}
                    aria-label={`حذف ${entry.clipTitle}`}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded border border-white/[0.08] text-slate-400 hover:text-rose-400"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Deduplication Clipped History */}
        <section className="lg:col-span-4 studio-card p-5 space-y-4">
          <h2 className="text-base font-bold text-slate-100">
            تاریخچه ضد تکرار تایم‌کد اپیزودها
          </h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            بازه‌هایی که قبلاً کلپ یا منتشر شده‌اند اینجا ذخیره می‌شوند تا کلیپ تکراری ساخته نشود.
          </p>

          <div className="max-h-[420px] space-y-2 overflow-y-auto pl-1">
            {clippedHistory.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">
                هنوز تایم‌کدی در تاریخچه ثبت نشده است.
              </p>
            ) : (
              clippedHistory.map((item) => (
                <div
                  key={item.id}
                  className="rounded-lg border border-slate-800 bg-[#0B0D12] p-3 space-y-1"
                >
                  <div className="text-xs font-bold text-slate-100">{item.hookHeadline}</div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 font-mono-num">
                    <span>
                      {formatTimecode(item.startSec)} – {formatTimecode(item.endSec)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="text-emerald-400">
                      {item.status === 'published' ? 'منتشرشده' : 'کلپ‌شده'}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
