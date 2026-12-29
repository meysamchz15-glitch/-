import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  RefreshCw,
  Smartphone,
  Terminal,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  BridgeHealthCheck,
  CapturePreference,
  MobileBridgeConfig,
} from '../shared/types';
import {
  buildYtdlnisIntentUrl,
  normalizeAndExtractBridgeTunnelUrl,
} from '../utils/clipMath';
import {
  LOCAL_TERMUX_BRIDGE_URL,
  buildNoTunnelRecoveryGuide,
  getBridgeLatencyGrade,
  probeTermuxWithAutoFallback,
  validateTermuxCookiesDirect,
} from '../utils/termuxBridge';
import { TermuxRecoveryCard } from './TermuxRecoveryCard';

interface MobileCaptureModalProps {
  open: boolean;
  bridge: MobileBridgeConfig;
  online: boolean;
  oneLineCommand: string;
  offlineCommand?: string;
  quickRestartCommand?: string;
  healthCheck?: BridgeHealthCheck;
  activeYoutubeUrl?: string;
  onClose: () => void;
  onUpdatePreference: (patch: {
    capturePreference?: CapturePreference;
    ytdlnisEnabled?: boolean;
    termuxEnabled?: boolean;
    regenerateCode?: boolean;
  }) => Promise<void>;
  onRegisterTunnel?: (
    tunnelUrl: string
  ) => Promise<{ online: boolean; healthCheck?: BridgeHealthCheck } | void>;
  onRefreshStatus: () => Promise<void>;
  onTestBridge?: () => Promise<{
    online: boolean;
    tunnelUrl?: string;
    healthCheck?: BridgeHealthCheck;
  } | null>;
  serverCapabilities?: {
    ffmpegReady: boolean;
    ytDlpAvailable: boolean;
    geminiConfigured: boolean;
    youtubeApiConfigured: boolean;
  };
}

export const MobileCaptureModal: React.FC<MobileCaptureModalProps> = ({
  open,
  bridge,
  online,
  oneLineCommand,
  offlineCommand,
  quickRestartCommand = 'bash ~/soheil.sh',
  healthCheck,
  activeYoutubeUrl,
  onClose,
  onUpdatePreference,
  onRegisterTunnel,
  onRefreshStatus,
  onTestBridge,
  serverCapabilities,
}) => {
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [copiedOffline, setCopiedOffline] = useState(false);
  const [copiedRestart, setCopiedRestart] = useState(false);
  const [copiedUnlock, setCopiedUnlock] = useState(false);
  const [tunnelInput, setTunnelInput] = useState(bridge.tunnelUrl || '');
  const [tunnelStatusMsg, setTunnelStatusMsg] = useState<string | null>(null);
  const [tunnelWarningMsg, setTunnelWarningMsg] = useState<string | null>(null);
  const [tunnelErrorMsg, setTunnelErrorMsg] = useState<string | null>(null);
  const [checkFeedback, setCheckFeedback] = useState<{
    tone: 'ok' | 'warn' | 'err';
    text: string;
  } | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copiedLocalOnly, setCopiedLocalOnly] = useState(false);
  const [cookieInfo, setCookieInfo] = useState<{
    checked: boolean;
    hasCookies?: boolean;
    cookiePath?: string | null;
    version?: number;
    localOnlyMode?: boolean;
    baseUrl?: string | null;
  }>({ checked: false });
  const [validatingCookies, setValidatingCookies] = useState(false);
  const [cookieValidationMsg, setCookieValidationMsg] = useState<{
    tone: 'ok' | 'warn' | 'err';
    text: string;
  } | null>(null);

  const localOnlyCommand = 'NO_TUNNEL=1 bash ~/soheil.sh';
  const handleCopyLocalOnlyCommand = () => {
    void navigator.clipboard?.writeText(localOnlyCommand);
    setCopiedLocalOnly(true);
    setTimeout(() => setCopiedLocalOnly(false), 1800);
  };

  const refreshLiveBridgeMetadata = async () => {
    const probe = await probeTermuxWithAutoFallback({
      tunnelUrl: bridge.tunnelUrl,
      localTimeoutMs: 1100,
      tunnelTimeoutMs: 2500,
    });
    const hit =
      probe.preferredMode === 'local_direct'
        ? probe.localDirect
        : probe.preferredMode === 'browser_tunnel'
          ? probe.browserTunnel
          : null;
    if (hit?.reachable) {
      setCookieInfo({
        checked: true,
        hasCookies: hit.hasCookies,
        cookiePath: hit.cookiePath ?? null,
        version: hit.version,
        localOnlyMode: hit.localOnlyMode,
        baseUrl: hit.baseUrl,
      });
    } else {
      setCookieInfo({
        checked: true,
        hasCookies: healthCheck?.hasCookies,
        version: healthCheck?.version,
        baseUrl: null,
      });
    }
    return hit?.reachable ? hit.baseUrl : null;
  };

  useEffect(() => {
    if (!open) return;
    void refreshLiveBridgeMetadata();
  }, [open, bridge.tunnelUrl]);

  const handleValidateCookies = async () => {
    if (validatingCookies) return;
    setValidatingCookies(true);
    setCookieValidationMsg({ tone: 'warn', text: 'در حال تست سلامت cookies.txt با yt-dlp...' });
    try {
      const targetBase =
        cookieInfo.baseUrl || (await refreshLiveBridgeMetadata()) || LOCAL_TERMUX_BRIDGE_URL;
      const result = await validateTermuxCookiesDirect({
        baseUrl: targetBase,
        pairingCode: bridge.pairingCode,
        youtubeUrl: activeYoutubeUrl || undefined,
      });
      if (result.valid) {
        setCookieInfo((prev) => ({ ...prev, checked: true, hasCookies: true }));
        setCookieValidationMsg({
          tone: 'ok',
          text: `کوکی‌ها سالم و فعال هستند! عنوان تست‌شده: ${result.title || 'YouTube OK'}`,
        });
      } else {
        setCookieValidationMsg({
          tone: 'err',
          text: result.reason || 'کوکی‌ها معتبر نیستند یا منقضی شده‌اند.',
        });
      }
    } catch (err) {
      setCookieValidationMsg({
        tone: 'err',
        text: err instanceof Error ? err.message : 'اتصال به پل Termux برای تست کوکی ناموفق بود.',
      });
    } finally {
      setValidatingCookies(false);
    }
  };

  const serverTunnelUrl = bridge.tunnelUrl || '';
  useEffect(() => {
    if (serverTunnelUrl && !tunnelInput.trim()) {
      setTunnelInput(serverTunnelUrl);
    }
  }, [serverTunnelUrl, tunnelInput]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const applyRawTunnelText = (raw: string, showAutoCleanNotice = false) => {
    setTunnelErrorMsg(null);
    setTunnelStatusMsg(null);
    setTunnelWarningMsg(null);
    if (!raw.trim()) {
      setTunnelInput('');
      return null;
    }
    const extracted = normalizeAndExtractBridgeTunnelUrl(raw);
    if (extracted.ok) {
      setTunnelInput(extracted.baseUrl);
      if (showAutoCleanNotice && extracted.extractedFromNoise) {
        setTunnelStatusMsg(`لینک تمیز از متن ترموکس استخراج شد: ${extracted.baseUrl}`);
      }
      return extracted.baseUrl;
    }
    setTunnelInput(raw.replace(/[\r\n]+/g, ' ').trim());
    if (showAutoCleanNotice) {
      setTunnelErrorMsg(extracted.error);
    }
    return null;
  };

  const handlePasteFromClipboard = async () => {
    setTunnelErrorMsg(null);
    setTunnelStatusMsg(null);
    setTunnelWarningMsg(null);
    try {
      const txt = await navigator.clipboard?.readText();
      if (!txt) {
        setTunnelErrorMsg('کلیپ‌بورد خالی است. ابتدا لینک تانل را از Termux کپی کنید.');
        return;
      }
      applyRawTunnelText(txt, true);
    } catch {
      setTunnelErrorMsg('دسترسی به کلیپ‌بورد داده نشد؛ متن را دستی داخل کادر پیست کنید.');
    }
  };

  const handleCopyCommand = () => {
    void navigator.clipboard?.writeText(oneLineCommand);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1800);
  };

  const handleCopyOfflineCommand = () => {
    if (!offlineCommand) return;
    void navigator.clipboard?.writeText(offlineCommand);
    setCopiedOffline(true);
    setTimeout(() => setCopiedOffline(false), 2000);
  };

  const handleCopyRestartCommand = () => {
    void navigator.clipboard?.writeText(quickRestartCommand);
    setCopiedRestart(true);
    setTimeout(() => setCopiedRestart(false), 1800);
  };

  const termuxUnlockCommand =
    'pkill -9 apt apt-get dpkg || true; dpkg --configure -a; DEBIAN_FRONTEND=noninteractive apt-get update -y && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y -o Dpkg::Options::="--force-confold" && apt-get install -y libc++ nodejs ffmpeg';
  const handleCopyUnlockCommand = () => {
    void navigator.clipboard?.writeText(termuxUnlockCommand);
    setCopiedUnlock(true);
    setTimeout(() => setCopiedUnlock(false), 1800);
  };

  const handleConnectTunnel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onRegisterTunnel || !tunnelInput.trim()) return;
    setTunnelErrorMsg(null);
    setTunnelStatusMsg(null);
    setTunnelWarningMsg(null);
    const extracted = normalizeAndExtractBridgeTunnelUrl(tunnelInput);
    if (!extracted.ok) {
      setTunnelErrorMsg(extracted.error);
      return;
    }
    setTunnelInput(extracted.baseUrl);
    setBusy(true);
    try {
      const result = await onRegisterTunnel(extracted.baseUrl);
      if (result && !result.online) {
        setTunnelWarningMsg(
          result.healthCheck?.error
            ? `لینک ثبت شد اما اتصال هنوز برقرار نشد: ${result.healthCheck.error}`
            : 'لینک ثبت شد اما تانل هنوز پاسخ نداد. مطمئن شوید Termux باز است و دوباره «بررسی اتصال» را بزنید.'
        );
      } else {
        const latency = result?.healthCheck?.latencyMs
          ? ` (${result.healthCheck.latencyMs}ms)`
          : '';
        const modeLabel =
          result?.healthCheck?.mode === 'local_direct'
            ? `متصل مستقیم روی گوشی (127.0.0.1:8787 — بدون نیاز به تانل!)${latency}`
            : result?.healthCheck?.mode === 'browser_tunnel'
              ? `تانل روی گوشی زنده است (اتصال مستقیم مرورگر)${latency}`
              : `تانل ترموکس با موفقیت متصل و تأیید شد!${latency}`;
        setTunnelStatusMsg(modeLabel);
        setCheckFeedback({
          tone: 'ok',
          text: modeLabel,
        });
      }
    } catch (err) {
      setTunnelErrorMsg(err instanceof Error ? err.message : 'ثبت آدرس تانل ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  const handleCheckConnection = async () => {
    if (checking) return;
    setChecking(true);
    setCheckFeedback(null);
    const timeLabel = new Date().toLocaleTimeString('fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    try {
      if (onTestBridge) {
        const res = await onTestBridge();
        if (res?.online) {
          const latency = res.healthCheck?.latencyMs ? ` (${res.healthCheck.latencyMs}ms)` : '';
          const modeText =
            res.healthCheck?.mode === 'local_direct'
              ? `متصل مستقیم روی گوشی (127.0.0.1:8787 · بدون نیاز به تانل!)${latency}`
              : res.healthCheck?.mode === 'browser_tunnel'
                ? `تانل روی گوشی زنده است (اتصال مستقیم مرورگر)${latency}`
                : `تانل Termux متصل و فعال است${latency}`;
          setCheckFeedback({
            tone: 'ok',
            text: `${modeText} — ${timeLabel}`,
          });
        } else if (!res?.tunnelUrl) {
          const hasDraft = Boolean(tunnelInput.trim());
          setCheckFeedback({
            tone: 'warn',
            text: hasDraft
              ? `هنوز لینکی ثبت نشده — ابتدا دکمه «اتصال تانل» را بزنید (${timeLabel}).`
              : `اتصال مستقیم (127.0.0.1:8787) و لینک تانل هیچ‌کدام فعال نیستند — اسکریپت جدید را یک‌بار در Termux اجرا کنید (${timeLabel}).`,
          });
        } else {
          setCheckFeedback({
            tone: 'err',
            text: `${res.healthCheck?.error || 'تانل پاسخ نداد.'} (${timeLabel})`,
          });
        }
      } else {
        await onRefreshStatus();
        setCheckFeedback({
          tone: online ? 'ok' : 'warn',
          text: online
            ? `وضعیت به‌روزرسانی شد: متصل (${timeLabel})`
            : `وضعیت به‌روزرسانی شد: متصل نیست (${timeLabel})`,
        });
      }
    } catch {
      setCheckFeedback({
        tone: 'err',
        text: `خطا در بررسی ارتباط با سرور (${timeLabel}).`,
      });
    } finally {
      setChecking(false);
    }
  };

  const handleSavePatch = async (patch: {
    capturePreference?: CapturePreference;
    ytdlnisEnabled?: boolean;
    termuxEnabled?: boolean;
    regenerateCode?: boolean;
  }) => {
    setBusy(true);
    try {
      await onUpdatePreference(patch);
    } finally {
      setBusy(false);
    }
  };

  const testYtdlnisUrl = activeYoutubeUrl?.trim() || 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
  const ytdlnisSample = buildYtdlnisIntentUrl(testYtdlnisUrl, 10, 45);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mobile-capture-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-5 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="my-auto w-full max-w-2xl rounded-2xl border border-slate-800 bg-[#131720] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Smartphone className="h-5 w-5 text-amber-400 shrink-0" aria-hidden="true" />
            <div>
              <h2 id="mobile-capture-modal-title" className="text-sm sm:text-base font-extrabold text-slate-100">
                تنظیمات دریافت سریع ویدیو از یوتیوب روی موبایل
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                بدون نیاز به ضبط صفحه نمایش یا اشغال رم گوشی (مناسب سامسونگ A10 و گوشی‌های ۲GB)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="بستن پنجره دریافت موبایل"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {serverCapabilities &&
          (!serverCapabilities.ffmpegReady ||
            !serverCapabilities.ytDlpAvailable ||
            !serverCapabilities.geminiConfigured ||
            !serverCapabilities.youtubeApiConfigured) && (
            <div
              role="status"
              className="border-b border-amber-500/30 bg-amber-500/10 px-5 py-2.5 text-[11px] leading-relaxed text-amber-100"
            >
              {!serverCapabilities.ffmpegReady && <div>سرور فعلاً FFmpeg ندارد؛ مسیر رندر سرور غیرفعال است.</div>}
              {!serverCapabilities.ytDlpAvailable && <div>سرور فعلاً yt-dlp ندارد؛ دانلود از Termux یا YTDLnis استفاده خواهد شد.</div>}
              {!serverCapabilities.geminiConfigured && <div>کلید Gemini تنظیم نشده است؛ دستیار هوشمند تا تنظیم کلید غیرفعال است.</div>}
              {!serverCapabilities.youtubeApiConfigured && <div>کلید YouTube API تنظیم نشده است؛ شکار کانال ممکن است محدود باشد.</div>}
            </div>
          )}

        {/* Body */}
        <div className="p-5 space-y-5 max-h-[80vh] overflow-y-auto">
          {/* Default Autopilot Behavior */}
          <div className="rounded-xl border border-slate-800 bg-[#0B0D12] p-4 space-y-2.5">
            <label
              htmlFor="capture-preference-select"
              className="block text-xs font-bold text-slate-200"
            >
              رفتار پیش‌فرض اتوپایلت وقتی فایل MP4 در گالری نباشد:
            </label>
            <select
              id="capture-preference-select"
              data-testid="mobile-capture-pref-select"
              value={bridge.capturePreference}
              disabled={busy}
              onChange={(e) =>
                void handleSavePatch({ capturePreference: e.target.value as CapturePreference })
              }
              className="min-h-[44px] w-full rounded-lg border border-slate-700 bg-[#131720] px-3 text-xs font-semibold text-slate-100 focus:border-amber-400 focus:outline-none"
            >
              <option value="ask">همیشه هنگام اتوپایلت بپرس (Termux یا YTDLnis)</option>
              <option value="ytdlnis">فقط روش اول: لینک سریع به YTDLnis + اشتراک با PWA</option>
              <option value="termux">فقط روش دوم: دریافت خودکار از پل Termux گوشی</option>
              <option value="screen_rec">فقط ضبط/پخش‌کننده داخلی مرورگر</option>
            </select>
          </div>

          {/* Method A: YTDLnis + PWA Share Target */}
          <section className="rounded-xl border border-slate-800 bg-[#0B0D12] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Download className="h-4 w-4 text-amber-400 shrink-0" aria-hidden="true" />
                <div>
                  <h3 className="text-xs sm:text-sm font-extrabold text-slate-100">
                    روش ۱ (آسان و سبک): YTDLnis + اشتراک مستقیم به اپ
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    فقط همان ۳۰ ثانیه کلیدی دانلود می‌شود تا رم گوشی اشغال نشود
                  </p>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bridge.ytdlnisEnabled}
                  disabled={busy}
                  onChange={(e) => void handleSavePatch({ ytdlnisEnabled: e.target.checked })}
                  className="h-4 w-4 accent-amber-500"
                />
                <span>فعال</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <a
                href={ytdlnisSample.intentUrl}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/15 px-3.5 py-1.5 text-xs font-bold text-amber-300 hover:bg-amber-500/25"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span>تست باز کردن برش نمونه در YTDLnis</span>
              </a>
            </div>

            <details className="rounded-lg border border-slate-800 bg-[#131720] px-3 py-2 text-xs">
              <summary className="cursor-pointer font-bold text-slate-300 select-none py-1">
                راهنمای مرحله‌به‌مرحله راه‌اندازی (۳ دقیقه)
              </summary>
              <ol className="mt-2 space-y-1.5 pr-4 list-decimal text-[11px] text-slate-300 leading-relaxed border-t border-slate-800/80 pt-2">
                <li>اپ رایگان و متن‌باز <strong>YTDLnis</strong> را روی گوشی اندروید خود نصب کنید.</li>
                <li>در مرورگر Chrome همین استودیو را با دکمه «نصب اپ (PWA)» به صفحه اصلی گوشی اضافه کنید تا به عنوان مقصد اشتراک‌گذاری (Share Target) شناخته شود.</li>
                <li>پس از زدن دکمه دانلود برش در استودیو، YTDLnis با زمان دقیق باز می‌شود؛ دانلود را بزنید و فایل کوتاه شده را مستقیم به «استودیو سهیل اقتصادی» Share کنید تا خودکار وارد تدوینگر شود.</li>
              </ol>
            </details>
          </section>

          {/* Method B: Termux Auto-Pairing Bridge */}
          <section className="rounded-xl border border-slate-800 bg-[#0B0D12] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <Terminal className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="min-w-0">
                  <h3 className="text-xs sm:text-sm font-extrabold text-slate-100">
                    روش ۲ (تمام‌اتوماتیک ۱ کلیکی): پل Termux موبایل
                  </h3>
                  <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px]">
                    {online ? (
                      <span className="inline-flex flex-wrap items-center gap-1.5 text-emerald-400 font-bold">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {healthCheck?.mode === 'local_direct'
                            ? 'متصل مستقیم روی گوشی (127.0.0.1:8787)'
                            : healthCheck?.mode === 'browser_tunnel'
                              ? 'متصل مستقیم از تانل روی مرورگر'
                              : 'متصل و آماده دریافت خودکار'}
                          {healthCheck?.latencyMs ? ` (${healthCheck.latencyMs}ms)` : ''}
                        </span>
                        {(() => {
                          const grade = getBridgeLatencyGrade(healthCheck?.latencyMs);
                          if (!grade) return null;
                          const colorClass =
                            grade.grade === 'fast'
                              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                              : grade.grade === 'ok'
                                ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                                : 'border-rose-500/40 bg-rose-500/15 text-rose-200';
                          return (
                            <span
                              title={grade.advice}
                              className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${colorClass}`}
                            >
                              {grade.label}
                            </span>
                          );
                        })()}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-slate-400">
                        <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {bridge.tunnelUrl
                            ? 'قطع شده — برای جزئیات «بررسی اتصال» را بزنید'
                            : 'در انتظار اجرای دستور روی Termux'}
                        </span>
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bridge.termuxEnabled}
                  disabled={busy}
                  onChange={(e) => void handleSavePatch({ termuxEnabled: e.target.checked })}
                  className="h-4 w-4 accent-amber-500"
                />
                <span>فعال</span>
              </label>
            </div>

            <div className="rounded-lg border border-slate-800 bg-[#131720] px-3 py-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs">
                  <span className="text-slate-400">کد جفت‌سازی امن: </span>
                  <strong
                    data-testid="bridge-pairing-code"
                    dir="ltr"
                    className="font-mono-num text-amber-300 tracking-widest select-all"
                  >
                    {bridge.pairingCode}
                  </strong>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="bridge-check-btn"
                    disabled={checking || busy}
                    onClick={() => void handleCheckConnection()}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded border border-slate-600 bg-slate-900 px-3 text-[11px] font-bold text-slate-100 hover:border-amber-400/60 hover:text-amber-200 disabled:opacity-60 select-none"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${checking ? 'animate-spin text-amber-400' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{checking ? 'در حال بررسی...' : 'بررسی اتصال'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy || checking}
                    onClick={() => void handleSavePatch({ regenerateCode: true })}
                    className="min-h-[36px] rounded border border-slate-700 bg-slate-900 px-2.5 text-[11px] font-semibold text-slate-300 hover:text-amber-300 select-none"
                  >
                    کد جدید
                  </button>
                </div>
              </div>
              {checkFeedback && (
                <div
                  role="status"
                  data-testid="bridge-check-feedback"
                  className={`rounded-md border px-2.5 py-1.5 text-[11px] font-semibold leading-relaxed ${
                    checkFeedback.tone === 'ok'
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                      : checkFeedback.tone === 'warn'
                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                        : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                  }`}
                >
                  {checkFeedback.text}
                </div>
              )}
            </div>

            <div className="space-y-3">
              {/* Zero-Tunnel Local Mode + Cookies Health Card */}
              <div
                data-testid="termux-local-only-card"
                className="rounded-lg border border-sky-500/40 bg-sky-500/10 p-3 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="text-xs font-extrabold text-sky-200">
                      حالت سریع محلی (بدون کلادفلر - پینگ صفر)
                    </div>
                    <div className="text-[10px] text-slate-300">
                      روی همین گوشی بدون نیاز به تانل، مستقیم به{' '}
                      <span dir="ltr" className="font-mono-num text-sky-300">127.0.0.1:8787</span> وصل می‌شود
                      {cookieInfo.version ? ` · نسخه پل v${cookieInfo.version}` : ''}.
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="copy-local-only-cmd-btn"
                    onClick={handleCopyLocalOnlyCommand}
                    className="inline-flex min-h-[30px] items-center gap-1 rounded bg-sky-400 px-2.5 text-[10px] font-black text-slate-950 hover:bg-sky-300"
                  >
                    {copiedLocalOnly ? (
                      <>
                        <Check className="h-3 w-3" aria-hidden="true" />
                        <span>کپی شد</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        <span>کپی دستور محلی</span>
                      </>
                    )}
                  </button>
                </div>

                <pre
                  dir="ltr"
                  className="rounded border border-sky-500/30 bg-black/60 px-2.5 py-1.5 text-[11px] font-mono-num text-sky-300"
                >
                  {localOnlyCommand}
                </pre>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-sky-500/20 pt-2">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="text-slate-300 font-semibold">وضعیت cookies.txt:</span>
                    <span
                      data-testid="termux-cookies-badge"
                      className={`font-bold ${
                        cookieInfo.hasCookies === true || healthCheck?.hasCookies === true
                          ? 'text-emerald-300'
                          : cookieInfo.checked && cookieInfo.hasCookies === false
                            ? 'text-rose-300'
                            : 'text-slate-400'
                      }`}
                    >
                      {cookieInfo.hasCookies === true || healthCheck?.hasCookies === true
                        ? `شناسایی شد${cookieInfo.cookiePath ? ` (${cookieInfo.cookiePath})` : ''}`
                        : cookieInfo.checked && cookieInfo.hasCookies === false
                          ? 'پیدا نشد (/sdcard/Download/cookies.txt)'
                          : 'نامشخص (ابتدا بررسی اتصال)'}
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="validate-cookies-btn"
                    disabled={validatingCookies || checking || busy}
                    onClick={() => void handleValidateCookies()}
                    className="inline-flex min-h-[32px] items-center gap-1.5 rounded border border-emerald-500/50 bg-emerald-500/15 px-2.5 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${validatingCookies ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{validatingCookies ? 'در حال تست...' : 'تست سلامت کوکی‌ها'}</span>
                  </button>
                </div>

                {validatingCookies && (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                    <div className="h-full w-2/3 animate-pulse rounded-full bg-emerald-400" />
                  </div>
                )}

                {cookieValidationMsg && (
                  <div
                    role="status"
                    data-testid="validate-cookies-feedback"
                    className={`rounded-md border px-2.5 py-1.5 text-[11px] font-semibold leading-relaxed ${
                      cookieValidationMsg.tone === 'ok'
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : cookieValidationMsg.tone === 'warn'
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                          : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                    }`}
                  >
                    {cookieValidationMsg.text}
                  </div>
                )}
              </div>

              {/* Quick 2-second restart after Termux was closed */}
              <div
                data-testid="termux-quick-restart-card"
                className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-3 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-emerald-200">
                    اگر قبلاً نصب کرده‌اید و Termux بسته شده (اجرای سریع ۲ ثانیه‌ای بدون نصب مجدد):
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyRestartCommand}
                    className="inline-flex min-h-[28px] items-center gap-1 rounded bg-emerald-500 px-2.5 text-[10px] font-extrabold text-slate-950 hover:bg-emerald-400"
                  >
                    {copiedRestart ? (
                      <>
                        <Check className="h-3 w-3" aria-hidden="true" />
                        <span>کپی شد</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        <span>کپی دستور سریع</span>
                      </>
                    )}
                  </button>
                </div>
                <pre
                  dir="ltr"
                  className="rounded border border-emerald-500/30 bg-black/60 px-2.5 py-1.5 text-[11px] font-mono-num text-emerald-300"
                >
                  {quickRestartCommand}
                </pre>
                <p className="text-[10px] text-slate-300 leading-relaxed">
                  هر بار Termux کامل بسته شود، <span dir="ltr">trycloudflare</span> یک لینک جدید می‌سازد؛ برای همین فقط همین دستور کوتاه را بزنید و لینک جدید را پایین ثبت کنید (یا از نوتیفیکیشن Termux گزینه <strong>Acquire wakelock</strong> را بزنید تا در پس‌زمینه باز بماند).
                </p>
              </div>

              {offlineCommand && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 space-y-2.5">
                  <div className="text-[11px] font-bold text-amber-200 leading-relaxed">
                    نسخه جدید (اتصال مستقیم گوشی <span dir="ltr">127.0.0.1:8787</span> + بدون خطای پروکسی و 502): دکمه زیر را بزنید، داخل Termux پیست و Enter کنید. وقتی Termux روی همین گوشی باز باشد، اپ حتی بدون تانل Cloudflare مستقیم وصل می‌شود!
                  </div>
                  <button
                    type="button"
                    data-testid="copy-offline-termux-btn"
                    onClick={handleCopyOfflineCommand}
                    className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#F5A623] px-3.5 text-xs font-black text-slate-950 hover:bg-amber-400 transition-colors"
                  >
                    {copiedOffline ? (
                      <>
                        <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>اسکریپت جدید کپی شد — داخل Termux پیست و Enter کنید</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>کپی اسکریپت جدید Termux (اتصال مستقیم + HTTP/2)</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {onRegisterTunnel && (
                <form
                  onSubmit={handleConnectTunnel}
                  className="rounded-lg border border-slate-800 bg-[#131720] p-3 space-y-2.5"
                >
                  <label
                    htmlFor="manual-tunnel-url-input"
                    className="block text-[11px] font-bold text-slate-300"
                  >
                    ثبت لینک تانل خروجی Termux (اگر اتصال خودکار انجام نشد):
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id="manual-tunnel-url-input"
                      data-testid="manual-tunnel-url-input"
                      type="text"
                      inputMode="url"
                      autoCapitalize="off"
                      autoCorrect="off"
                      spellCheck={false}
                      dir="ltr"
                      value={tunnelInput}
                      onChange={(e) => {
                        setTunnelErrorMsg(null);
                        setTunnelStatusMsg(null);
                        setTunnelWarningMsg(null);
                        setTunnelInput(e.target.value);
                      }}
                      onPaste={(e) => {
                        const pasted = e.clipboardData.getData('text');
                        if (pasted) {
                          e.preventDefault();
                          applyRawTunnelText(pasted, true);
                        }
                      }}
                      placeholder="https://example-word.trycloudflare.com"
                      className="min-h-[40px] flex-1 min-w-0 rounded-lg border border-slate-700 bg-[#090C12] px-3 text-xs font-mono-num text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                    />
                    <div className="flex gap-2 shrink-0">
                      <button
                        type="button"
                        data-testid="manual-tunnel-paste-btn"
                        onClick={() => void handlePasteFromClipboard()}
                        className="min-h-[40px] inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-3 text-xs font-bold text-slate-200 hover:border-amber-400/50 hover:text-amber-300 whitespace-nowrap"
                      >
                        <ClipboardPaste className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>چسباندن</span>
                      </button>
                      <button
                        type="submit"
                        data-testid="manual-tunnel-connect-btn"
                        disabled={busy || !tunnelInput.trim()}
                        className="min-h-[40px] flex-1 sm:flex-initial rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-3.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-45 whitespace-nowrap"
                      >
                        {busy ? 'در حال بررسی...' : 'اتصال تانل'}
                      </button>
                    </div>
                  </div>
                  <p className="text-[10px] text-slate-400 leading-relaxed">
                    حتی اگر خط‌های شکسته ترموکس یا متن <span dir="ltr">TUNNEL LINK:</span> را کامل کپی و پیست کنید، استودیو لینک سالم را خودکار جدا می‌کند.
                  </p>
                  {tunnelStatusMsg && (
                    <div
                      data-testid="manual-tunnel-status"
                      className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 break-all"
                    >
                      {tunnelStatusMsg}
                    </div>
                  )}
                  {tunnelWarningMsg && (
                    <div
                      role="status"
                      data-testid="manual-tunnel-warning"
                      className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200 leading-relaxed"
                    >
                      {tunnelWarningMsg}
                    </div>
                  )}
                  {tunnelErrorMsg && (
                    <div
                      role="alert"
                      data-testid="manual-tunnel-error"
                      className="rounded-md border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-rose-300 leading-relaxed"
                    >
                      {tunnelErrorMsg}
                    </div>
                  )}
                </form>
              )}

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span>دستور تک‌خطی (برای دامنه عمومی بعد از Publish):</span>
                  <button
                    type="button"
                    onClick={handleCopyCommand}
                    className="inline-flex items-center gap-1 font-bold text-amber-300 hover:underline whitespace-nowrap shrink-0"
                  >
                    {copiedCmd ? (
                      <>
                        <Check className="h-3 w-3" aria-hidden="true" />
                        <span>کپی شد</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        <span>کپی دستور</span>
                      </>
                    )}
                  </button>
                </div>
                <pre
                  dir="ltr"
                  data-testid="termux-one-line-cmd"
                  className="overflow-x-auto rounded-lg border border-slate-800 bg-black/70 p-2.5 text-[11px] font-mono-num text-emerald-300 select-all"
                >
                  {oneLineCommand}
                </pre>
              </div>
            </div>

            <details className="rounded-lg border border-slate-800 bg-[#131720] px-3 py-2 text-xs">
              <summary className="cursor-pointer font-bold text-slate-300 select-none py-1">
                راهنمای مرحله‌به‌مرحله Termux (یک‌بار اجرا) + رفع قفل apt و خطای node/ffmpeg
              </summary>
              <ol className="mt-2 space-y-1.5 pr-4 list-decimal text-[11px] text-slate-300 leading-relaxed border-t border-slate-800/80 pt-2">
                <li>برنامه <strong>Termux</strong> (نسخه F-Droid یا GitHub) را روی گوشی نصب کنید.</li>
                <li>برای بسته نشدن در پس‌زمینه سامسونگ A10، نوتیفیکیشن Termux را بکشید و <strong>Acquire wakelock</strong> را بزنید.</li>
                <li>دکمه طلایی <strong>«کپی اسکریپت جدید Termux»</strong> را بزنید، داخل Termux پیست و Enter کنید.</li>
                <li>اگر خطای <span dir="ltr" className="font-mono-num text-amber-300">Waiting for cache lock</span>، <span dir="ltr" className="font-mono-num text-amber-300">CANNOT LINK EXECUTABLE "node"</span> یا <span dir="ltr" className="font-mono-num text-amber-300">Errors were encountered while processing: ffmpeg</span> دیدید: همین اسکریپت جدید آن را خودکار با آپدیت <span dir="ltr">libc++</span> رفع می‌کند (یا یک‌بار دستور ترمیم زیر را بزنید و دوباره اسکریپت را اجرا کنید):</li>
              </ol>
              <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-slate-700 bg-black/60 px-2.5 py-1.5">
                <code dir="ltr" className="overflow-x-auto text-[10px] font-mono-num text-amber-300 select-all">
                  {termuxUnlockCommand}
                </code>
                <button
                  type="button"
                  data-testid="copy-termux-unlock-btn"
                  onClick={handleCopyUnlockCommand}
                  className="shrink-0 rounded bg-slate-800 px-2 py-1 text-[10px] font-bold text-slate-200 hover:bg-slate-700"
                >
                  {copiedUnlock ? 'کپی شد' : 'کپی دستور ترمیم'}
                </button>
              </div>
            </details>

            {/* User-Friendly No-Tunnel Disconnect Recovery Guide */}
            <TermuxRecoveryCard
              testId="mobile-notunnel-recovery-guide"
              guide={buildNoTunnelRecoveryGuide({
                localDirect:
                  cookieInfo.checked && cookieInfo.baseUrl === LOCAL_TERMUX_BRIDGE_URL
                    ? {
                        reachable: true,
                        baseUrl: LOCAL_TERMUX_BRIDGE_URL,
                        latencyMs: healthCheck?.latencyMs ?? 15,
                        hasCookies: cookieInfo.hasCookies,
                        version: cookieInfo.version,
                      }
                    : online
                      ? null
                      : { reachable: false, baseUrl: LOCAL_TERMUX_BRIDGE_URL, latencyMs: 0 },
                browserTunnel:
                  cookieInfo.checked && cookieInfo.baseUrl && cookieInfo.baseUrl !== LOCAL_TERMUX_BRIDGE_URL
                    ? {
                        reachable: true,
                        baseUrl: cookieInfo.baseUrl,
                        latencyMs: healthCheck?.latencyMs ?? 220,
                        hasCookies: cookieInfo.hasCookies,
                        version: cookieInfo.version,
                      }
                    : null,
                serverOnline: online,
                serverTechnicalCode: healthCheck?.technicalCode,
                lastErrorText:
                  tunnelErrorMsg ||
                  (checkFeedback?.tone === 'err' ? checkFeedback.text : null) ||
                  healthCheck?.error ||
                  null,
                hasCookies: cookieInfo.hasCookies ?? healthCheck?.hasCookies,
                bridgeVersion: cookieInfo.version ?? healthCheck?.version,
              })}
              compact
              testing={checking}
              onRetryTest={() => void onRefreshStatus()}
            />
          </section>
        </div>
      </div>
    </div>
  );
};
