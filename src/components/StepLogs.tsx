import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import type {
  StudioLogEntry,
  StudioLogLevel,
  SystemDiagnosticReport,
} from '../shared/types';
import { filterStudioLogs } from '../utils/diagnostics';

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
  onTestTermuxBridge,
}) => {
  const [levelFilter, setLevelFilter] = useState<'all' | StudioLogLevel>('all');
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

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
