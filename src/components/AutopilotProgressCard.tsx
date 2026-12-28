import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Gauge,
  ListChecks,
  Loader2,
  StopCircle,
  Upload,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  computeOverallQueuePercent,
  formatBytesFa,
  formatDurationCompactFa,
  formatEtaFa,
  formatSpeedFa,
  type AutopilotQueueItem,
  type DownloadProgressSnapshot,
} from '../utils/autopilotQueue';

interface AutopilotProgressCardProps {
  running: boolean;
  statusHeadline: string | null;
  queueItems: AutopilotQueueItem[];
  activeTransfer: DownloadProgressSnapshot | null;
  onCancel?: () => void;
  onDismiss?: () => void;
}

export const AutopilotProgressCard: React.FC<AutopilotProgressCardProps> = ({
  running,
  statusHeadline,
  queueItems,
  activeTransfer,
  onCancel,
  onDismiss,
}) => {
  if (!running && queueItems.length === 0 && !statusHeadline && !activeTransfer) {
    return null;
  }

  const overallPct = computeOverallQueuePercent(queueItems);
  const doneCount = queueItems.filter((i) => i.status === 'done').length;
  const errCount = queueItems.filter((i) => i.status === 'error').length;
  const cancelledCount = queueItems.filter((i) => i.status === 'cancelled').length;
  const totalCount = queueItems.length;

  const isUploading = activeTransfer?.phase === 'uploading';
  const transferPct = activeTransfer?.percent;

  return (
    <section
      role="status"
      aria-live="polite"
      data-testid="autopilot-progress-card"
      className="rounded-xl border border-amber-500/40 bg-[#0B0F17] p-3.5 sm:p-4 space-y-3 shadow-xl overflow-hidden"
    >
      {/* Header Row */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          {running ? (
            <Loader2
              className="h-4 w-4 sm:h-5 sm:w-5 text-amber-400 animate-spin shrink-0 mt-0.5"
              aria-hidden="true"
            />
          ) : errCount > 0 ? (
            <AlertTriangle
              className="h-4 w-4 sm:h-5 sm:w-5 text-rose-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
          ) : (
            <CheckCircle2
              className="h-4 w-4 sm:h-5 sm:w-5 text-emerald-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
          )}
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-xs sm:text-sm font-extrabold text-slate-100">
                {running
                  ? 'صف دستورات ترتیبی اتوپایلت (تک‌به‌تک)'
                  : cancelledCount > 0
                    ? 'صف دستورات متوقف شد'
                    : errCount > 0
                      ? 'صف دستورات با هشدار پایان یافت'
                      : 'صف دستورات با موفقیت کامل شد'}
              </span>
              {totalCount > 0 && (
                <span className="text-[11px] font-mono-num text-amber-300 font-bold">
                  {doneCount}/{totalCount} · {overallPct}%
                </span>
              )}
            </div>
            {statusHeadline && (
              <p
                data-testid="autopilot-status-banner"
                className="text-[11px] sm:text-xs text-slate-300 leading-relaxed break-words"
              >
                {statusHeadline}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {running && onCancel ? (
            <button
              type="button"
              data-testid="autopilot-cancel-btn"
              onClick={onCancel}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-rose-500/50 bg-rose-950/40 px-3 py-1.5 text-[11px] font-bold text-rose-200 hover:bg-rose-900/50 transition-colors whitespace-nowrap"
            >
              <StopCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>توقف صف</span>
            </button>
          ) : (
            onDismiss && (
              <button
                type="button"
                onClick={onDismiss}
                aria-label="بستن وضعیت صف"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 bg-slate-900/70 text-slate-400 hover:text-slate-100"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )
          )}
        </div>
      </div>

      {/* Overall Queue Progress Bar */}
      {totalCount > 0 && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span className="flex items-center gap-1.5">
              <Zap className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              <span>پیشرفت کل صف</span>
            </span>
            <span className="font-mono-num font-bold text-amber-300">{overallPct}%</span>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                running
                  ? 'bg-amber-400'
                  : errCount > 0
                    ? 'bg-rose-500'
                    : 'bg-emerald-500'
              }`}
              style={{ width: `${overallPct}%` }}
            />
          </div>
        </div>
      )}

      {/* Real Active Download / Upload Speed & ETA Meter */}
      {activeTransfer && (
        <div
          data-testid="autopilot-transfer-meter"
          className="rounded-lg border border-slate-800 bg-[#111724] p-3 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-1.5 font-bold text-emerald-300 min-w-0 truncate">
              {isUploading ? (
                <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">
                {activeTransfer.label ||
                  (isUploading ? 'ارسال برش به سرور استودیو' : 'در حال دانلود ویدیو از Termux')}
              </span>
            </span>
            <span className="font-mono-num font-extrabold text-slate-100 shrink-0">
              {transferPct != null ? `${transferPct}%` : 'نامشخص'}
            </span>
          </div>

          <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
            {transferPct != null ? (
              <div
                className={`h-full transition-all duration-200 ${
                  isUploading ? 'bg-sky-400' : 'bg-emerald-400'
                }`}
                style={{ width: `${transferPct}%` }}
              />
            ) : (
              <div className="h-full w-2/5 bg-emerald-400/80 animate-pulse" />
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-[11px] text-slate-300">
            <div className="flex items-center gap-1.5">
              <Gauge className="h-3.5 w-3.5 text-amber-400 shrink-0" aria-hidden="true" />
              <span className="text-slate-400">سرعت واقعی:</span>
              <span
                dir="ltr"
                className="font-mono-num font-bold text-slate-100 truncate"
              >
                {formatSpeedFa(activeTransfer.speedBps)}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <Download className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
              <span className="text-slate-400">حجم:</span>
              <span dir="ltr" className="font-mono-num font-bold text-slate-100 truncate">
                {formatBytesFa(activeTransfer.receivedBytes)}
                {activeTransfer.totalBytes ? ` / ${formatBytesFa(activeTransfer.totalBytes)}` : ''}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
              <span className="text-slate-400">زمان باقی‌مانده:</span>
              <span className="font-bold text-slate-100 truncate">
                {formatEtaFa(activeTransfer.etaSec)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Sequential Queue Task List */}
      {queueItems.length > 0 && (
        <div className="space-y-1.5 pt-1 border-t border-slate-800/80">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-400">
            <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
            <span>مراحل و آیتم‌های صف (ارسال یکی‌یکی برای جلوگیری از تایم‌اوت):</span>
          </div>
          <ul className="max-h-52 overflow-y-auto space-y-1.5 pl-1">
            {queueItems.map((item, idx) => {
              const badge =
                item.status === 'done'
                  ? { text: 'تکمیل شد', cls: 'text-emerald-400' }
                  : item.status === 'running'
                    ? {
                        text:
                          item.progressPct && item.progressPct > 0
                            ? `در حال اجرا (${item.progressPct}%)`
                            : 'در حال اجرا...',
                        cls: 'text-amber-300',
                      }
                    : item.status === 'error'
                      ? { text: 'خطا', cls: 'text-rose-400' }
                      : item.status === 'cancelled'
                        ? { text: 'لغو شد', cls: 'text-slate-500' }
                        : item.status === 'skipped'
                          ? { text: 'رد شد', cls: 'text-slate-500' }
                          : { text: 'در صف', cls: 'text-slate-400' };

              return (
                <li
                  key={item.id}
                  data-testid={`queue-item-${item.id}`}
                  className={`rounded-lg border px-2.5 py-2 text-[11px] transition-colors ${
                    item.status === 'running'
                      ? 'border-amber-500/45 bg-amber-500/10'
                      : item.status === 'error'
                        ? 'border-rose-500/35 bg-rose-950/20'
                        : 'border-slate-800/80 bg-[#0F131A]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        dir="ltr"
                        className="font-mono-num text-[10px] text-slate-500 shrink-0"
                      >
                        #{idx + 1}
                      </span>
                      {item.status === 'done' ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                      ) : item.status === 'running' ? (
                        <Loader2 className="h-3.5 w-3.5 text-amber-400 animate-spin shrink-0" aria-hidden="true" />
                      ) : item.status === 'error' ? (
                        <XCircle className="h-3.5 w-3.5 text-rose-400 shrink-0" aria-hidden="true" />
                      ) : (
                        <Clock className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                      )}
                      <span className="font-bold text-slate-100 truncate">
                        {item.stage}: {item.label}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {item.durationMs != null && (
                        <span dir="ltr" className="font-mono-num text-[10px] text-slate-500">
                          {formatDurationCompactFa(item.durationMs)}
                        </span>
                      )}
                      <span className={`font-bold whitespace-nowrap ${badge.cls}`}>
                        {badge.text}
                      </span>
                    </div>
                  </div>
                  {item.detail && (
                    <p className="mt-1 pr-6 text-[10px] leading-relaxed text-slate-400 break-words">
                      {item.detail}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
};
