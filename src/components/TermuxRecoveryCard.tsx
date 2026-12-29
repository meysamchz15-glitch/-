import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  RefreshCw,
  Terminal,
  Wrench,
  XCircle,
} from 'lucide-react';
import type { TermuxRecoveryGuide } from '../utils/termuxBridge';

interface TermuxRecoveryCardProps {
  guide: TermuxRecoveryGuide;
  compact?: boolean;
  testing?: boolean;
  onRetryTest?: () => void;
  testId?: string;
}

export const TermuxRecoveryCard: React.FC<TermuxRecoveryCardProps> = ({
  guide,
  compact = false,
  testing = false,
  onRetryTest,
  testId = 'termux-recovery-guide-card',
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard blocked; keep text selectable
    }
  };

  const borderCls =
    guide.tone === 'ok'
      ? 'border-emerald-500/35 bg-emerald-950/15'
      : guide.tone === 'err'
        ? 'border-rose-500/40 bg-rose-950/15'
        : 'border-amber-500/35 bg-amber-950/12';

  const badgeCls =
    guide.tone === 'ok'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
      : guide.tone === 'err'
        ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
        : 'bg-amber-500/15 text-amber-200 border-amber-500/30';

  const ToneIcon =
    guide.tone === 'ok'
      ? CheckCircle2
      : guide.tone === 'err'
        ? XCircle
        : AlertTriangle;

  const iconCls =
    guide.tone === 'ok'
      ? 'text-emerald-400'
      : guide.tone === 'err'
        ? 'text-rose-400'
        : 'text-amber-300';

  return (
    <div
      data-testid={testId}
      className={`rounded-2xl border ${borderCls} ${compact ? 'p-3.5 space-y-2.5' : 'p-4 space-y-3'} text-right`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0 flex-1">
          <ToneIcon className={`h-4 w-4 mt-0.5 shrink-0 ${iconCls}`} aria-hidden="true" />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className={`${compact ? 'text-xs' : 'text-xs sm:text-sm'} font-extrabold text-slate-100`}>
                {guide.titleFa}
              </h3>
              <span className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${badgeCls}`}>
                {guide.badgeFa}
              </span>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              {guide.summaryFa}
            </p>
          </div>
        </div>

        {onRetryTest && (
          <button
            type="button"
            disabled={testing}
            onClick={onRetryTest}
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-white/15 bg-[#080B12] px-2.5 text-[11px] font-bold text-slate-100 hover:border-amber-400/50 hover:text-amber-300 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${testing ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{testing ? 'در حال تست...' : 'تست مجدد اتصال'}</span>
          </button>
        )}
      </div>

      {/* No-Tunnel quick callout */}
      <div className="flex items-start gap-1.5 rounded-xl border border-white/[0.08] bg-[#080B12]/70 px-3 py-2 text-[11px] text-emerald-200/90 leading-relaxed">
        <Wrench className="h-3.5 w-3.5 mt-0.5 shrink-0 text-emerald-400" aria-hidden="true" />
        <span>{guide.noTunnelTipFa}</span>
      </div>

      {/* Actionable steps */}
      {guide.stepsFa.length > 0 && (
        <ol className="space-y-1 pr-4 list-decimal text-[11px] text-slate-300 leading-relaxed">
          {guide.stepsFa.map((step, i) => (
            <li key={i}>{step}</li>
          ))}
        </ol>
      )}

      {/* Copyable Termux quick commands */}
      {guide.commands.length > 0 && (
        <div className="space-y-2 pt-0.5">
          {guide.commands.map((cmd) => {
            const copied = copiedId === cmd.id;
            return (
              <div
                key={cmd.id}
                className="rounded-xl border border-white/10 bg-[#070A10] p-2.5 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-200">
                    <Terminal className="h-3.5 w-3.5 text-amber-400 shrink-0" aria-hidden="true" />
                    <span>{cmd.label}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy(cmd.id, cmd.command)}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2 text-[10px] font-bold text-slate-100 hover:bg-white/10"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                        <span>کپی شد</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        <span>کپی</span>
                      </>
                    )}
                  </button>
                </div>
                <code
                  dir="ltr"
                  className="block w-full overflow-x-auto rounded-lg bg-slate-950 px-2.5 py-1.5 text-[11px] font-mono-num text-emerald-300 select-all"
                >
                  {cmd.command}
                </code>
                {!compact && (
                  <p className="text-[10px] text-slate-400 leading-relaxed">{cmd.note}</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
