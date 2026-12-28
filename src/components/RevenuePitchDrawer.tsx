import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  Briefcase,
  Calendar,
  Check,
  CheckCircle2,
  Circle,
  Copy,
  DollarSign,
  Download,
  FileText,
  Loader2,
  Plus,
  Send,
  Sparkles,
  Trash2,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react';
import type {
  ChannelRevenueAnalysis,
  ClientPitchAudience,
  ClientPitchResult,
  CrmCurrency,
  CrmLead,
  CrmLeadStage,
  SampleAuditPack,
  SavedChannel,
} from '../shared/types';
import {
  CRM_STAGE_LABELS,
  CRM_STAGE_ORDER,
  computeCrmPipelineStats,
  getNextCrmStage,
  isCrmFollowUpOverdue,
} from '../utils/revenueCrm';

interface RevenuePitchDrawerProps {
  open: boolean;
  onClose: () => void;
  defaultClientName?: string;
  defaultSampleTitle?: string;
  defaultChannelUrl?: string;
  savedChannels?: SavedChannel[];
}

type DrawerTab = 'analyzer' | 'pitch' | 'crm' | 'pricing';

const CHECKLIST_KEY = 'soheil_revenue_checklist_v1';

const FIRST_CLIENT_STEPS = [
  { id: 'sample', label: '۳ نمونه شورتس ۹:۱۶ حرفه‌ای از کانال هدف بساز' },
  { id: 'list', label: '۱۰ تا ۱۵ پادکستر یا پیج (ایران + خارج) لیست کن' },
  { id: 'dm', label: 'پیام اول + بسته نمونه رایگان رو بدون اصرار بفرست' },
  { id: 'followup', label: 'بعد از ۴۸ ساعت پیگیری کوتاه بفرست' },
  { id: 'close', label: 'اولین پکیج ماهانه (تومان یا تتر) رو توی CRM ثبت و نهایی کن' },
];

const PRICING_PACKS = [
  {
    id: 'iran-starter',
    title: 'پکیج اقتصادی (داخل ایران)',
    price: '۴.۵ میلیون تومان / ماه',
    items: '۱۲ ریلز/شورتس ۹:۱۶ · حذف سکوت‌ها · زیرنویس و تیتر · کاور اختصاصی',
    copyText:
      'پکیج اقتصادی تولید ریلز و شورتس:\n• ۱۲ ویدیوی ۹:۱۶ آماده انتشار در ماه\n• انتخاب بهترین لحظه‌ها از ویدیوی بلند شما\n• تدوین ریتمیک، زیرنویس فارسی، افکت صوتی و تیتر وایرال\n• سرمایه‌گذاری ماهانه: ۴.۵ میلیون تومان',
  },
  {
    id: 'iran-pro',
    title: 'پکیج رشد (داخل ایران)',
    price: '۷.۸ میلیون تومان / ماه',
    items: '۲۴ ریلز/شورتس · B-Roll و کال‌اوت · مستر صدا -14 LUFS · سئو دوگانه',
    copyText:
      'پکیج رشد ریلز و شورتس:\n• ۲۴ ویدیوی ۹:۱۶ حرفه‌ای در ماه\n• B-Roll کمکی، کال‌اوت گرافیکی و قلاب ۳ ثانیه اول\n• مسترینگ صدای استاندارد و پکیج تیتر/کپشن/هشتگ\n• سرمایه‌گذاری ماهانه: ۷.۸ میلیون تومان',
  },
  {
    id: 'diaspora-usdt',
    title: 'فارسی خارج از کشور (تتری/دلاری)',
    price: '$95 – $170 / month (USDT)',
    items: '۱۲ تا ۲۴ کلیپ ماهانه · تحویل آماده آپلود · تسویه راحت با تتر',
    copyText:
      'پکیج ماهانه تبدیل پادکست و یوتیوب به شورتس/ریلز:\n• استارتر: ۱۲ کلیپ — ۹۵ دلار (USDT)\n• رشد: ۲۴ کلیپ — ۱۷۰ دلار (USDT)\nشامل انتخاب قلاب، زیرنویس، کادربندی ۹:۱۶، B-Roll و تیتر آماده انتشار.',
  },
  {
    id: 'global-usd',
    title: 'Global English Creators (USD)',
    price: '$180 – $320 / month',
    items: '12–24 vertical Shorts/Reels · hooks, captions, B-roll & audio master',
    copyText:
      'Short-Form Repurposing Retainer:\n• Starter: 12 clips/mo — $180\n• Growth: 24 clips/mo — $320\nIncludes hook selection, 9:16 reframing, jump-cuts, captions, B-roll & -14 LUFS audio master.\nPayment: USDT (TRC20/ERC20) or PayPal/Wise.',
  },
];

export const RevenuePitchDrawer: React.FC<RevenuePitchDrawerProps> = ({
  open,
  onClose,
  defaultClientName = '',
  defaultSampleTitle = '',
  defaultChannelUrl = '',
  savedChannels = [],
}) => {
  const [tab, setTab] = useState<DrawerTab>('analyzer');

  // Target Channel Revenue Analyzer & Sample Audit Pack state
  const [analyzerInput, setAnalyzerInput] = useState(defaultChannelUrl || '@SoheilEghtesadi-Official');
  const [analyzingChannel, setAnalyzingChannel] = useState(false);
  const [analyzerError, setAnalyzerError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<ChannelRevenueAnalysis | null>(null);
  const [auditPack, setAuditPack] = useState<SampleAuditPack | null>(null);

  // Outreach Pitch state
  const [audience, setAudience] = useState<ClientPitchAudience>('diaspora_farsi');
  const [clientName, setClientName] = useState(defaultClientName);
  const [sampleTitle, setSampleTitle] = useState(defaultSampleTitle);
  const [loadingPitch, setLoadingPitch] = useState(false);
  const [pitch, setPitch] = useState<ClientPitchResult | null>(null);
  const [pitchError, setPitchError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Client CRM state
  const [crmLeads, setCrmLeads] = useState<CrmLead[]>([]);
  const [crmLoading, setCrmLoading] = useState(false);
  const [crmError, setCrmError] = useState<string | null>(null);
  const [crmFilterStage, setCrmFilterStage] = useState<'all' | CrmLeadStage>('all');
  const [showAddLeadForm, setShowAddLeadForm] = useState(false);
  const [leadName, setLeadName] = useState('');
  const [leadHandle, setLeadHandle] = useState('');
  const [leadPlatform, setLeadPlatform] = useState<CrmLead['platform']>('YouTube');
  const [leadValue, setLeadValue] = useState('7800000');
  const [leadCurrency, setLeadCurrency] = useState<CrmCurrency>('TOMAN');
  const [leadFollowUpDate, setLeadFollowUpDate] = useState(
    () => new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10)
  );
  const [leadNotes, setLeadNotes] = useState('');
  const [crmSavedNotice, setCrmSavedNotice] = useState<string | null>(null);

  // Checklist state
  const [checkedIds, setCheckedIds] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = localStorage.getItem(CHECKLIST_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    if (defaultClientName) setClientName((prev) => prev || defaultClientName);
    if (defaultSampleTitle) setSampleTitle((prev) => prev || defaultSampleTitle);
    if (defaultChannelUrl) setAnalyzerInput((prev) => prev || defaultChannelUrl);
  }, [defaultClientName, defaultSampleTitle, defaultChannelUrl]);

  useEffect(() => {
    try {
      localStorage.setItem(CHECKLIST_KEY, JSON.stringify(checkedIds));
    } catch {
      // ignore storage errors
    }
  }, [checkedIds]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const loadCrm = async () => {
      setCrmLoading(true);
      try {
        const res = await fetch('/api/revenue/crm');
        const data = await res.json();
        if (active && Array.isArray(data.leads)) {
          setCrmLeads(data.leads as CrmLead[]);
        }
      } catch {
        // Ignore transient offline read
      } finally {
        if (active) setCrmLoading(false);
      }
    };
    void loadCrm();
    return () => {
      active = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const crmStats = useMemo(() => computeCrmPipelineStats(crmLeads), [crmLeads]);

  const filteredLeads = useMemo(() => {
    if (crmFilterStage === 'all') return crmLeads.filter((l) => l.stage !== 'archived');
    return crmLeads.filter((l) => l.stage === crmFilterStage);
  }, [crmLeads, crmFilterStage]);

  if (!open) return null;

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800);
    } catch {
      setPitchError('کپی خودکار ناموفق بود؛ متن را دستی انتخاب و کپی کنید.');
    }
  };

  const handleAnalyzeChannel = async () => {
    const clean = analyzerInput.trim();
    if (!clean) return;
    setAnalyzingChannel(true);
    setAnalyzerError(null);
    try {
      const res = await fetch('/api/revenue/analyze-channel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urlOrHandle: clean }),
      });
      const data = await res.json();
      if (!res.ok || !data.analysis) {
        throw new Error(data.error || 'تحلیل درآمد کانال انجام نشد.');
      }
      setAnalysis(data.analysis as ChannelRevenueAnalysis);
      setAuditPack((data.auditPack as SampleAuditPack) || null);
      setClientName(data.analysis.channelTitle || clientName);
      if (data.analysis.topHookAngles?.[0]?.title) {
        setSampleTitle(data.analysis.topHookAngles[0].title);
      }
    } catch (err) {
      setAnalyzerError(err instanceof Error ? err.message : 'خطا در تحلیل کانال هدف.');
    } finally {
      setAnalyzingChannel(false);
    }
  };

  const handleDownloadAuditPack = () => {
    if (!auditPack) return;
    const blob = new Blob([auditPack.markdownReport], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `client-audit-${(auditPack.handle || 'channel').replace(/[^a-zA-Z0-9_-]/g, '')}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleSaveAnalysisToCrm = async () => {
    if (!analysis) return;
    setCrmError(null);
    try {
      const res = await fetch('/api/revenue/crm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: analysis.channelTitle,
          handleOrUrl: analysis.targetUrl || analysis.handle,
          platform: 'YouTube',
          stage: 'new',
          dealValue: analysis.estimatedMonthlyShorts >= 20 ? 7800000 : 4500000,
          currency: 'TOMAN',
          notes: `${analysis.suggestedPackageName} · امتیاز ${analysis.readinessScore}/100`,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'ثبت سرنخ ناموفق بود.');
      if (Array.isArray(data.leads)) setCrmLeads(data.leads as CrmLead[]);
      setCrmSavedNotice(`«${analysis.channelTitle}» به لیست پیگیری مشتریان اضافه شد.`);
      setTimeout(() => setCrmSavedNotice(null), 3500);
      setTab('crm');
    } catch (err) {
      setCrmError(err instanceof Error ? err.message : 'ثبت مشتری انجام نشد.');
    }
  };

  const handleGeneratePitch = async () => {
    setLoadingPitch(true);
    setPitchError(null);
    try {
      const res = await fetch('/api/revenue/pitch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audience,
          clientName: clientName.trim(),
          sampleTitle: sampleTitle.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.pitch) {
        throw new Error(data.error || 'تولید پیام ناموفق بود.');
      }
      setPitch(data.pitch as ClientPitchResult);
    } catch (err) {
      setPitchError(err instanceof Error ? err.message : 'خطا در ساخت پیام فروش.');
    } finally {
      setLoadingPitch(false);
    }
  };

  const handleAddLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leadName.trim()) return;
    setCrmError(null);
    try {
      const res = await fetch('/api/revenue/crm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: leadName.trim(),
          handleOrUrl: leadHandle.trim() || leadName.trim(),
          platform: leadPlatform,
          stage: 'new',
          dealValue: Number(leadValue) || 0,
          currency: leadCurrency,
          nextFollowUpDate: leadFollowUpDate,
          notes: leadNotes.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'ثبت مشتری انجام نشد.');
      if (Array.isArray(data.leads)) setCrmLeads(data.leads as CrmLead[]);
      setLeadName('');
      setLeadHandle('');
      setLeadNotes('');
      setShowAddLeadForm(false);
    } catch (err) {
      setCrmError(err instanceof Error ? err.message : 'خطا در افزودن مشتری.');
    }
  };

  const handleUpdateLeadStage = async (leadId: string, nextStage: CrmLeadStage) => {
    try {
      const res = await fetch(`/api/revenue/crm/${encodeURIComponent(leadId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage: nextStage }),
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.leads)) {
        setCrmLeads(data.leads as CrmLead[]);
      }
    } catch {
      // ignore transient network failure
    }
  };

  const handleDeleteLead = async (leadId: string) => {
    try {
      const res = await fetch(`/api/revenue/crm/${encodeURIComponent(leadId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.leads)) {
        setCrmLeads(data.leads as CrmLead[]);
      }
    } catch {
      // ignore transient failure
    }
  };

  const toggleCheck = (id: string) => {
    setCheckedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const doneRatio = Math.round((checkedIds.length / FIRST_CLIENT_STEPS.length) * 100);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/80"
      role="dialog"
      aria-modal="true"
      aria-label="ابزار کسب درآمد و جذب مشتری"
      data-testid="revenue-pitch-drawer"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-xl flex-col border-r border-white/[0.1] bg-[#0A0E16] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 border border-emerald-500/35 shrink-0">
              <DollarSign className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-black text-slate-100 truncate">
                کسب درآمد، تحلیل کانال و CRM مشتری
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                تحلیل پتانسیل کانال · گزارش نمونه آماده ارسال · پیگیری قرارداد
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن پنل کسب درآمد"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.1] bg-slate-900/70 text-slate-300 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* 4-Tab Switcher */}
        <div className="px-4 pt-3">
          <div className="grid grid-cols-4 gap-1 rounded-xl studio-inset p-1">
            {[
              { id: 'analyzer', label: 'تحلیل کانال', icon: BarChart3 },
              { id: 'pitch', label: 'گزارش و پیام', icon: Send },
              {
                id: 'crm',
                label: crmStats.totalLeads > 0 ? `CRM (${crmStats.totalLeads})` : 'CRM مشتری',
                icon: Briefcase,
              },
              { id: 'pricing', label: `پکیج (${doneRatio}%)`, icon: Wallet },
            ].map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`revenue-tab-${item.id}`}
                  onClick={() => setTab(item.id as DrawerTab)}
                  className={`inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] font-bold transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-slate-800 text-amber-300 shadow-inner ring-1 ring-amber-400/35'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {/* TAB 1: TARGET CHANNEL REVENUE ANALYZER */}
          {tab === 'analyzer' && (
            <div className="space-y-4">
              <div className="studio-card-3d p-3.5 space-y-3">
                <div className="space-y-1">
                  <label
                    htmlFor="revenue-analyzer-input"
                    className="block text-xs font-extrabold text-slate-200"
                  >
                    لینک یا @handle کانال هدف را وارد کن تا پتانسیل درآمدش حساب شود:
                  </label>
                  <input
                    id="revenue-analyzer-input"
                    type="text"
                    dir="ltr"
                    value={analyzerInput}
                    onChange={(e) => setAnalyzerInput(e.target.value)}
                    placeholder="https://youtube.com/@handle"
                    className="min-h-[44px] w-full rounded-xl border border-white/[0.12] bg-[#070A10] px-3 text-xs font-mono-num text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>

                {savedChannels.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                    {savedChannels.map((ch) => (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => setAnalyzerInput(ch.url || ch.handle)}
                        className="shrink-0 rounded-lg border border-white/[0.1] bg-slate-900/80 px-2.5 py-1.5 text-[11px] font-bold text-slate-300 hover:border-amber-400/50 hover:text-amber-300"
                      >
                        {ch.title}
                      </button>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  disabled={analyzingChannel || !analyzerInput.trim()}
                  onClick={() => void handleAnalyzeChannel()}
                  data-testid="analyze-channel-revenue-btn"
                  className="studio-btn-3d inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#F5A623] px-4 text-xs font-black text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {analyzingChannel ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <BarChart3 className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>
                    {analyzingChannel
                      ? 'در حال بررسی ویدیوها و برآورد درآمد...'
                      : 'تحلیل پتانسیل درآمد و ساخت گزارش مشتری'}
                  </span>
                </button>

                {analyzerError && (
                  <p className="rounded-lg border border-rose-500/35 bg-rose-950/30 p-2.5 text-xs text-rose-200">
                    {analyzerError}
                  </p>
                )}
              </div>

              {analysis && (
                <div className="space-y-3" data-testid="channel-revenue-result">
                  <div className="studio-card p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-black text-slate-100 truncate">
                          {analysis.channelTitle}
                        </h3>
                        <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-0.5">
                          <span dir="ltr" className="font-mono-num">{analysis.handle}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-num">{analysis.videoCountAnalyzed} ویدیو بررسی شد</span>
                        </div>
                      </div>
                      <div className="text-left shrink-0">
                        <div className="text-xs font-bold text-slate-400">امتیاز آماده فروش</div>
                        <div className="text-lg font-black text-emerald-400 font-mono-num">
                          {analysis.readinessScore}/100
                        </div>
                      </div>
                    </div>

                    <p className="text-xs leading-relaxed text-slate-200">
                      {analysis.auditSummaryFa}
                    </p>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="rounded-xl studio-inset p-3 space-y-0.5">
                        <div className="text-[10px] font-bold text-slate-400">قیمت پیشنهادی ایران</div>
                        <div className="text-xs font-black text-emerald-300 font-mono-num">
                          {analysis.suggestedPriceToman}
                        </div>
                      </div>
                      <div className="rounded-xl studio-inset p-3 space-y-0.5">
                        <div className="text-[10px] font-bold text-slate-400">قیمت دلاری / تتری</div>
                        <div className="text-xs font-black text-amber-300 font-mono-num" dir="ltr">
                          {analysis.suggestedPriceUsd}
                        </div>
                      </div>
                      <div className="rounded-xl studio-inset p-3 space-y-0.5">
                        <div className="text-[10px] font-bold text-slate-400">ظرفیت شورتس ماهانه</div>
                        <div className="text-xs font-black text-slate-100 font-mono-num">
                          {analysis.estimatedMonthlyShorts} کلیپ / ماه
                        </div>
                      </div>
                      <div className="rounded-xl studio-inset p-3 space-y-0.5">
                        <div className="text-[10px] font-bold text-slate-400">پتانسیل ویو</div>
                        <div className="text-xs font-black text-sky-300 font-mono-num">
                          {analysis.estimatedMonthlyViewPotential}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="text-[11px] font-extrabold text-amber-300">
                        ۳ قلاب پیشنهادی برای ساخت نمونه رایگان:
                      </div>
                      {analysis.topHookAngles.map((angle, i) => (
                        <div
                          key={i}
                          className="rounded-lg border border-white/[0.08] bg-[#0B1019] p-2.5 space-y-1"
                        >
                          <div className="text-[11px] font-extrabold text-slate-100">
                            {i + 1}. {angle.title}
                          </div>
                          <div className="text-xs text-amber-200 font-bold">«{angle.hookLine}»</div>
                          <div className="text-[10px] text-slate-400">{angle.whyItWorks}</div>
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleSaveAnalysisToCrm()}
                        data-testid="save-analysis-to-crm-btn"
                        className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-emerald-500/45 bg-emerald-500/15 px-3 text-xs font-extrabold text-emerald-200 hover:bg-emerald-500/25"
                      >
                        <UserPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>ثبت در پیگیری مشتری (CRM)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setTab('pitch')}
                        className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-amber-400/45 bg-amber-500/15 px-3 text-xs font-extrabold text-amber-200 hover:bg-amber-500/25"
                      >
                        <span>مشاهده گزارش و پیام فروش</span>
                        <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: SAMPLE AUDIT PACK + GEMINI PITCH */}
          {tab === 'pitch' && (
            <div className="space-y-4">
              {auditPack && (
                <div className="studio-card-3d p-3.5 space-y-2.5" data-testid="sample-audit-pack-card">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                      <span className="text-xs font-black text-slate-100 truncate">
                        بسته گزارش آماده ارسال: {auditPack.channelTitle}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void copyText('audit_pack', auditPack.markdownReport)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/[0.1] bg-slate-800 px-2.5 text-[11px] font-bold text-slate-200 hover:bg-slate-700"
                      >
                        {copiedId === 'audit_pack' ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>{copiedId === 'audit_pack' ? 'کپی شد' : 'کپی گزارش'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadAuditPack}
                        aria-label="دانلود فایل گزارش ممیزی"
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 text-[11px] font-bold text-emerald-200 hover:bg-emerald-500/25"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>دانلود</span>
                      </button>
                    </div>
                  </div>
                  <pre className="max-h-44 overflow-y-auto whitespace-pre-wrap rounded-xl studio-inset p-3 text-[11px] leading-relaxed text-slate-300 font-sans">
                    {auditPack.markdownReport}
                  </pre>
                </div>
              )}

              <div className="space-y-2.5">
                <label className="block text-xs font-bold text-slate-300">
                  مشتری هدف کیه؟
                </label>
                <div className="grid grid-cols-1 gap-2">
                  {[
                    {
                      id: 'diaspora_farsi',
                      title: 'فارسی‌زبان خارج از کشور',
                      meta: 'تسویه تتری / دلاری · سریع‌ترین بازده',
                    },
                    {
                      id: 'iran_creator',
                      title: 'پادکستر / پیج داخل ایران',
                      meta: 'تسویه تومانی · رقابت کمتر در ادیت سریع',
                    },
                    {
                      id: 'english_global',
                      title: 'English Podcast / Creator',
                      meta: 'USD / USDT ($180–$320/mo)',
                    },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setAudience(opt.id as ClientPitchAudience)}
                      className={`min-h-[48px] rounded-xl border px-3 py-2 text-right transition-colors ${
                        audience === opt.id
                          ? 'border-amber-400/60 bg-amber-500/12 text-amber-200'
                          : 'border-white/[0.08] bg-[#0F1520] text-slate-300 hover:border-white/[0.16]'
                      }`}
                    >
                      <div className="text-xs font-extrabold">{opt.title}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">{opt.meta}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 text-xs">
                  <span className="font-bold text-slate-300">نام کانال یا مشتری</span>
                  <input
                    type="text"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="مثلاً: پادکست سهیل اقتصادی"
                    className="min-h-[42px] w-full rounded-lg border border-white/[0.1] bg-[#0F1520] px-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </label>

                <label className="space-y-1 text-xs">
                  <span className="font-bold text-slate-300">نام اپیزود / نمونه کار</span>
                  <input
                    type="text"
                    value={sampleTitle}
                    onChange={(e) => setSampleTitle(e.target.value)}
                    placeholder="مثلاً: قسمت آخر یا موضوع ویدیو"
                    className="min-h-[42px] w-full rounded-lg border border-white/[0.1] bg-[#0F1520] px-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </label>
              </div>

              <button
                type="button"
                disabled={loadingPitch}
                onClick={() => void handleGeneratePitch()}
                data-testid="generate-pitch-btn"
                className="studio-btn-3d inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#F5A623] px-4 text-xs font-black text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {loadingPitch ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{loadingPitch ? 'در حال نوشتن پیام...' : 'ساخت ۳ پیام آماده ارسال'}</span>
              </button>

              {pitchError && (
                <p className="rounded-lg border border-rose-500/35 bg-rose-950/30 p-2.5 text-xs text-rose-200">
                  {pitchError}
                </p>
              )}

              {pitch && (
                <div className="space-y-3 pt-1">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>بازه قیمت پیشنهادی:</span>
                    <span className="font-bold text-emerald-400">{pitch.recommendedPrice}</span>
                  </div>

                  {[
                    { id: 'cold', title: '۱. پیام اول (با پیشنهاد نمونه رایگان)', body: pitch.coldDm },
                    { id: 'followup', title: '۲. پیگیری کوتاه (۴۸ ساعت بعد)', body: pitch.followUpDm },
                    { id: 'offer', title: '۳. پیام پیشنهاد پکیج بعد از جواب مثبت', body: pitch.offerMessage },
                  ].map((msg) => (
                    <div
                      key={msg.id}
                      className="rounded-xl border border-white/[0.08] bg-[#0F1520] p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-amber-300">{msg.title}</span>
                        <button
                          type="button"
                          onClick={() => void copyText(msg.id, msg.body)}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-white/[0.1] bg-slate-800/80 px-2.5 py-1 text-[10px] font-bold text-slate-200 hover:bg-slate-700"
                        >
                          {copiedId === msg.id ? (
                            <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                          ) : (
                            <Copy className="h-3 w-3" aria-hidden="true" />
                          )}
                          <span>{copiedId === msg.id ? 'کپی شد' : 'کپی'}</span>
                        </button>
                      </div>
                      <p
                        dir={pitch.audience === 'english_global' ? 'ltr' : 'rtl'}
                        className="whitespace-pre-line text-xs leading-relaxed text-slate-200"
                      >
                        {msg.body}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: CLIENT CRM & FOLLOW-UP TRACKER */}
          {tab === 'crm' && (
            <div className="space-y-4">
              {crmSavedNotice && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 p-3 text-xs font-bold text-emerald-200">
                  {crmSavedNotice}
                </div>
              )}

              {/* CRM Pipeline Summary Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="rounded-xl studio-inset p-2.5">
                  <div className="text-[10px] text-slate-400">مشتریان فعال</div>
                  <div className="text-sm font-black text-emerald-400 font-mono-num">
                    {crmStats.activeClients}
                  </div>
                </div>
                <div className="rounded-xl studio-inset p-2.5">
                  <div className="text-[10px] text-slate-400">در حال مذاکره</div>
                  <div className="text-sm font-black text-amber-300 font-mono-num">
                    {crmStats.negotiatingCount}
                  </div>
                </div>
                <div className="rounded-xl studio-inset p-2.5">
                  <div className="text-[10px] text-slate-400">نیازمند پیگیری</div>
                  <div className={`text-sm font-black font-mono-num ${crmStats.overdueFollowUps > 0 ? 'text-rose-400' : 'text-slate-200'}`}>
                    {crmStats.overdueFollowUps}
                  </div>
                </div>
                <div className="rounded-xl studio-inset p-2.5">
                  <div className="text-[10px] text-slate-400">پتانسیل ماهانه</div>
                  <div className="text-[11px] font-black text-slate-100 font-mono-num truncate">
                    {crmStats.monthlyActiveUsdt > 0
                      ? `$${crmStats.monthlyActiveUsdt}`
                      : `${(crmStats.monthlyActiveToman / 1_000_000).toFixed(1)}M ت`}
                  </div>
                </div>
              </div>

              {/* Filter + Add Toggle */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                  {[
                    { id: 'all', label: 'همه' },
                    { id: 'new', label: 'جدید' },
                    { id: 'sample_sent', label: 'نمونه' },
                    { id: 'negotiating', label: 'مذاکره' },
                    { id: 'active_client', label: 'فعال' },
                  ].map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setCrmFilterStage(st.id as 'all' | CrmLeadStage)}
                      className={`min-h-[36px] shrink-0 rounded-lg px-2.5 text-[11px] font-bold transition-colors ${
                        crmFilterStage === st.id
                          ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/40'
                          : 'bg-slate-900/70 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  data-testid="crm-toggle-add-btn"
                  onClick={() => setShowAddLeadForm((v) => !v)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-500 px-3 text-xs font-black text-slate-950 hover:bg-emerald-400"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>مشتری جدید</span>
                </button>
              </div>

              {showAddLeadForm && (
                <form
                  onSubmit={(e) => void handleAddLead(e)}
                  className="studio-card p-3.5 space-y-2.5"
                  data-testid="crm-add-lead-form"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      value={leadName}
                      onChange={(e) => setLeadName(e.target.value)}
                      placeholder="نام مشتری یا پادکست"
                      className="min-h-[40px] rounded-lg border border-white/[0.1] bg-[#070A10] px-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                    />
                    <input
                      type="text"
                      dir="ltr"
                      value={leadHandle}
                      onChange={(e) => setLeadHandle(e.target.value)}
                      placeholder="@handle or channel URL"
                      className="min-h-[40px] rounded-lg border border-white/[0.1] bg-[#070A10] px-3 text-xs font-mono-num text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <select
                      value={leadPlatform}
                      onChange={(e) => setLeadPlatform(e.target.value as CrmLead['platform'])}
                      aria-label="پلتفرم مشتری"
                      className="min-h-[40px] rounded-lg border border-white/[0.1] bg-[#070A10] px-2 text-xs text-slate-100"
                    >
                      <option value="YouTube">YouTube</option>
                      <option value="Instagram">Instagram</option>
                      <option value="TikTok">TikTok</option>
                    </select>
                    <input
                      type="number"
                      dir="ltr"
                      value={leadValue}
                      onChange={(e) => setLeadValue(e.target.value)}
                      placeholder="مبلغ"
                      aria-label="مبلغ قرارداد"
                      className="min-h-[40px] rounded-lg border border-white/[0.1] bg-[#070A10] px-2.5 text-xs font-mono-num text-slate-100"
                    />
                    <select
                      value={leadCurrency}
                      onChange={(e) => setLeadCurrency(e.target.value as CrmCurrency)}
                      aria-label="واحد پول"
                      className="min-h-[40px] rounded-lg border border-white/[0.1] bg-[#070A10] px-2 text-xs text-slate-100"
                    >
                      <option value="TOMAN">تومان</option>
                      <option value="USDT">USDT / $</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="flex items-center gap-2 text-[11px] text-slate-300">
                      <Calendar className="h-3.5 w-3.5 text-amber-400 shrink-0" aria-hidden="true" />
                      <span>پیگیری بعدی:</span>
                      <input
                        type="date"
                        dir="ltr"
                        value={leadFollowUpDate}
                        onChange={(e) => setLeadFollowUpDate(e.target.value)}
                        className="min-h-[38px] flex-1 rounded-lg border border-white/[0.1] bg-[#070A10] px-2 text-xs font-mono-num text-slate-100"
                      />
                    </label>
                    <input
                      type="text"
                      value={leadNotes}
                      onChange={(e) => setLeadNotes(e.target.value)}
                      placeholder="یادداشت کوتاه (مثلاً: نمونه ارسال شد)"
                      className="min-h-[38px] rounded-lg border border-white/[0.1] bg-[#070A10] px-3 text-xs text-slate-100 placeholder:text-slate-500"
                    />
                  </div>
                  <button
                    type="submit"
                    data-testid="crm-submit-lead-btn"
                    className="studio-btn-3d min-h-[42px] w-full rounded-xl bg-[#F5A623] text-xs font-black text-slate-950 hover:bg-amber-400"
                  >
                    ذخیره در CRM استودیو
                  </button>
                </form>
              )}

              {crmError && (
                <p className="rounded-lg border border-rose-500/35 bg-rose-950/30 p-2.5 text-xs text-rose-200">
                  {crmError}
                </p>
              )}

              {crmLoading ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  در حال بارگذاری لیست مشتریان...
                </div>
              ) : filteredLeads.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/[0.12] bg-[#090D15] p-6 text-center space-y-2">
                  <Briefcase className="h-7 w-7 text-slate-500 mx-auto" aria-hidden="true" />
                  <p className="text-xs font-bold text-slate-300">هنوز مشتری یا سرنخی در این بخش ثبت نشده است</p>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    از تب «تحلیل کانال» هر کانال هدفی را آنالیز کن و با یک کلیک اینجا ثبتش کن، یا دکمه «+ مشتری جدید» را بزن.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5" data-testid="crm-leads-list">
                  {filteredLeads.map((lead) => {
                    const overdue = isCrmFollowUpOverdue(lead.nextFollowUpDate, lead.stage);
                    const nextStage = getNextCrmStage(lead.stage);
                    return (
                      <div
                        key={lead.id}
                        className="studio-card-3d p-3.5 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-black text-slate-100 truncate">
                              {lead.name}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400 mt-0.5">
                              <span dir="ltr" className="font-mono-num truncate max-w-[160px]">
                                {lead.handleOrUrl}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{lead.platform}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-num text-emerald-300 font-bold">
                                {lead.currency === 'USDT'
                                  ? `$${lead.dealValue} USDT`
                                  : `${lead.dealValue.toLocaleString('fa-IR')} تومان`}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <select
                              value={lead.stage}
                              onChange={(e) =>
                                void handleUpdateLeadStage(lead.id, e.target.value as CrmLeadStage)
                              }
                              aria-label={`تغییر مرحله ${lead.name}`}
                              className="min-h-[34px] rounded-lg border border-white/[0.1] bg-[#070A10] px-2 text-[11px] font-bold text-amber-300"
                            >
                              {CRM_STAGE_ORDER.map((st) => (
                                <option key={st} value={st}>
                                  {CRM_STAGE_LABELS[st]}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => void handleDeleteLead(lead.id)}
                              aria-label={`حذف ${lead.name}`}
                              className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-white/[0.08] text-slate-400 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>

                        {lead.notes && (
                          <p className="text-[11px] text-slate-300 leading-relaxed">{lead.notes}</p>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
                          <div className={`inline-flex items-center gap-1 text-[10px] font-bold font-mono-num ${overdue ? 'text-rose-300' : 'text-slate-400'}`}>
                            {overdue && <AlertCircle className="h-3 w-3 text-rose-400" aria-hidden="true" />}
                            <span>پیگیری بعدی: {lead.nextFollowUpDate}</span>
                            {overdue && <span>(نیازمند پیام امروز)</span>}
                          </div>

                          <button
                            type="button"
                            onClick={() => void handleUpdateLeadStage(lead.id, nextStage)}
                            className="inline-flex min-h-[30px] items-center gap-1 rounded-md border border-amber-400/35 bg-amber-500/12 px-2.5 text-[10px] font-extrabold text-amber-200 hover:bg-amber-500/20"
                          >
                            <span>انتقال به: {CRM_STAGE_LABELS[nextStage]}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: PRICING PACKS & FIRST-CLIENT CHECKLIST */}
          {tab === 'pricing' && (
            <div className="space-y-5">
              <div className="space-y-3">
                <p className="text-xs leading-relaxed text-slate-400">
                  روی «کپی پیشنهاد» بزن و بعد از اینکه مشتری نمونه رایگان رو دید براش بفرست.
                </p>
                {PRICING_PACKS.map((pack) => (
                  <div
                    key={pack.id}
                    className="studio-card-3d p-3.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-black text-slate-100">{pack.title}</div>
                      <button
                        type="button"
                        onClick={() => void copyText(pack.id, pack.copyText)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-white/[0.1] bg-slate-800/80 px-2.5 py-1 text-[10px] font-bold text-slate-200 hover:bg-slate-700"
                      >
                        {copiedId === pack.id ? (
                          <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>{copiedId === pack.id ? 'کپی شد' : 'کپی پیشنهاد'}</span>
                      </button>
                    </div>
                    <div className="text-sm font-black text-emerald-400 tabular-nums">
                      {pack.price}
                    </div>
                    <p className="text-[11px] leading-relaxed text-slate-300">{pack.items}</p>
                  </div>
                ))}
              </div>

              <div className="space-y-3 pt-2 border-t border-white/[0.08]">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-200">مسیر عملی تا اولین قرارداد</span>
                    <span className="font-mono-num font-bold text-amber-300">{doneRatio}%</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-emerald-400 transition-all duration-300"
                      style={{ width: `${doneRatio}%` }}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  {FIRST_CLIENT_STEPS.map((step) => {
                    const done = checkedIds.includes(step.id);
                    return (
                      <button
                        key={step.id}
                        type="button"
                        onClick={() => toggleCheck(step.id)}
                        className={`flex min-h-[44px] w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-right transition-colors ${
                          done
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                            : 'border-white/[0.08] bg-[#0F1520] text-slate-200 hover:border-white/[0.16]'
                        }`}
                      >
                        {done ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                        ) : (
                          <Circle className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
                        )}
                        <span className={`text-xs font-semibold ${done ? 'line-through opacity-80' : ''}`}>
                          {step.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
