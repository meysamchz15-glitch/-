import React from 'react';
import {
  Activity,
  BarChart3,
  Clapperboard,
  Compass,
  MessageSquare,
  Scissors,
  Smartphone,
  Upload,
} from 'lucide-react';
import type { StudioStep } from '../shared/types';
import { PWAInstallButton } from './PWAInstallControls';

interface TopBarProps {
  activeStep: StudioStep;
  onSelectStep: (step: StudioStep) => void;
  onTriggerUpload: () => void;
  onOpenMobileCapture: () => void;
  mobileBridgeOnline?: boolean;
  chatbotOpen: boolean;
  onToggleChatbot: () => void;
  errorLogCount?: number;
}

const NAV_ITEMS: Array<{
  id: StudioStep;
  label: string;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
}> = [
  { id: 'hunt', label: 'شکار اپیزود', mobileLabel: 'شکار', icon: Compass },
  { id: 'edit', label: 'تدوین ۹:۱۶', mobileLabel: 'تدوین', icon: Scissors },
  { id: 'export', label: 'رندر و انتشار', mobileLabel: 'انتشار', icon: Clapperboard },
  { id: 'portfolio', label: 'پورتفولیو', mobileLabel: 'رشد', icon: BarChart3 },
  { id: 'logs', label: 'لاگ زنده', mobileLabel: 'لاگ‌ها', icon: Activity },
];

export const TopBar: React.FC<TopBarProps> = ({
  activeStep,
  onSelectStep,
  onTriggerUpload,
  onOpenMobileCapture,
  mobileBridgeOnline = false,
  chatbotOpen,
  onToggleChatbot,
  errorLogCount = 0,
}) => {
  return (
    <header className="sticky top-0 z-30 h-12 sm:h-14 border-b border-white/[0.08] bg-[#07090E]/92 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-2 px-3 sm:gap-6 sm:px-6">
        {/* Zone 1: Brand Wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onSelectStep('hunt');
          }}
          className="inline-flex items-center gap-2 text-[13px] sm:text-base font-black tracking-tight text-slate-100 whitespace-nowrap min-w-0 truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded"
        >
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-full bg-amber-400 shrink-0 shadow-[0_0_10px_rgba(245,166,35,0.8)]"
          />
          <span className="truncate">استودیو سهیل اقتصادی</span>
        </a>

        {/* Zone 2: Desktop 5-Step Text Links */}
        <nav
          aria-label="مراحل استودیو"
          className="hidden md:flex h-full items-center gap-5 text-xs lg:text-sm font-medium"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeStep === item.id;
            const showErrDot = item.id === 'logs' && errorLogCount > 0;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`nav-step-${item.id}`}
                onClick={() => onSelectStep(item.id)}
                className={`inline-flex items-center gap-1.5 h-full px-1 whitespace-nowrap shrink-0 transition-colors border-b-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                  isActive
                    ? 'border-amber-400 text-amber-300 font-bold'
                    : 'border-transparent text-slate-400 hover:text-slate-100'
                }`}
              >
                <span>{item.label}</span>
                {showErrDot && (
                  <span
                    className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 font-mono-num text-[10px] font-bold text-white"
                    title={`${errorLogCount} خطای ثبت‌شده`}
                  >
                    {errorLogCount > 9 ? '9+' : errorLogCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Studio Utility Controls + Primary Upload CTA */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            data-testid="open-mobile-capture-btn"
            aria-label="دریافت موبایل (YTDLnis و Termux)"
            onClick={onOpenMobileCapture}
            className={`inline-flex h-8 sm:h-9 w-8 sm:w-auto items-center justify-center gap-1.5 rounded-lg border px-0 sm:px-3 text-xs font-bold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
              mobileBridgeOnline
                ? 'border-emerald-500/55 bg-emerald-500/12 text-emerald-300'
                : 'border-white/[0.1] bg-[#0E131D] text-slate-200 hover:border-amber-400/55 hover:text-amber-300'
            }`}
          >
            <Smartphone className="h-3.5 w-3.5 text-amber-400 shrink-0" aria-hidden="true" />
            <span className="hidden lg:inline">دریافت موبایل</span>
          </button>

          <button
            type="button"
            data-testid="chatbot-toggle-btn"
            aria-expanded={chatbotOpen}
            aria-label="دستیار کلیپر جیمینای"
            onClick={onToggleChatbot}
            className={`inline-flex h-8 sm:h-9 w-8 sm:w-auto items-center justify-center gap-1.5 rounded-lg border px-0 sm:px-3 text-xs font-bold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
              chatbotOpen
                ? 'border-amber-400 bg-amber-500/15 text-amber-300'
                : 'border-white/[0.1] bg-[#0E131D] text-slate-200 hover:border-amber-400/55 hover:text-amber-300'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5 text-amber-400 shrink-0" aria-hidden="true" />
            <span className="hidden xl:inline">دستیار جیمینای</span>
          </button>

          <PWAInstallButton />

          <button
            type="button"
            onClick={onTriggerUpload}
            aria-label="بارگذاری اپیزود MP4"
            className="inline-flex h-8 sm:h-9 items-center gap-1.5 rounded-lg bg-[#F5A623] px-2.5 sm:px-3.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
          >
            <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">بارگذاری اپیزود MP4</span>
            <span className="sm:hidden">آپلود</span>
          </button>
        </div>
      </div>
    </header>
  );
};

interface MobileBottomDockProps {
  activeStep: StudioStep;
  onSelectStep: (step: StudioStep) => void;
  errorLogCount?: number;
}

export const MobileBottomDock: React.FC<MobileBottomDockProps> = ({
  activeStep,
  onSelectStep,
  errorLogCount = 0,
}) => {
  return (
    <nav
      aria-label="ناوبری سریع موبایل"
      data-testid="mobile-bottom-dock"
      className="md:hidden fixed bottom-0 inset-x-0 z-40 h-[56px] border-t border-white/[0.09] bg-[#090C12]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
    >
      <div className="grid h-full grid-cols-5 items-center px-0.5">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeStep === item.id;
          const showErrDot = item.id === 'logs' && errorLogCount > 0;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`mobile-nav-step-${item.id}`}
              onClick={() => onSelectStep(item.id)}
              className={`relative flex h-full flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors ${
                isActive ? 'text-amber-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 inset-x-3 h-[2px] rounded-b bg-amber-400"
                />
              )}
              <div className="relative">
                <Icon className="h-4 w-4 shrink-0" aria-hidden={true} />
                {showErrDot && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-1 -left-1.5 h-2 w-2 rounded-full bg-rose-500"
                  />
                )}
              </div>
              <span className="truncate">{item.mobileLabel}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
