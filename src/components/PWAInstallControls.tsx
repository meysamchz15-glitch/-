import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Share,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { deriveStandaloneAppUrls } from '../utils/clipMath';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showMobileGuide, setShowMobileGuide] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'direct' | 'shared' | null>(null);

  const isInIframe = useMemo(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  }, []);

  const appUrls = useMemo(() => {
    if (typeof window === 'undefined') {
      return { directAppUrl: '/', sharedAppUrl: null, isDevPreview: false };
    }
    return deriveStandaloneAppUrls(window.location.origin);
  }, []);

  const handleCopy = async (url: string, key: 'direct' | 'shared') => {
    try {
      await navigator.clipboard?.writeText(url);
    } catch {
      // Fallback handled by selectable readonly input
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  useEffect(() => {
    if (!showMobileGuide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowMobileGuide(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showMobileGuide]);

  if (isInstalled) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        data-testid="pwa-install-btn"
        onClick={() => {
          if (isInstallable && !isInIframe) {
            void install();
          } else {
            setShowMobileGuide(true);
          }
        }}
        aria-label="نصب اپلیکیشن روی موبایل"
        className="inline-flex h-8 sm:h-9 w-8 sm:w-auto items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0E131D] px-0 sm:px-3 text-xs font-bold text-slate-200 hover:border-amber-400/55 hover:text-amber-300 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
      >
        <Download className="h-3.5 w-3.5 text-amber-400 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">
          {isInstallable && !isInIframe ? 'نصب روی موبایل' : 'نسخه موبایل (PWA)'}
        </span>
      </button>

      {showMobileGuide &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-guide-title"
            data-testid="pwa-guide-modal"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowMobileGuide(false);
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-4 backdrop-blur-sm overflow-y-auto"
          >
            <div className="my-auto w-full max-w-lg rounded-2xl border border-white/[0.1] bg-[#0E131D] p-4 sm:p-5 space-y-4 text-right shadow-2xl max-h-[88vh] overflow-y-auto">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <Smartphone className="h-5 w-5 text-amber-400 shrink-0" aria-hidden="true" />
                  <h2 id="pwa-guide-title" className="text-sm sm:text-base font-extrabold text-slate-100 truncate">
                    باز کردن و نصب مستقیم اپلیکیشن
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowMobileGuide(false)}
                  aria-label="بستن راهنمای نصب"
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-white/[0.08] text-slate-400 hover:text-slate-100 shrink-0"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              {/* Why Chrome installed AI Studio */}
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 space-y-1.5 text-xs text-amber-100 leading-relaxed">
                <p className="font-extrabold flex items-center gap-1.5 text-amber-300">
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {isInIframe
                      ? 'شما الان داخل قاب Google AI Studio هستید!'
                      : 'چرا قبلاً کل Google AI Studio نصب می‌شد؟'}
                  </span>
                </p>
                <p className="text-[11px] text-amber-100/90">
                  وقتی نوار آدرس کروم روی <span dir="ltr" className="font-mono-num">aistudio.google.com/apps/...</span> باشد، گزینه «افزودن میانبر / نصب» خودِ سایت Google AI Studio را نصب می‌کند نه اپلیکیشن را. برای نصب خودِ استودیو، حتماً لینک مستقیم زیر را باز کنید و از همان تب جدید نصب بزنید.
                </p>
              </div>

              {/* Direct Standalone App Link */}
              <div
                data-testid="pwa-direct-link-card"
                className="rounded-xl border border-emerald-500/35 bg-[#090C12] p-3.5 space-y-2.5"
              >
                <label
                  htmlFor="direct-app-url-input"
                  className="block text-xs font-extrabold text-emerald-300"
                >
                  لینک مستقیم خودِ اپلیکیشن (بدون قاب AI Studio):
                </label>
                <input
                  id="direct-app-url-input"
                  data-testid="direct-app-url-input"
                  type="text"
                  readOnly
                  dir="ltr"
                  value={appUrls.directAppUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full min-h-[40px] rounded-lg border border-white/[0.12] bg-black/60 px-3 text-[11px] font-mono-num text-emerald-300 focus:border-emerald-400 focus:outline-none"
                />
                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    data-testid="copy-direct-app-url-btn"
                    onClick={() => void handleCopy(appUrls.directAppUrl, 'direct')}
                    className="min-h-[40px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#F5A623] px-3 text-xs font-extrabold text-slate-950 hover:bg-amber-400 transition-colors"
                  >
                    {copiedKey === 'direct' ? (
                      <>
                        <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>لینک مستقیم کپی شد</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>کپی لینک مستقیم</span>
                      </>
                    )}
                  </button>
                  <a
                    href={appUrls.directAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="open-direct-app-url-link"
                    className="min-h-[40px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-3 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25 transition-colors"
                  >
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>باز کردن مستقیم</span>
                  </a>
                </div>
              </div>

              {/* Shared ais-pre link helper when viewing ais-dev */}
              {appUrls.sharedAppUrl && (
                <div className="rounded-xl border border-white/[0.1] bg-[#090C12] p-3.5 space-y-2">
                  <label
                    htmlFor="shared-app-url-input"
                    className="block text-[11px] font-bold text-slate-200"
                  >
                    لینک اشتراک‌گذاری مستقل (<span dir="ltr">ais-pre</span> — رایگان و بدون نیاز به کارت بانکی):
                  </label>
                  <input
                    id="shared-app-url-input"
                    type="text"
                    readOnly
                    dir="ltr"
                    value={appUrls.sharedAppUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    className="w-full min-h-[38px] rounded-lg border border-white/[0.1] bg-black/50 px-3 text-[11px] font-mono-num text-slate-200 focus:border-amber-400 focus:outline-none"
                  />
                  <div className="flex flex-col sm:flex-row gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopy(appUrls.sharedAppUrl!, 'shared')}
                      className="min-h-[36px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.14] bg-white/[0.04] px-3 text-[11px] font-bold text-slate-200 hover:border-amber-400/50 hover:text-amber-300"
                    >
                      {copiedKey === 'shared' ? (
                        <>
                          <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>کپی شد</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>کپی لینک اشتراک</span>
                        </>
                      )}
                    </button>
                    <a
                      href={appUrls.sharedAppUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[36px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.14] bg-white/[0.04] px-3 text-[11px] font-bold text-slate-200 hover:border-amber-400/50 hover:text-amber-300"
                    >
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>باز کردن لینک اشتراک</span>
                    </a>
                  </div>
                </div>
              )}

              {isIOS ? (
                <div className="rounded-xl border border-white/[0.08] bg-[#090C12] p-3.5 space-y-2 text-xs text-slate-300 leading-relaxed">
                  <p className="font-bold text-amber-300 flex items-center gap-1.5">
                    <Share className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>مراحل نصب در آیفون و آیپد (Safari):</span>
                  </p>
                  <ol className="list-decimal pr-4 space-y-1 text-[11px]">
                    <li>ابتدا «باز کردن مستقیم» را بزنید تا صفحه بدون قاب AI Studio باز شود.</li>
                    <li>دکمه اشتراک‌گذاری (Share) و سپس <strong>Add to Home Screen</strong> را بزنید.</li>
                  </ol>
                </div>
              ) : (
                <div className="rounded-xl border border-white/[0.08] bg-[#090C12] p-3.5 space-y-2 text-xs text-slate-300 leading-relaxed">
                  <p className="font-bold text-amber-300">
                    مراحل نصب روی گوشی اندروید (Chrome / Chrome Beta):
                  </p>
                  <ol className="list-decimal pr-4 space-y-1.5 text-[11px]">
                    <li>دکمه <strong>«کپی لینک مستقیم»</strong> یا <strong>«باز کردن مستقیم»</strong> را بزنید تا نوار آدرس مرورگر به <span dir="ltr" className="font-mono-num">run.app</span> ختم شود (نه <span dir="ltr">aistudio.google.com</span>).</li>
                    <li>منوی سه نقطه کروم را بزنید و گزینه <strong>Add to Home screen / ایجاد میانبر</strong> را انتخاب کنید تا فقط خودِ استودیو با آیکون مستقل روی گوشی اضافه شود.</li>
                    <li><strong>بدون کارت بانکی و تحریم:</strong> استفاده از این لینک مستقیم و لینک اشتراک <span dir="ltr">ais-pre</span> کاملاً رایگان است و نیازی به Publish پولی نیست. (اگر روزی خواستید اپ را روی سرور شخصی خودتان ببرید، چون تدوین ویدیو به FFmpeg نیاز دارد، باید روی هاست Node.js / Docker باشد.)</li>
                  </ol>
                </div>
              )}

              {isInstallable && !isInIframe && (
                <button
                  type="button"
                  onClick={() => {
                    void install();
                    setShowMobileGuide(false);
                  }}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-emerald-400 transition-colors"
                >
                  <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>نصب مستقیم PWA روی این دستگاه</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowMobileGuide(false)}
                className="w-full min-h-[42px] rounded-lg border border-white/[0.14] bg-white/[0.04] px-4 py-2 text-xs font-bold text-slate-200 hover:bg-white/[0.08] transition-colors"
              >
                بستن
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      data-testid="pwa-offline-banner"
      className="fixed bottom-16 md:bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg border border-amber-400/50 bg-[#0E131D] px-3.5 py-2 text-xs font-bold text-amber-300 shadow-lg"
    >
      <WifiOff className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
      <span>حالت آفلاین — نمایش تاریخچه و پیش‌نویس‌های ذخیره‌شده</span>
    </div>
  );
};
