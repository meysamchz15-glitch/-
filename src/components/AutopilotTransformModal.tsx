import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  X,
  Zap,
} from 'lucide-react';
import type { TransformativeEditConfig } from '../shared/types';
import {
  TRANSFORMATIVE_AGENTS,
  evaluateTransformativeReadiness,
} from '../utils/transformativeShield';

interface AutopilotTransformModalProps {
  open: boolean;
  title: string;
  config: TransformativeEditConfig;
  defaultSourceLabel?: string;
  clipCount?: number;
  onChangeClipCount?: (count: number) => void;
  onChangeConfig: (next: TransformativeEditConfig) => void;
  onCancel: () => void;
  onConfirm: (config: TransformativeEditConfig) => void;
}

export const AutopilotTransformModal: React.FC<AutopilotTransformModalProps> = ({
  open,
  title,
  config,
  defaultSourceLabel = '',
  clipCount = 3,
  onChangeClipCount,
  onChangeConfig,
  onCancel,
  onConfirm,
}) => {
  const [showDetails, setShowDetails] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  const readiness = evaluateTransformativeReadiness({
    config,
    hasSubtitles: true,
    hasBroll: true,
    sourceChannelLabel: defaultSourceLabel,
  });

  const patch = (partial: Partial<TransformativeEditConfig>) => {
    onChangeConfig({ ...config, ...partial });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="تنظیمات ادیت هوشمند اتوپایلت"
      data-testid="autopilot-transform-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#0B1019] p-4 sm:p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-sm sm:text-base font-black text-slate-100">
              راه‌اندازی اتوپایلت هوشمند
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5 truncate max-w-[280px]">
              {title}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="انصراف"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.1] text-slate-300 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Main 5-Agent Transformative Editing Toggle */}
        <label className="flex items-start gap-3 rounded-xl border border-amber-400/40 bg-amber-500/10 p-3.5 cursor-pointer">
          <input
            type="checkbox"
            checked={config.enabled}
            onChange={(e) =>
              patch({
                enabled: e.target.checked,
                sourceAttributionLabel:
                  config.sourceAttributionLabel || defaultSourceLabel,
              })
            }
            data-testid="transformative-shield-toggle"
            className="mt-1 h-4 w-4 accent-amber-500 shrink-0"
          />
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-extrabold text-amber-200">
              <ShieldCheck className="h-4 w-4 text-amber-400 shrink-0" aria-hidden="true" />
              <span>فعال‌سازی ۵ ایجنت تدوین تحول‌آفرین (کاهش ریسک محتوای تکراری)</span>
            </div>
            <p className="text-[11px] leading-relaxed text-amber-100/80">
              گرید رنگ، بافت سینمایی، کادر پویا، مستر صدای -14 LUFS و نشان منبع را به‌صورت واقعی با FFmpeg روی هر شورتس اعمال می‌کند.
            </p>
          </div>
        </label>

        {config.enabled && (
          <div className="space-y-3">
            {/* Compact readiness meter */}
            <div className="rounded-xl studio-inset p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-200">{readiness.levelLabelFa}</span>
                <span className="font-mono-num font-black text-emerald-400">
                  {readiness.scorePct}%
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    readiness.level === 'strong'
                      ? 'bg-emerald-400'
                      : readiness.level === 'moderate'
                        ? 'bg-amber-400'
                        : 'bg-rose-400'
                  }`}
                  style={{ width: `${readiness.scorePct}%` }}
                />
              </div>
              <p className="text-[10px] leading-relaxed text-slate-400">
                {readiness.policyDisclaimerFa}
              </p>
            </div>

            {/* Shield Pro anti-reused-content protections */}
            <div className="grid grid-cols-1 gap-2 rounded-xl border border-emerald-500/25 bg-emerald-950/15 p-3">
              <label className="flex items-center gap-2 text-[11px] font-semibold text-emerald-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.antiRepeatMotion !== false}
                  onChange={(e) => patch({ antiRepeatMotion: e.target.checked })}
                  className="h-3.5 w-3.5 accent-emerald-400 shrink-0"
                />
                <span>حرکت پیوسته نامحسوس کادر (ضدفریم تکراری در یوتیوب)</span>
              </label>
              <label className="flex items-center gap-2 text-[11px] font-semibold text-emerald-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.audioMicroShift !== false}
                  onChange={(e) => patch({ audioMicroShift: e.target.checked })}
                  className="h-3.5 w-3.5 accent-emerald-400 shrink-0"
                />
                <span>میکرو-شیفت فرکانس صوتی + مستر صدا (خروج از تطبیق صوتی خودکار)</span>
              </label>
            </div>

            {/* Source Attribution Input */}
            <label className="block space-y-1 text-xs">
              <span className="font-bold text-slate-300">نام منبع روی ویدیو (Attribution)</span>
              <input
                type="text"
                dir="ltr"
                value={config.sourceAttributionLabel ?? defaultSourceLabel}
                onChange={(e) => patch({ sourceAttributionLabel: e.target.value })}
                placeholder="@channel_name"
                className="min-h-[38px] w-full rounded-lg border border-white/[0.1] bg-[#070A10] px-3 text-xs font-mono-num text-slate-100 focus:border-amber-400 focus:outline-none"
              />
            </label>

            {/* Rights confirmation */}
            <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(config.licenseConfirmed)}
                onChange={(e) => patch({ licenseConfirmed: e.target.checked })}
                className="h-3.5 w-3.5 accent-emerald-500"
              />
              <span>مجوز استفاده یا وضعیت کپی‌رایت موسیقی/محتوا را بررسی کرده‌ام.</span>
            </label>

            {/* Expandable Agent Controls */}
            <button
              type="button"
              onClick={() => setShowDetails((v) => !v)}
              className="flex w-full items-center justify-between rounded-lg border border-white/[0.08] bg-[#0F1520] px-3 py-2 text-[11px] font-bold text-slate-300 hover:text-amber-300"
            >
              <span>جزئیات ۵ ایجنت تدوین واقعی (FFmpeg)</span>
              {showDetails ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>

            {showDetails && (
              <div className="space-y-1.5">
                {TRANSFORMATIVE_AGENTS.map((ag) => {
                  const checked = Boolean(config[ag.configKey]);
                  return (
                    <label
                      key={ag.id}
                      className="flex items-start gap-2.5 rounded-lg border border-white/[0.07] bg-[#0F1520] p-2.5 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => patch({ [ag.configKey]: e.target.checked })}
                        className="mt-0.5 h-3.5 w-3.5 accent-amber-500 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-[11px] font-extrabold text-slate-100 flex items-center gap-1">
                          <span>{ag.name}</span>
                          {checked && (
                            <CheckCircle2 className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400 leading-snug">
                          {ag.ffmpegAction}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {onChangeClipCount && (
          <div className="space-y-1.5 rounded-xl border border-white/[0.08] bg-[#0F1520] p-3">
            <span className="block text-[11px] font-bold text-slate-300">
              تعداد شورتس خروجی از این اپیزود (پردازش دسته‌ای):
            </span>
            <div className="grid grid-cols-4 gap-1.5">
              {([
                { value: 3, label: '۳ شورت' },
                { value: 4, label: '۴ شورت' },
                { value: 5, label: '۵ شورت' },
                { value: 6, label: '۶ شورت' },
              ] as const).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  data-testid={`autopilot-clip-count-${opt.value}`}
                  onClick={() => onChangeClipCount(opt.value)}
                  className={`min-h-[44px] rounded-lg border px-2 text-[11px] font-bold transition-colors ${
                    clipCount === opt.value
                      ? 'border-amber-400/70 bg-amber-500/20 text-amber-200'
                      : 'border-white/[0.08] bg-[#090C12] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[44px] rounded-xl border border-white/[0.1] bg-slate-900/70 px-4 text-xs font-bold text-slate-300 hover:text-white"
          >
            انصراف
          </button>
          <button
            type="button"
            data-testid="autopilot-transform-confirm-btn"
            onClick={() => onConfirm(config)}
            className="studio-btn-3d inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#F5A623] px-4 text-xs font-black text-slate-950 hover:bg-amber-400"
          >
            <Zap className="h-4 w-4" aria-hidden="true" />
            <span>شروع اتوپایلت ({clipCount} شورتس)</span>
          </button>
        </div>
      </div>
    </div>
  );
};
