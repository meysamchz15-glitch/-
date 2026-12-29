import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Wifi,
  WifiOff,
  Wrench,
  XCircle,
} from 'lucide-react';
import type {
  StudioLogEntry,
  StudioLogLevel,
  SystemDiagnosticReport,
} from '../shared/types';
import { filterStudioLogs } from '../utils/diagnostics';
import {
  getCategoryLabelFa,
  summarizeLiveLogErrors,
} from '../utils/errorKnowledge';
import {
  buildNoTunnelRecoveryGuide,
  LOCAL_TERMUX_BRIDGE_URL,
  probeTermuxWithAutoFallback,
  validateTermuxCookiesDirect,
} from '../utils/termuxBridge';
import { TermuxRecoveryCard } from './TermuxRecoveryCard';

interface StepLogsProps {
  logs: StudioLogEntry[];
  onRefreshLogs: () => Promise<unknown>;
  onClearLogs: () => Promise<void>;
  onSendLogsToChatbot: (selectedLogs: StudioLogEntry[], promptOverride?: string) => void;
  diagnosticsReport: SystemDiagnosticReport | null;
  scanningDiagnostics: boolean;
  onRunDiagnostics: () => Promise<SystemDiagnosticReport | null>;
  testingTermux?: boolean;
  termuxOnline?: boolean;
  termuxTunnelUrl?: string;
  termuxPairingCode?: string;
  onTestTermuxBridge?: () => Promise<void>;
}

const LEVEL_LABELS: Array<{ id: 'all' | StudioLogLevel; label: string }> = [
  { id: 'all', label: 'همه رویدادها' },
  { id: 'error', label: 'خطاها و باگ‌ها' },
  { id: 'running', label: 'در حال اجرا' },
  { id: 'success', label: 'موفق' },
  { id: 'warning', label: 'هشدار' },
];

const SOURCE_BADGES: Record<StudioLogEntry['source'], string> = {
  gemini: 'جیمینای AI',
  termux: 'پل Termux',
  ffmpeg: 'موتور FFmpeg',
  youtube: 'یوتیوب',
  server: 'سرور',
  client: 'رابط کاربری',
  system: 'سیستم',
};

function formatTimeFa(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const StepLogs: React.FC<StepLogsProps> = ({
  logs,
  onRefreshLogs,
  onClearLogs,
  onSendLogsToChatbot,
  diagnosticsReport,
  scanningDiagnostics,
  onRunDiagnostics,
  testingTermux = false,
  termuxOnline = false,
  termuxTunnelUrl,
  termuxPairingCode = '',
  onTestTermuxBridge,
}) => {
  const [levelFilter, setLevelFilter] = useState<'all' | StudioLogLevel>('all');
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [copiedRuleCmdId, setCopiedRuleCmdId] = useState<string | null>(null);
  const [showRecoveryGuide, setShowRecoveryGuide] = useState(false);
  const [stageResults, setStageResults] = useState<
    Record<string, { status: 'idle' | 'running' | 'ok' | 'warn' | 'err'; note: string }>
  >({});

  const runStageTest = async (stage: 'cookies' | 'captions' | 'audio' | 'render') => {
    setStageResults((prev) => ({
      ...prev,
      [stage]: { status: 'running', note: 'در حال تست...' },
    }));
    const resolveActiveProbe = async () => {
      const auto = await probeTermuxWithAutoFallback({
        tunnelUrl: termuxTunnelUrl,
        localTimeoutMs: 1100,
        tunnelTimeoutMs: 2200,
      });
      if (auto.preferredMode === 'local_direct') {
        return { baseUrl: LOCAL_TERMUX_BRIDGE_URL, hit: auto.localDirect };
      }
      if (auto.preferredMode === 'browser_tunnel' && auto.browserTunnel?.reachable) {
        return { baseUrl: auto.browserTunnel.baseUrl, hit: auto.browserTunnel };
      }
      return { baseUrl: LOCAL_TERMUX_BRIDGE_URL, hit: null };
    };
    try {
      if (stage === 'cookies') {
        const active = await resolveActiveProbe();
        if (!active.hit?.reachable) {
          setStageResults((prev) => ({
            ...prev,
            cookies: {
              status: 'err',
              note: 'پل Termux در دسترس نیست. دستور NO_TUNNEL=1 bash ~/soheil.sh را اجرا کنید.',
            },
          }));
          return;
        }
        const res = await validateTermuxCookiesDirect({
          baseUrl: active.baseUrl,
          pairingCode: termuxPairingCode,
          timeoutMs: 8000,
        });
        setStageResults((prev) => ({
          ...prev,
          cookies: {
            status: res.ok && res.valid ? 'ok' : res.cookiePath ? 'warn' : 'err',
            note:
              res.reason ||
              (res.valid
                ? `کوکی‌ها سالم هستند${res.cookiePath ? ` (${res.cookiePath})` : ''}.`
                : 'کوکی معتبر روی گوشی یافت نشد.'),
          },
        }));
        return;
      }
      if (stage === 'captions') {
        const active = await resolveActiveProbe();
        const probe = active.hit;
        const capReady = Boolean(probe?.reachable && (probe.version ?? 0) >= 7);
        setStageResults((prev) => ({
          ...prev,
          captions: {
            status: capReady ? 'ok' : probe?.reachable ? 'warn' : 'err',
            note: capReady
              ? `دریافت فوق‌سریع زیرنویس (/captions) آماده است (${active.baseUrl}).`
              : probe?.reachable
                ? 'پل قدیمی است؛ اسکریپت v7 را اجرا کنید.'
                : 'پل Termux در دسترس نیست (NO_TUNNEL=1 bash ~/soheil.sh).',
          },
        }));
        return;
      }
      if (stage === 'audio') {
        const active = await resolveActiveProbe();
        const probe = active.hit;
        const audioReady = Boolean(probe?.reachable && (probe.version ?? 0) >= 5);
        setStageResults((prev) => ({
          ...prev,
          audio: {
            status: audioReady ? 'ok' : probe?.reachable ? 'warn' : 'err',
            note: audioReady
              ? `مسیر دریافت صوت سبک آماده است (${active.baseUrl}).`
              : probe?.reachable
                ? 'اسکریپت Termux را به نسخه جدید آپدیت کنید.'
                : 'برای صوت سبک، Termux را روشن کنید.',
          },
        }));
        return;
      }
      const report = await onRunDiagnostics();
      const ff = report?.checks.find((c) => c.id.toLowerCase().includes('ffmpeg'));
      setStageResults((prev) => ({
        ...prev,
        render: {
          status: ff?.status === 'ok' ? 'ok' : ff?.status === 'warning' ? 'warn' : report ? 'err' : 'warn',
          note: ff?.detail || 'اسکن موتور FFmpeg و سرور انجام شد.',
        },
      }));
    } catch (err) {
      setStageResults((prev) => ({
        ...prev,
        [stage]: {
          status: 'err',
          note: err instanceof Error ? err.message : 'اجرای تست ناموفق بود.',
        },
      }));
    }
  };

  const counts = useMemo(() => {
    let error = 0;
    let running = 0;
    let success = 0;
    let warning = 0;
    for (const l of logs) {
      if (l.level === 'error') error += 1;
      else if (l.level === 'running') running += 1;
      else if (l.level === 'success') success += 1;
      else if (l.level === 'warning') warning += 1;
    }
    return { all: logs.length, error, running, success, warning };
  }, [logs]);

  const filteredLogs = useMemo(
    () => filterStudioLogs(logs, { level: levelFilter, query }),
    [logs, levelFilter, query]
  );

  const errorGroups = useMemo(() => summarizeLiveLogErrors(logs), [logs]);

  const recoveryGuide = useMemo(() => {
    const latestTermuxErr = logs.find(
      (l) =>
        (l.level === 'error' || l.level === 'warning') &&
        (l.source === 'termux' || /termux|8787|cookie|tunnel|proxy|502|yt-dlp/i.test(`${l.title} ${l.detail}`))
    );
    return buildNoTunnelRecoveryGuide({
      localDirect: termuxOnline
        ? { reachable: true, baseUrl: 'http://127.0.0.1:8787', latencyMs: 18 }
        : { reachable: false, baseUrl: 'http://127.0.0.1:8787', latencyMs: 0 },
      lastErrorText: latestTermuxErr
        ? `${latestTermuxErr.title} | ${latestTermuxErr.detail}`
        : undefined,
    });
  }, [logs, termuxOnline]);

  const handleCopyRuleCommand = async (ruleId: string, cmd: string) => {
    try {
      await navigator.clipboard?.writeText(cmd);
      setCopiedRuleCmdId(ruleId);
      setTimeout(() => setCopiedRuleCmdId((prev) => (prev === ruleId ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const selectedLogs = useMemo(
    () => logs.filter((l) => Boolean(selectedIds[l.id])),
    [logs, selectedIds]
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleSelectAllErrors = () => {
    const next: Record<string, boolean> = {};
    for (const l of logs) {
      if (l.level === 'error' || l.level === 'warning') {
        next[l.id] = true;
      }
    }
    setSelectedIds(next);
  };

  const handleClearSelectionAndLogs = async () => {
    setSelectedIds({});
    setExpandedIds({});
    await onClearLogs();
  };

  const renderLevelIcon = (level: StudioLogLevel) => {
    if (level === 'running') {
      return <Loader2 className="h-4 w-4 animate-spin text-amber-400 shrink-0" aria-hidden="true" />;
    }
    if (level === 'success') {
      return <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />;
    }
    if (level === 'warning') {
      return <AlertTriangle className="h-4 w-4 text-amber-300 shrink-0" aria-hidden="true" />;
    }
    return <XCircle className="h-4 w-4 text-rose-400 shrink-0" aria-hidden="true" />;
  };

  return (
    <div className="space-y-5" data-testid="step-logs-view">
      {/* Header & Global Health Check Controls */}
      <section className="studio-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <Activity className="h-5 w-5 text-amber-400 shrink-0" aria-hidden="true" />
              <h1 className="text-base sm:text-lg font-black text-slate-100">
                لاگ زنده و مانیتورینگ لحظه‌ای استودیو
              </h1>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" aria-hidden="true" />
                <span>زنده</span>
              </span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              تمام عملیات‌های اتوپایلت، پل Termux گوشی، جیمینای و FFmpeg به‌صورت لحظه‌ای اینجا ثبت می‌شوند. هر مورد را باز کنید تا علت دقیق خطا یا موفقیت را ببینید و با هوش مصنوعی عیب‌یابی کنید.
            </p>
          </div>

          <div className="flex flex-wrap lg:flex-nowrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="run-system-diagnostics-btn"
              disabled={scanningDiagnostics}
              onClick={() => void onRunDiagnostics()}
              className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-lg bg-[#F5A623] px-3 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors"
            >
              {scanningDiagnostics ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{scanningDiagnostics ? 'در حال اسکن سلامت...' : 'اسکن کامل سلامت سیستم'}</span>
            </button>

            {onTestTermuxBridge && (
              <button
                type="button"
                data-testid="test-termux-logs-btn"
                disabled={testingTermux}
                onClick={() => void onTestTermuxBridge()}
                className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-bold disabled:opacity-50 transition-colors ${
                  termuxOnline
                    ? 'border-emerald-500/45 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                }`}
              >
                {testingTermux ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : termuxOnline ? (
                  <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {testingTermux
                    ? 'در حال تست Termux...'
                    : termuxOnline
                      ? 'تست پل Termux (آنلاین)'
                      : 'تست پل Termux'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void onRefreshLogs()}
              className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0B0D12] px-2.5 text-xs font-bold text-slate-200 hover:border-amber-400/50 hover:text-amber-300"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>بروزرسانی</span>
            </button>

            <button
              type="button"
              onClick={handleSelectAllErrors}
              disabled={counts.error + counts.warning === 0}
              className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 text-xs font-bold text-rose-200 hover:bg-rose-500/20 disabled:opacity-40"
            >
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>انتخاب خطاها ({counts.error + counts.warning})</span>
            </button>

            <button
              type="button"
              onClick={() => void handleClearSelectionAndLogs()}
              disabled={logs.length === 0}
              className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0B0D12] px-2.5 text-xs font-semibold text-slate-400 hover:text-rose-300 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>پاک کردن</span>
            </button>
          </div>
        </div>

        {/* Compact Studio Readiness Summary & Recommended Next Step */}
        <div
          data-testid="logs-readiness-summary"
          className="rounded-xl border border-slate-800 bg-[#0B0D12] p-3.5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
        >
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold text-slate-100">
              <span>خلاصه وضعیت استودیو:</span>
              <span className={counts.error > 0 ? 'text-rose-300' : 'text-emerald-300'}>
                {counts.error > 0
                  ? `${counts.error} خطا نیازمند بررسی`
                  : 'بدون خطای فعال'}
              </span>
              <span className="text-slate-600">·</span>
              <span className={termuxOnline ? 'text-emerald-300' : 'text-amber-300'}>
                {termuxOnline ? 'Termux متصل' : 'Termux آفلاین'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {counts.error > 0
                ? 'قدم بعدی پیشنهادی: روی دکمه «رفع خطا با دستیار» کنار خطای قرمز بزنید تا راه‌حل دقیق و کوتاه فارسی اجرا شود.'
                : !termuxOnline
                  ? 'قدم بعدی پیشنهادی: دستور NO_TUNNEL=1 bash ~/soheil.sh را در Termux اجرا کنید تا اتصال پینگ صفر برقرار شود.'
                  : 'همه چیز آماده است؛ می‌توانید مستقیم در مرحله شکار یا تدوین چند شورتس را یکجا رندر و خصوصی در یوتیوب آپلود کنید.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="toggle-logs-recovery-guide-btn"
              onClick={() => setShowRecoveryGuide((prev) => !prev)}
              className="inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-bold text-amber-200 hover:bg-amber-500/20 transition-colors"
            >
              <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{showRecoveryGuide ? 'بستن راهنمای No-Tunnel' : 'راهنمای قطع اتصال Termux'}</span>
            </button>
            {counts.error > 0 && (
              <button
                type="button"
                data-testid="one-click-diagnose-errors-btn"
                onClick={() => {
                  const errs = logs.filter((l) => l.level === 'error' || l.level === 'warning').slice(0, 8);
                  onSendLogsToChatbot(
                    errs,
                    'این خطاها را کوتاه و ساده به فارسی توضیح بده و دکمه رفع خطای یک‌کلیکی پیشنهاد کن.'
                  );
                }}
                className="inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-rose-500/45 bg-rose-500/15 px-3 text-xs font-bold text-rose-200 hover:bg-rose-500/25 transition-colors"
              >
                <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                <span>رفع خطا با دستیار</span>
              </button>
            )}
          </div>
        </div>

        {/* User-Friendly No-Tunnel / Termux Disconnect Recovery Card */}
        {(showRecoveryGuide || !termuxOnline) && (
          <TermuxRecoveryCard
            guide={recoveryGuide}
            compact={!showRecoveryGuide}
            testing={testingTermux}
            onRetryTest={onTestTermuxBridge ? () => void onTestTermuxBridge() : undefined}
          />
        )}

        {/* Deduplicated Smart Error Knowledge Panel */}
        {errorGroups.length > 0 && (
          <div
            data-testid="error-knowledge-panel"
            className="rounded-xl border border-rose-500/30 bg-[#0A0D14] p-3.5 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-rose-200">
                <Wrench className="h-4 w-4 text-rose-400 shrink-0" aria-hidden="true" />
                <span>دانش رفع خطا و ریشه‌یابی هوشمند ({errorGroups.length} الگوی شناسایی‌شده)</span>
              </div>
              <span className="text-[10px] text-slate-400">
                خطاهای تکراری در یک راه‌حل دقیق جمع شده‌اند
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
              {errorGroups.slice(0, 6).map((group) => {
                const { diagnosis } = group;
                const copied = copiedRuleCmdId === diagnosis.ruleId;
                return (
                  <div
                    key={diagnosis.ruleId}
                    className={`rounded-xl border p-3 space-y-2 ${
                      diagnosis.severity === 'critical'
                        ? 'border-rose-500/35 bg-rose-950/15'
                        : 'border-amber-500/30 bg-amber-950/10'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-bold text-slate-200">
                            {getCategoryLabelFa(diagnosis.category)}
                          </span>
                          <span className="font-mono-num text-slate-400">
                            {group.count}× رخداد
                          </span>
                          {diagnosis.autoRetryable && (
                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-bold text-emerald-300">
                              قابل تلاش مجدد خودکار
                            </span>
                          )}
                        </div>
                        <h3 className="text-xs font-extrabold text-slate-100 leading-snug">
                          {diagnosis.titleFa}
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onSendLogsToChatbot(
                            [group.sampleEntry],
                            `برای خطای «${diagnosis.titleFa}» راهکار دقیق و سریع بده.`
                          )
                        }
                        className="shrink-0 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[10px] font-bold text-amber-300 hover:bg-amber-500/20"
                      >
                        دستیار
                      </button>
                    </div>

                    <p className="text-[11px] text-slate-300 leading-relaxed">
                      <strong className="text-slate-200">علت: </strong>
                      {diagnosis.causeFa}
                    </p>
                    <p className="text-[11px] text-amber-200/95 leading-relaxed">
                      <strong className="text-amber-300">رفع سریع: </strong>
                      {diagnosis.quickFixFa}
                    </p>

                    {diagnosis.termuxCommand && (
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/60 px-2.5 py-1.5">
                        <code dir="ltr" className="overflow-x-auto text-[10px] font-mono-num text-emerald-300 select-all">
                          {diagnosis.termuxCommand}
                        </code>
                        <button
                          type="button"
                          onClick={() => void handleCopyRuleCommand(diagnosis.ruleId, diagnosis.termuxCommand!)}
                          className="inline-flex shrink-0 items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[10px] font-bold text-slate-100 hover:bg-slate-700"
                        >
                          {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                          <span>{copied ? 'کپی شد' : 'کپی'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Individual Stage Quick-Tests (Cookies / Captions / Audio / Render) */}
        <div
          data-testid="stage-quick-tests-grid"
          className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4"
        >
          {(
            [
              { id: 'cookies', title: 'تست کوکی‌های یوتیوب' },
              { id: 'captions', title: 'تست دریافت زیرنویس' },
              { id: 'audio', title: 'تست دریافت صوت سبک' },
              { id: 'render', title: 'تست موتور رندر FFmpeg' },
            ] as const
          ).map((st) => {
            const r = stageResults[st.id];
            return (
              <div
                key={st.id}
                className="rounded-xl border border-slate-800 bg-[#0B0D12] p-2.5 flex flex-col justify-between gap-2"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[11px] font-bold text-slate-200">{st.title}</span>
                    {r?.status === 'ok' && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />}
                    {r?.status === 'warn' && <AlertTriangle className="h-3.5 w-3.5 text-amber-300 shrink-0" />}
                    {r?.status === 'err' && <XCircle className="h-3.5 w-3.5 text-rose-400 shrink-0" />}
                  </div>
                  {r?.note && (
                    <p className="text-[10px] leading-relaxed text-slate-400 line-clamp-2">
                      {r.note}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  data-testid={`stage-test-${st.id}-btn`}
                  disabled={r?.status === 'running'}
                  onClick={() => void runStageTest(st.id)}
                  className="min-h-[30px] rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-[11px] font-semibold text-slate-200 hover:border-amber-400/50 hover:text-amber-300 disabled:opacity-50"
                >
                  {r?.status === 'running' ? 'در حال بررسی...' : 'اجرای تست'}
                </button>
              </div>
            );
          })}
        </div>

        {/* System Diagnostics Report Panel */}
        {diagnosticsReport && (
          <div
            data-testid="diagnostics-report-panel"
            className="rounded-xl border border-slate-800 bg-[#0B0D12] p-3.5 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
              <div className="flex items-center gap-2 text-xs font-extrabold">
                <ShieldCheck
                  className={`h-4 w-4 ${
                    diagnosticsReport.overallStatus === 'healthy'
                      ? 'text-emerald-400'
                      : diagnosticsReport.overallStatus === 'degraded'
                        ? 'text-amber-400'
                        : 'text-rose-400'
                  }`}
                  aria-hidden="true"
                />
                <span className="text-slate-100">
                  نتیجه اسکن زنده زیرساخت (
                  {diagnosticsReport.overallStatus === 'healthy'
                    ? 'همه سرویس‌ها سالم'
                    : diagnosticsReport.overallStatus === 'degraded'
                      ? 'نیازمند توجه در برخی بخش‌ها'
                      : 'خطای بحرانی شناسایی شد'}
                  )
                </span>
              </div>
              <span className="text-[11px] font-mono-num text-slate-400">
                {formatTimeFa(diagnosticsReport.scannedAt)} · صف رندر فعال: {diagnosticsReport.activeJobsCount}
                {termuxTunnelUrl ? ` · تانل: ثبت‌شده` : ' · تانل: ثبت‌نشده'}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {diagnosticsReport.checks.map((chk) => (
                <div
                  key={chk.id}
                  className={`rounded-lg border p-2.5 text-xs space-y-1 ${
                    chk.status === 'ok'
                      ? 'border-emerald-500/25 bg-emerald-500/5'
                      : chk.status === 'warning'
                        ? 'border-amber-500/30 bg-amber-500/5'
                        : 'border-rose-500/40 bg-rose-950/25'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold text-slate-100">
                    {chk.status === 'ok' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                    ) : chk.status === 'warning' ? (
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-300 shrink-0" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                    )}
                    <span>{chk.label}</span>
                  </div>
                  <p className="text-[11px] text-slate-300 leading-relaxed">{chk.detail}</p>
                  {chk.suggestion && (
                    <p className="text-[11px] text-amber-300/90 leading-relaxed">
                      پیشنهاد: {chk.suggestion}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Filters + Search */}
        <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between border-t border-slate-800/80 pt-3">
          <div className="flex flex-wrap gap-1.5">
            {LEVEL_LABELS.map((item) => {
              const active = levelFilter === item.id;
              const countVal = counts[item.id];
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setLevelFilter(item.id)}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-bold transition-colors ${
                    active
                      ? 'border-amber-400 bg-amber-500/15 text-amber-300'
                      : 'border-slate-800 bg-[#0B0D12] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span>{item.label}</span>
                  <span className="font-mono-num text-[11px] opacity-80">({countVal})</span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full md:w-72">
            <Search
              className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500"
              aria-hidden="true"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="جستجو در خطاها، ترموکس، جیمینای..."
              aria-label="جستجو در لاگ‌ها"
              className="min-h-[38px] w-full rounded-lg border border-slate-700 bg-[#0B0D12] pr-9 pl-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* Multi-Select Action Banner */}
      {selectedLogs.length > 0 && (
        <div
          data-testid="batch-logs-action-bar"
          className="sticky top-14 z-20 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/50 bg-[#141A26]/95 backdrop-blur px-4 py-3 shadow-lg"
        >
          <div className="flex items-center gap-2 text-xs font-bold text-amber-200">
            <Sparkles className="h-4 w-4 text-amber-400 shrink-0" aria-hidden="true" />
            <span>{selectedLogs.length} لاگ برای تحلیل و رفع مشکل انتخاب شده است</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedIds({})}
              className="min-h-[36px] rounded-lg border border-slate-700 bg-slate-900 px-3 text-xs font-semibold text-slate-300 hover:text-white"
            >
              لغو انتخاب
            </button>
            <button
              type="button"
              data-testid="send-selected-logs-to-chat-btn"
              onClick={() =>
                onSendLogsToChatbot(
                  selectedLogs,
                  `لطفاً این ${selectedLogs.length} لاگ انتخاب‌شده را دقیق بررسی کن، علت اصلی خطا را بگو و راه‌حل اجرایی یا گزارش AI Studio بده.`
                )
              }
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#F5A623] px-3.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400"
            >
              <Bot className="h-4 w-4" aria-hidden="true" />
              <span>ارسال به چت‌بات هوش مصنوعی</span>
            </button>
          </div>
        </div>
      )}

      {/* Logs Feed with Expandable Detail Drawers */}
      <section className="space-y-2.5" aria-label="فهرست رویدادهای زنده">
        {filteredLogs.length === 0 ? (
          <div className="studio-card p-8 text-center space-y-2">
            <Activity className="mx-auto h-7 w-7 text-slate-600" aria-hidden="true" />
            <p className="text-sm font-bold text-slate-300">
              رویدادی مطابق فیلتر فعلی ثبت نشده است
            </p>
            <p className="text-xs text-slate-400">
              هر اقدامی در اتوپایلت، شکار لحظات، پل Termux یا رندر انجام دهید بلافاصله اینجا با جزئیات کامل نمایش داده می‌شود.
            </p>
          </div>
        ) : (
          filteredLogs.map((log) => {
            const isExpanded = Boolean(expandedIds[log.id]);
            const isSelected = Boolean(selectedIds[log.id]);
            const borderCls =
              log.level === 'error'
                ? 'border-rose-500/40 bg-rose-950/15'
                : log.level === 'warning'
                  ? 'border-amber-500/35 bg-amber-950/10'
                  : log.level === 'running'
                    ? 'border-amber-400/50 bg-amber-500/5'
                    : 'border-slate-800 bg-[#0E121B]';

            return (
              <article
                key={log.id}
                data-log-item="true"
                data-testid={`log-entry-${log.level}`}
                className={`rounded-xl border transition-colors ${borderCls}`}
              >
                {/* Row Header */}
                <div className="flex flex-col gap-2.5 p-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelect(log.id)}
                      aria-label={`انتخاب لاگ ${log.title}`}
                      className="mt-1 h-4 w-4 accent-amber-500 shrink-0 cursor-pointer"
                    />
                    <div className="mt-0.5">{renderLevelIcon(log.level)}</div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 font-bold text-slate-200">
                          {SOURCE_BADGES[log.source]}
                        </span>
                        <span className="text-slate-400 font-semibold">{log.stage}</span>
                        <span className="text-slate-600">•</span>
                        <span className="inline-flex items-center gap-1 font-mono-num text-slate-400">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {formatTimeFa(log.timestamp)}
                        </span>
                        {typeof log.durationMs === 'number' && (
                          <span className="font-mono-num text-slate-400">
                            ({(log.durationMs / 1000).toFixed(1)}s)
                          </span>
                        )}
                        {typeof log.httpStatus === 'number' && (
                          <span
                            dir="ltr"
                            className={`rounded px-1.5 py-0.5 font-mono-num text-[10px] font-bold ${
                              log.httpStatus >= 400
                                ? 'bg-rose-500/20 text-rose-300'
                                : 'bg-emerald-500/15 text-emerald-300'
                            }`}
                          >
                            HTTP {log.httpStatus}
                          </span>
                        )}
                      </div>

                      <h3 className="text-xs sm:text-sm font-extrabold text-slate-100 leading-snug">
                        {log.title}
                      </h3>
                      <p className="text-xs text-slate-300 leading-relaxed line-clamp-2">
                        {log.detail}
                      </p>
                    </div>
                  </div>

                  {/* Per-log Controls: AI Inspect + Details Drawer Toggle */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0 pr-6 sm:pr-0">
                    <button
                      type="button"
                      data-testid="inspect-log-ai-btn"
                      onClick={() =>
                        onSendLogsToChatbot(
                          [log],
                          `این رویداد (${log.title}) را بررسی کن؛ علت دقیق، اثر روی ادامه کار و راه‌حل عملی چیست؟`
                        )
                      }
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-amber-500/45 bg-amber-500/10 px-2.5 text-[11px] font-bold text-amber-300 hover:bg-amber-500/20 transition-colors"
                    >
                      <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>بررسی با هوش مصنوعی</span>
                    </button>

                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      data-testid="toggle-log-drawer-btn"
                      onClick={() => toggleExpand(log.id)}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-700 bg-[#0B0D12] px-2.5 text-[11px] font-semibold text-slate-300 hover:text-white"
                    >
                      <span>{isExpanded ? 'بستن کشو' : 'کشو جزئیات'}</span>
                      {isExpanded ? (
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Expandable Details Drawer */}
                {isExpanded && (
                  <div
                    data-testid="log-details-drawer"
                    className="border-t border-slate-800/80 bg-[#090C12] px-4 py-3 text-xs space-y-2 rounded-b-xl"
                  >
                    <div>
                      <span className="font-bold text-slate-400">شرح کامل رویداد: </span>
                      <span className="text-slate-200 whitespace-pre-line leading-relaxed">
                        {log.detail}
                      </span>
                    </div>
                    {log.cause && (
                      <div className="rounded-lg border border-rose-500/30 bg-rose-950/20 p-2.5 text-rose-200">
                        <strong className="text-rose-300">علت فنی / ریشه‌ای: </strong>
                        {log.cause}
                      </div>
                    )}
                    {log.suggestion && (
                      <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-amber-200">
                        <strong className="text-amber-300">راه‌حل پیشنهادی: </strong>
                        {log.suggestion}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-4 pt-1 text-[11px] font-mono-num text-slate-400">
                      {log.endpoint && <span dir="ltr">Endpoint: {log.endpoint}</span>}
                      {log.episodeId && <span dir="ltr">Episode: {log.episodeId}</span>}
                      {log.clipId && <span dir="ltr">Clip: {log.clipId}</span>}
                    </div>
                  </div>
                )}
              </article>
            );
          })
        )}
      </section>
    </div>
  );
};
