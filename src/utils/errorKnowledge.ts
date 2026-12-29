import type { StudioLogEntry } from '../shared/types';

export type ErrorCategory =
  | 'termux'
  | 'tunnel'
  | 'ytdlp'
  | 'cookies'
  | 'media'
  | 'gemini'
  | 'youtube'
  | 'network'
  | 'unknown';

export type ErrorSeverity = 'critical' | 'warning' | 'info';

export type RecommendedRecoveryAction =
  | 'restart_termux_local'
  | 'kill_stuck_port'
  | 'update_termux_bridge'
  | 'refresh_cookies'
  | 'update_ytdlp'
  | 'grant_storage_permission'
  | 'clean_partial_files'
  | 'retry_now'
  | 'wait_and_retry'
  | 'switch_youtube_account'
  | 'check_api_key'
  | 'check_network'
  | 'open_advanced_logs';

export interface ErrorDiagnosis {
  ruleId: string;
  category: ErrorCategory;
  severity: ErrorSeverity;
  titleFa: string;
  causeFa: string;
  quickFixFa: string;
  stepsFa: string[];
  termuxCommand?: string;
  commandLabel?: string;
  autoRetryable: boolean;
  recommendedAction: RecommendedRecoveryAction;
}

export interface SummarizedErrorGroup {
  diagnosis: ErrorDiagnosis;
  count: number;
  latestTimestamp: string;
  sampleEntry: StudioLogEntry;
  entryIds: string[];
}

interface DiagnosisRule extends Omit<ErrorDiagnosis, 'ruleId'> {
  id: string;
  patterns: RegExp[];
  sources?: StudioLogEntry['source'][];
  httpStatuses?: number[];
}

const DIAGNOSIS_RULES: DiagnosisRule[] = [
  // ── 1. Termux Local / No-Tunnel Bridge ────────────────────────────────────
  {
    id: 'termux_port_busy',
    category: 'termux',
    severity: 'critical',
    titleFa: 'پورت 8787 در Termux اشغال است',
    causeFa: 'یک نسخه قدیمی از پل Termux (bridge.mjs) هنوز در پس‌زمینه باز است و اجازه اجرای نسخه جدید را نمی‌دهد.',
    quickFixFa: 'فرآیند قبلی را ببند و پل محلی را دوباره بدون تونل اجرا کن.',
    stepsFa: [
      'در Termux دستور بستن نسخه قبلی را اجرا کن.',
      'بلافاصله اسکریپت محلی را دوباره بالا بیاور.',
      'برگرد به استودیو و «تست مجدد» را بزن.',
    ],
    termuxCommand: 'pkill -f bridge.mjs; NO_TUNNEL=1 bash ~/soheil.sh',
    commandLabel: 'آزادسازی پورت و اجرای مجدد',
    autoRetryable: false,
    recommendedAction: 'kill_stuck_port',
    patterns: [/eaddrinuse/i, /address already in use/i, /port\s*8787.*in use/i],
  },
  {
    id: 'termux_local_refused',
    category: 'termux',
    severity: 'critical',
    titleFa: 'پل محلی Termux خاموش است یا بسته شده',
    causeFa: 'برنامه Termux در حال اجرا نیست یا اندروید آن را در پس‌زمینه متوقف کرده است (اتصال 127.0.0.1:8787 رد شد).',
    quickFixFa: 'در Termux دستور NO_TUNNEL=1 bash ~/soheil.sh را اجرا کن و Termux را باز نگه دار.',
    stepsFa: [
      'اپلیکیشن Termux را روی همین گوشی باز کن.',
      'دستور اجرای مستقیم بدون تونل را اجرا کن.',
      'اگر گوشی صفحه را خاموش می‌کند، قفل بیداری (termux-wake-lock) را فعال نگه دار.',
      'در استودیو روی «تست مجدد اتصال» بزن.',
    ],
    termuxCommand: 'termux-wake-lock; NO_TUNNEL=1 bash ~/soheil.sh',
    commandLabel: 'اجرای پایدار پل No-Tunnel',
    autoRetryable: false,
    recommendedAction: 'restart_termux_local',
    patterns: [
      /127\.0\.0\.1:8787/i,
      /econnrefused/i,
      /err_connection_refused/i,
      /bridge روی termux در حال اجرا نیست/i,
      /termux هنوز متصل نیست/i,
      /failed to fetch.*8787/i,
    ],
  },
  {
    id: 'termux_outdated_bridge',
    category: 'termux',
    severity: 'warning',
    titleFa: 'نسخه اسکریپت Termux قدیمی است',
    causeFa: 'برخی قابلیت‌های جدید (مثل /captions و اعتبارسنجی خودکار کوکی و برش سبک) نیاز به نسخه جدید پل دارند.',
    quickFixFa: 'اسکریپت جدید را از پنجره «اتصال گوشی» کپی کن و یک‌بار در Termux اجرا کن.',
    stepsFa: [
      'روی دکمه «اتصال گوشی» بزن.',
      'دستور نصب نسخه جدید را کپی کن.',
      'در Termux پیست و اجرا کن تا خودکار آپدیت شود.',
    ],
    termuxCommand: 'NO_TUNNEL=1 bash ~/soheil.sh',
    commandLabel: 'اجرای مجدد پل',
    autoRetryable: false,
    recommendedAction: 'update_termux_bridge',
    patterns: [
      /پل قدیمی است/i,
      /نسخه جدید آپدیت کنید/i,
      /endpoint.*not found.*termux/i,
      /unknown route/i,
      /v7 را اجرا کنید/i,
    ],
  },
  {
    id: 'termux_storage_permission',
    category: 'termux',
    severity: 'critical',
    titleFa: 'دسترسی Termux به حافظه گوشی فعال نیست',
    causeFa: 'بدون اجازه حافظه، Termux نمی‌تواند فایل cookies.txt را از پوشه Download بخواند یا کلیپ‌ها را ذخیره کند.',
    quickFixFa: 'دستور termux-setup-storage را بزن و دسترسی را تایید (Allow) کن.',
    stepsFa: [
      'دستور دسترسی حافظه را در Termux اجرا کن.',
      'پنجره اجازه اندروید را روی Allow بزن.',
      'سپس پل را با NO_TUNNEL=1 bash ~/soheil.sh اجرا کن.',
    ],
    termuxCommand: 'termux-setup-storage && ls -lh /sdcard/Download/cookies.txt',
    commandLabel: 'فعال‌سازی دسترسی حافظه',
    autoRetryable: false,
    recommendedAction: 'grant_storage_permission',
    patterns: [
      /eacces/i,
      /permission denied.*sdcard/i,
      /permission denied.*download/i,
      /storage.*permission/i,
      /دسترسی به حافظه/i,
    ],
  },

  // ── 2. Cloudflare Tunnel / Proxy ──────────────────────────────────────────
  {
    id: 'tunnel_proxy_blocked',
    category: 'tunnel',
    severity: 'warning',
    titleFa: 'پروکسی سرور به تونل کلادفلر دسترسی نداشت (502/503/504)',
    causeFa: 'پروکسی خروجی سرور ابری نتوانست از طریق تونل به گوشی وصل شود؛ درحالی‌که روی همین گوشی اصلاً به تونل نیازی نیست.',
    quickFixFa: 'حالت مستقیم محلی (NO_TUNNEL=1) را در Termux روشن کن تا پینگ صفر شود و خطای ۵۰۲ حذف شود.',
    stepsFa: [
      'اگر روی همین گوشی هستی، تونل کلادفلر را کنار بگذار.',
      'در Termux فقط NO_TUNNEL=1 bash ~/soheil.sh را اجرا کن.',
      'اگر از کامپیوتر دیگری وصل می‌شوی، لینک جدید trycloudflare را ثبت کن.',
    ],
    termuxCommand: 'NO_TUNNEL=1 bash ~/soheil.sh',
    commandLabel: 'حذف تونل و اتصال مستقیم',
    autoRetryable: true,
    recommendedAction: 'restart_termux_local',
    patterns: [/proxy response \(50[234]\)/i, /proxy_50[234]/i, /پروکسی خروجی/i, /http 502/i],
    httpStatuses: [502, 503, 504],
  },
  {
    id: 'tunnel_dns_dead',
    category: 'tunnel',
    severity: 'critical',
    titleFa: 'آدرس تونل کلادفلر پیدا نشد (DNS)',
    causeFa: 'لینک قبلی trycloudflare منقضی شده یا Termux بسته شده است.',
    quickFixFa: 'یا مستقیم روی همین گوشی بدون تونل اجرا کن، یا لینک جدید تونل را ثبت کن.',
    stepsFa: [
      'روی همین گوشی فقط NO_TUNNEL=1 bash ~/soheil.sh را بزن.',
      'برای استفاده از دستگاه دیگر، bash ~/soheil.sh را بزن و لینک جدید را جایگزین کن.',
    ],
    termuxCommand: 'NO_TUNNEL=1 bash ~/soheil.sh',
    commandLabel: 'سوییچ به حالت No-Tunnel',
    autoRetryable: false,
    recommendedAction: 'restart_termux_local',
    patterns: [/enotfound/i, /eai_again/i, /dns پیدا نشد/i, /could not resolve host/i],
  },
  {
    id: 'network_reset_or_vpn',
    category: 'network',
    severity: 'warning',
    titleFa: 'اتصال وسط کار قطع شد (ECONNRESET / تغییر VPN)',
    causeFa: 'قطع و وصل لحظه‌ای اینترنت موبایل، تغییر سرور VPN یا به خواب رفتن Termux در پس‌زمینه.',
    quickFixFa: 'VPN را ثابت نگه دار، termux-wake-lock را فعال کن و دوباره تلاش کن.',
    stepsFa: [
      'وضعیت اینترنت موبایل و VPN را ثابت کن.',
      'در Termux مطمئن شو هنوز فعال است و پیام خطا نداده.',
      'روی تلاش مجدد بزن — کلیپ‌های قبلی از دست نرفته‌اند.',
    ],
    termuxCommand: 'termux-wake-lock',
    commandLabel: 'جلوگیری از خواب رفتن Termux',
    autoRetryable: true,
    recommendedAction: 'retry_now',
    patterns: [
      /econnreset/i,
      /other side closed/i,
      /und_err_socket/i,
      /err_network_changed/i,
      /socket hang up/i,
      /اتصال به تانل وسط کار قطع شد/i,
    ],
  },
  {
    id: 'tls_cert_error',
    category: 'network',
    severity: 'critical',
    titleFa: 'خطای گواهی امنیتی HTTPS / TLS',
    causeFa: 'ساعت گوشی تنظیم نیست یا VPN / فیلترشکن ترافیک HTTPS را دچار تداخل کرده است.',
    quickFixFa: 'ساعت گوشی را روی خودکار بگذار یا از اتصال مستقیم محلی (NO_TUNNEL=1) استفاده کن.',
    stepsFa: [
      'تنظیمات تاریخ و ساعت گوشی را روی Automatic قرار بده.',
      'از حالت محلی NO_TUNNEL=1 روی همین گوشی استفاده کن.',
    ],
    termuxCommand: 'NO_TUNNEL=1 bash ~/soheil.sh',
    commandLabel: 'اتصال مستقیم بدون TLS تونل',
    autoRetryable: false,
    recommendedAction: 'restart_termux_local',
    patterns: [/cert_/i, /self-signed/i, /tls/i, /ssl.*error/i, /گواهی امنیتی/i],
  },

  // ── 3. YouTube Cookies & yt-dlp ───────────────────────────────────────────
  {
    id: 'cookies_expired_or_bot',
    category: 'cookies',
    severity: 'critical',
    titleFa: 'یوتیوب درخواست را ربات تشخیص داد یا کوکی منقضی شده',
    causeFa: 'فایل cookies.txt وجود ندارد، خالی است یا نشست ورود یوتیوب در آن منقضی شده است.',
    quickFixFa: 'یک فایل cookies.txt تازه از مرورگر لاگین‌شده در /sdcard/Download/cookies.txt بگذار.',
    stepsFa: [
      'مطمئن شو فایل دقیقاً با نام cookies.txt در پوشه Download گوشی قرار دارد.',
      'اگر هنوز خطا داد، دوباره از مرورگر در حالت واردشده کوکی‌ها را اکسپورت کن.',
      'در Termux وجود فایل را با دستور زیر بررسی کن.',
      'سپس از دکمه «تست کوکی‌ها» مطمئن شو سالم است.',
    ],
    termuxCommand: 'ls -lh /sdcard/Download/cookies.txt ~/cookies.txt 2>&1',
    commandLabel: 'بررسی وجود فایل cookies.txt',
    autoRetryable: false,
    recommendedAction: 'refresh_cookies',
    patterns: [
      /sign in to confirm you.?re not a bot/i,
      /confirm you are not a bot/i,
      /cookies.*expired/i,
      /cookies.*invalid/i,
      /کوکی.*منقضی/i,
      /کوکی.*معتبر نیست/i,
      /کوکی.*یافت نشد/i,
      /use --cookies/i,
    ],
  },
  {
    id: 'ytdlp_outdated_or_js_challenge',
    category: 'ytdlp',
    severity: 'warning',
    titleFa: 'yt-dlp قدیمی است یا فرمت ویدیو در دسترس نبود',
    causeFa: 'تغییرات جدید یوتیوب (چالش JS / امضای بازیکن) باعث می‌شود نسخه‌های قدیمی yt-dlp فرمت‌ها را نبینند.',
    quickFixFa: 'yt-dlp را داخل Termux آپدیت کن و دوباره پل را اجرا کن.',
    stepsFa: [
      'دستور آپدیت yt-dlp را در Termux بزن.',
      'در صورت نیاز، پکیج deno یا node را برای حل چالش JS داشته باش.',
      'پس از آپدیت، دوباره تلاش کن.',
    ],
    termuxCommand: 'pip install -U yt-dlp && yt-dlp --version',
    commandLabel: 'آپدیت فوری yt-dlp',
    autoRetryable: false,
    recommendedAction: 'update_ytdlp',
    patterns: [
      /requested format is not available/i,
      /n challenge solving failed/i,
      /remote component challenge solver/i,
      /signature extraction failed/i,
      /yt-dlp blocked/i,
      /no video formats found/i,
      /failed to extract any player response/i,
      /only images are available/i,
    ],
  },

  // ── 4. Media / Timeout / FFmpeg / Disk ────────────────────────────────────
  {
    id: 'missing_video_track',
    category: 'media',
    severity: 'critical',
    titleFa: 'فایل انتخاب‌شده فاقد ترک ویدیویی معتبر است',
    causeFa: 'یا فایل فقط صوتی است (مثل m4a/mp3)، یا دانلود ناقص بوده (.part)، یا مسیر اشتباه به اندپوینت صوتی رفته است.',
    quickFixFa: 'فایل‌های ناقص را پاک کن و از کامل بودن mp4 مطمئن شو.',
    stepsFa: [
      'در Termux فایل‌های ناقص .part و .ytdl را حذف کن.',
      'بررسی کن فایل اصلی با ffprobe دارای استریم ویدیویی (video) باشد.',
      'به جای فایل‌های ناقص، از برش مستقیم هوشمند روی خود اپیزود استفاده کن.',
    ],
    termuxCommand: 'rm -f ~/outputs/*.part ~/outputs/*.ytdl && ls -lh ~/outputs/',
    commandLabel: 'پاکسازی فایل‌های ناقص',
    autoRetryable: false,
    recommendedAction: 'clean_partial_files',
    patterns: [
      /فاقد ترک ویدیویی/i,
      /no video stream/i,
      /lacks a valid video track/i,
      /پاسخ غیر‌ویدیویی/i,
      /صفر بایت یا ناقص/i,
    ],
  },
  {
    id: 'termux_timeout_or_stall',
    category: 'media',
    severity: 'warning',
    titleFa: 'زمان آماده‌سازی یا دانلود در Termux تمام شد (Timeout/Stall)',
    causeFa: 'پردازش کل اپیزود سنگین است یا سرعت اینترنت موبایل لحظه‌ای افت کرده و استریم دیتا متوقف شده است.',
    quickFixFa: 'از برش‌های کوتاه (زیرنویس/صوت سبک) و اتصال مستقیم NO_TUNNEL=1 استفاده کن؛ کلیپ‌های قبلی ذخیره شده‌اند.',
    stepsFa: [
      'روی همین گوشی با NO_TUNNEL=1 وصل شو تا هیچ ترافیکی از تونل عبور نکند.',
      'بجای ارسال کل فایل ۲۵۰ مگابایتی، اجازه بده فقط برش‌های ۳۵ تا ۵۵ ثانیه‌ای گرفته شوند.',
      'دکمه «ادامه کلیپ‌های باقی‌مانده» را بزن تا فقط موارد ناقص تکمیل شوند.',
    ],
    termuxCommand: 'NO_TUNNEL=1 bash ~/soheil.sh',
    commandLabel: 'اتصال سریع مستقیم محلی',
    autoRetryable: true,
    recommendedAction: 'retry_now',
    patterns: [
      /زمان آماده‌سازی.*به پایان رسید/i,
      /زمان انتظار.*تمام شد/i,
      /زمان دریافت.*تمام شد/i,
      /زمان برش فایل.*به پایان رسید/i,
      /متوقف شد \(stall\)/i,
      /timed out/i,
      /timeouterror/i,
      /150 ثانیه/i,
    ],
  },
  {
    id: 'disk_space_full',
    category: 'media',
    severity: 'critical',
    titleFa: 'فضای ذخیره‌سازی گوشی یا سرور پر شده است',
    causeFa: 'فایل‌های موقت قدیمی (.part و کش ویدیوها) جا را پر کرده‌اند.',
    quickFixFa: 'فایل‌های موقت دانلود و خروجی‌های قدیمی غیرضروری را در Termux پاک کن.',
    stepsFa: [
      'میزان فضای آزاد را در Termux ببین.',
      'فایل‌های ناقص .part و .ytdl را حذف کن.',
      'در صورت نیاز، فایل‌های سنگین قدیمی در ~/outputs/ را پاک کن.',
    ],
    termuxCommand: 'df -h ~ && rm -f ~/outputs/*.part ~/outputs/*.ytdl',
    commandLabel: 'بررسی و آزادسازی فضا',
    autoRetryable: false,
    recommendedAction: 'clean_partial_files',
    patterns: [/enospc/i, /no space left on device/i, /disk full/i, /فضای کافی وجود ندارد/i],
  },
  {
    id: 'ffmpeg_render_error',
    category: 'media',
    severity: 'critical',
    titleFa: 'خطا در موتور پردازش ویدیو (FFmpeg)',
    causeFa: 'کدک فایل ورودی آسیب دیده، تایم برش خارج از طول ویدیو بوده یا حافظه رم موقتاً پر شده است.',
    quickFixFa: 'با یک کلیپ سالم یا طول کوتاه‌تر دوباره رندر کن.',
    stepsFa: [
      'مطمئن شو فایل منبع سالم و قابل پخش است.',
      'اگر چند شورتس هم‌زمان خطا داد، از «ادامه/تلاش مجدد ناموفق‌ها» استفاده کن.',
    ],
    autoRetryable: true,
    recommendedAction: 'retry_now',
    patterns: [
      /ffmpeg exited/i,
      /moov atom not found/i,
      /invalid data found when processing input/i,
      /ffprobe.*failed/i,
      /خطا در رندر/i,
    ],
    sources: ['ffmpeg'],
  },

  // ── 5. Gemini AI / Quota / Keys ───────────────────────────────────────────
  {
    id: 'gemini_quota_429',
    category: 'gemini',
    severity: 'warning',
    titleFa: 'سقف مصرف لحظه‌ای هوش مصنوعی پر شده است (429)',
    causeFa: 'تعداد درخواست‌های هم‌زمان یا روزانه به کلید GEMINI_API_KEY موقتاً به سقف رسیده است.',
    quickFixFa: '۳۰ تا ۶۰ ثانیه صبر کن؛ سیستم به صورت خودکار با وقفه دوباره تلاش می‌کند.',
    stepsFa: [
      'کمی صبر کن تا سهمیه دقیقه‌ای ریست شود.',
      'اگر همچنان خطا داد، سهمیه کلید را در Settings > Secrets بررسی کن.',
    ],
    autoRetryable: true,
    recommendedAction: 'wait_and_retry',
    patterns: [/429/i, /resource_exhausted/i, /quota/i, /rate limit/i, /سقف مصرف/i],
    httpStatuses: [429],
  },
  {
    id: 'gemini_invalid_key',
    category: 'gemini',
    severity: 'critical',
    titleFa: 'کلید GEMINI_API_KEY نامعتبر است یا دسترسی ندارد',
    causeFa: 'کلید ثبت‌شده اشتباه است، منقضی شده یا اجازه استفاده از مدل را ندارد.',
    quickFixFa: 'در Settings > Secrets کلید معتبر GEMINI_API_KEY را وارد کن.',
    stepsFa: [
      'به بخش Settings > Secrets در AI Studio برو.',
      'کلید معتبر جمینای را ثبت یا به‌روزرسانی کن.',
      'اسکن سلامت سیستم را دوباره بزن.',
    ],
    autoRetryable: false,
    recommendedAction: 'check_api_key',
    patterns: [
      /api_key_invalid/i,
      /api key not valid/i,
      /gemini_api_key.*تعریف نشده/i,
      /permission_denied/i,
    ],
  },
  {
    id: 'gemini_model_missing_or_overloaded',
    category: 'gemini',
    severity: 'warning',
    titleFa: 'مدل هوش مصنوعی موقتاً شلوغ یا در دسترس نیست (404/503)',
    causeFa: 'ترافیک بالای سرور جمینای یا عدم دسترسی کلید به یکی از مدل‌ها (مثلاً مدل تصویرساز کاور).',
    quickFixFa: 'سیستم خودکار به مدل جایگزین یا فیلتر حرفه‌ای زمردی/طلایی سوییچ می‌کند.',
    stepsFa: [
      'برای تحلیل متن، چند لحظه صبر کن و دوباره امتحان کن.',
      'برای کاور، اگر مدل تصویری محدود باشد، کاور روی فریم واقعی گوینده آماده می‌شود.',
    ],
    autoRetryable: true,
    recommendedAction: 'retry_now',
    patterns: [
      /503.*overload/i,
      /high demand/i,
      /no longer available/i,
      /model.*not found/i,
      /سرور جیمینای موقتاً شلوغ/i,
    ],
    httpStatuses: [503],
  },

  // ── 6. YouTube OAuth / Publish ────────────────────────────────────────────
  {
    id: 'youtube_oauth_account',
    category: 'youtube',
    severity: 'warning',
    titleFa: 'نیاز به ورود مجدد یا تغییر حساب جیمیل یوتیوب',
    causeFa: 'توکن دسترسی یوتیوب منقضی شده، حساب گوگل انتخابی کانال ندارد یا در حالت تست مجاز نیست.',
    quickFixFa: 'روی «تغییر جیمیل / کانال یوتیوب» بزن و حساب مقصد را دوباره انتخاب کن.',
    stepsFa: [
      'در مرحله «خروجی و انتشار» روی «تغییر جیمیل / کانال یوتیوب» بزن.',
      'جیمیل دارای کانال یوتیوب مقصد را از لیست انتخاب کن.',
      'اگر گوگل دسترسی جیمیل دوم را بست، آن را در لیست Test Users کلود کنسول اضافه کن.',
    ],
    autoRetryable: false,
    recommendedAction: 'switch_youtube_account',
    patterns: [
      /invalid_grant/i,
      /unauthorized.*youtube/i,
      /access_denied/i,
      /channel.*not found/i,
      /کانال یوتیوب.*پیدا نشد/i,
      /وارد جیمیل کانال مقصد شوید/i,
      /توکن.*منقضی/i,
    ],
  },
];

const FALLBACK_DIAGNOSIS: ErrorDiagnosis = {
  ruleId: 'unknown_error',
  category: 'unknown',
  severity: 'warning',
  titleFa: 'خطای پیش‌بینی‌نشده ثبت شد',
  causeFa: 'این خطا با الگوهای متداول تطابق دقیق نداشت؛ جزئیات کامل در لاگ زنده ذخیره شده است.',
  quickFixFa: 'می‌توانی یک‌بار دوباره تلاش کنی یا همین لاگ را به دستیار هوش مصنوعی بفرستی.',
  stepsFa: [
    'جزئیات خطا را در کشو باز کن و یک‌بار تلاش مجدد بزن.',
    'اگر تکرار شد، دکمه «بررسی با هوش مصنوعی» را بزن تا گزارش دقیق تولید شود.',
  ],
  autoRetryable: false,
  recommendedAction: 'open_advanced_logs',
};

/**
 * Diagnoses any raw error string or Error instance using the studio's
 * Termux, No-Tunnel, yt-dlp, cookies, FFmpeg, Gemini, and YouTube knowledge base.
 */
export function diagnoseErrorText(
  err: unknown,
  context?: { source?: StudioLogEntry['source']; httpStatus?: number }
): ErrorDiagnosis {
  const raw =
    err instanceof Error
      ? `${err.name}: ${err.message}${err.cause ? ` | ${String(err.cause)}` : ''}`
      : String(err ?? '');
  const trimmed = raw.trim();
  if (!trimmed && !context?.httpStatus) {
    return FALLBACK_DIAGNOSIS;
  }

  for (const rule of DIAGNOSIS_RULES) {
    const matchesText = rule.patterns.some((re) => re.test(trimmed));
    if (matchesText) {
      return {
        ruleId: rule.id,
        category: rule.category,
        severity: rule.severity,
        titleFa: rule.titleFa,
        causeFa: rule.causeFa,
        quickFixFa: rule.quickFixFa,
        stepsFa: rule.stepsFa,
        termuxCommand: rule.termuxCommand,
        commandLabel: rule.commandLabel,
        autoRetryable: rule.autoRetryable,
        recommendedAction: rule.recommendedAction,
      };
    }
  }

  if (typeof context?.httpStatus === 'number') {
    for (const rule of DIAGNOSIS_RULES) {
      if (rule.httpStatuses?.includes(context.httpStatus)) {
        return {
          ruleId: rule.id,
          category: rule.category,
          severity: rule.severity,
          titleFa: rule.titleFa,
          causeFa: rule.causeFa,
          quickFixFa: rule.quickFixFa,
          stepsFa: rule.stepsFa,
          termuxCommand: rule.termuxCommand,
          commandLabel: rule.commandLabel,
          autoRetryable: rule.autoRetryable,
          recommendedAction: rule.recommendedAction,
        };
      }
    }
  }

  return FALLBACK_DIAGNOSIS;
}

/**
 * Runs diagnosis directly against a live StudioLogEntry.
 */
export function diagnoseStudioLogEntry(entry: StudioLogEntry): ErrorDiagnosis {
  const combined = [entry.title, entry.detail, entry.cause, entry.endpoint]
    .filter(Boolean)
    .join(' | ');
  return diagnoseErrorText(combined, {
    source: entry.source,
    httpStatus: entry.httpStatus,
  });
}

/**
 * Returns true if the error looks transient (network drop, 502/503/504, 429, stall/timeout)
 * so queue runners retry smartly instead of wasting time on fatal config/auth failures.
 */
export function isTransientErrorText(err: unknown): boolean {
  const diag = diagnoseErrorText(err);
  if (diag.ruleId !== 'unknown_error') {
    return diag.autoRetryable;
  }
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const lower = raw.toLowerCase();
  if (
    lower.includes('aborterror') ||
    lower.includes('لغو شد') ||
    lower.includes('unauthorized') ||
    lower.includes('401') ||
    lower.includes('403')
  ) {
    return false;
  }
  return (
    lower.includes('fetch failed') ||
    lower.includes('network') ||
    lower.includes('temporary') ||
    lower.includes('timeout') ||
    lower.includes('etimedout') ||
    lower.includes('500') ||
    lower.includes('502') ||
    lower.includes('503') ||
    lower.includes('504') ||
    lower.includes('429')
  );
}

/**
 * Groups active error/warning entries from live logs by diagnosed root cause
 * so the user sees clean deduplicated fixes instead of repeating error noise.
 */
export function summarizeLiveLogErrors(logs: StudioLogEntry[]): SummarizedErrorGroup[] {
  const groups = new Map<string, SummarizedErrorGroup>();

  for (const entry of logs) {
    if (entry.level !== 'error' && entry.level !== 'warning') continue;
    const diagnosis = diagnoseStudioLogEntry(entry);
    const existing = groups.get(diagnosis.ruleId);
    if (!existing) {
      groups.set(diagnosis.ruleId, {
        diagnosis,
        count: 1,
        latestTimestamp: entry.timestamp,
        sampleEntry: entry,
        entryIds: [entry.id],
      });
    } else {
      existing.count += 1;
      existing.entryIds.push(entry.id);
      if ((Date.parse(entry.timestamp) || 0) > (Date.parse(existing.latestTimestamp) || 0)) {
        existing.latestTimestamp = entry.timestamp;
        existing.sampleEntry = entry;
      }
    }
  }

  const severityRank: Record<ErrorSeverity, number> = {
    critical: 0,
    warning: 1,
    info: 2,
  };

  return Array.from(groups.values()).sort((a, b) => {
    const sDiff = severityRank[a.diagnosis.severity] - severityRank[b.diagnosis.severity];
    if (sDiff !== 0) return sDiff;
    const tDiff = (Date.parse(b.latestTimestamp) || 0) - (Date.parse(a.latestTimestamp) || 0);
    if (tDiff !== 0) return tDiff;
    return b.count - a.count;
  });
}

export function getCategoryLabelFa(category: ErrorCategory): string {
  switch (category) {
    case 'termux':
      return 'پل Termux';
    case 'tunnel':
      return 'تونل کلادفلر';
    case 'ytdlp':
      return 'yt-dlp';
    case 'cookies':
      return 'کوکی‌های یوتیوب';
    case 'media':
      return 'فایل / رندر';
    case 'gemini':
      return 'هوش مصنوعی';
    case 'youtube':
      return 'کانال یوتیوب';
    case 'network':
      return 'شبکه / VPN';
    default:
      return 'سیستم';
  }
}
