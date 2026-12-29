import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { EpisodeSummary } from '../src/shared/types';
import { makeChannelRecordId, parseYouTubeInput } from '../src/utils/channelManager';
import { probeMediaTool } from './mediaTools';

const execFileAsync = promisify(execFile);

const ALLOWED_YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'music.youtube.com',
]);

export function validateYouTubeUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('آدرس یوتیوب معتبر نیست.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('فقط لینک‌های HTTP/HTTPS یوتیوب مجاز هستند.');
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YT_HOSTS.has(host)) {
    throw new Error('فقط دامنه رسمی یوتیوب (youtube.com / youtu.be) پشتیبانی می‌شود.');
  }
  return parsed;
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const url = validateYouTubeUrl(rawUrl);
    if (url.hostname === 'youtu.be') {
      return url.pathname.replace('/', '').split('/')[0] || null;
    }
    const vParam = url.searchParams.get('v');
    if (vParam) return vParam;
    const parts = url.pathname.split('/').filter(Boolean);
    const liveIdx = parts.findIndex((p) => p === 'shorts' || p === 'live' || p === 'embed');
    if (liveIdx >= 0 && parts[liveIdx + 1]) {
      return parts[liveIdx + 1];
    }
    return null;
  } catch {
    return null;
  }
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function parseYouTubeAtomFeed(xml: string, channelTitleFallback: string): EpisodeSummary[] {
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? [];
  const episodes: EpisodeSummary[] = [];

  for (const entry of entries) {
    const videoIdMatch = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/);
    const titleMatch = entry.match(/<title>([\s\S]*?)<\/title>/);
    const publishedMatch = entry.match(/<published>([^<]+)<\/published>/);
    const thumbMatch = entry.match(/<media:thumbnail[^>]+url="([^"]+)"/);
    const authorMatch = entry.match(/<author>\s*<name>([\s\S]*?)<\/name>/);

    const videoId = videoIdMatch?.[1]?.trim();
    if (!videoId) continue;

    episodes.push({
      videoId,
      title: decodeXmlEntities(titleMatch?.[1]?.trim() || 'اپیزود پادکست سهیل اقتصادی'),
      publishedAt: publishedMatch?.[1]?.trim() || new Date().toISOString(),
      thumbnailUrl: thumbMatch?.[1]?.trim() || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      channelTitle: decodeXmlEntities(authorMatch?.[1]?.trim() || channelTitleFallback),
      isLiveFetched: true,
    });
  }

  return episodes;
}

const CURATED_CHANNEL_FALLBACK: EpisodeSummary[] = [
  {
    videoId: 'kG1Bn1-QCLY',
    title: '( EP0560 ) الگو گرفتن از کسی خوبه؟ | سهیل اقتصادی',
    publishedAt: '2026-12-08T16:00:00Z',
    thumbnailUrl: 'https://i.ytimg.com/vi/kG1Bn1-QCLY/hqdefault.jpg',
    url: 'https://www.youtube.com/watch?v=kG1Bn1-QCLY',
    channelTitle: 'Soheil Eghtesadi',
    durationHintSec: 3420,
    isLiveFetched: false,
  },
  {
    videoId: 'Z0d5JeDXw0k',
    title: '( EP0559 ) چاپلوسی یا ارتباط‌سازی حرفه‌ای؟ | سهیل اقتصادی',
    publishedAt: '2026-12-02T16:00:00Z',
    thumbnailUrl: 'https://i.ytimg.com/vi/Z0d5JeDXw0k/hqdefault.jpg',
    url: 'https://www.youtube.com/watch?v=Z0d5JeDXw0k',
    channelTitle: 'Soheil Eghtesadi',
    durationHintSec: 4180,
    isLiveFetched: false,
  },
  {
    videoId: 'WMVWww_opeA',
    title: '( EP0558 ) قسطی بخر، بدهکار شو! داستان واقعی سایت‌های قسطی',
    publishedAt: '2026-11-25T16:00:00Z',
    thumbnailUrl: 'https://i.ytimg.com/vi/WMVWww_opeA/hqdefault.jpg',
    url: 'https://www.youtube.com/watch?v=WMVWww_opeA',
    channelTitle: 'Soheil Eghtesadi',
    durationHintSec: 2950,
    isLiveFetched: false,
  },
];

export async function fetchSoheilChannelEpisodes(
  channelHandle = '@SoheilEghtesadi-Official'
): Promise<{
  channelId: string | null;
  sourceMode: 'youtube_rss' | 'youtube_api_v3' | 'offline_catalog';
  episodes: EpisodeSummary[];
  notice: string;
}> {
  const cleanHandle = channelHandle.startsWith('@')
    ? channelHandle.replace(/[^@a-zA-Z0-9._-]/g, '')
    : '@SoheilEghtesadi-Official';

  // Optional YouTube Data API v3 if key is provided
  const ytApiKey = process.env.YOUTUBE_API_KEY?.trim();
  if (ytApiKey) {
    try {
      const chRes = await fetch(
        `https://www.googleapis.com/youtube/v3/channels?part=id,snippet,contentDetails&forHandle=${encodeURIComponent(
          cleanHandle
        )}&key=${encodeURIComponent(ytApiKey)}`,
        { signal: AbortSignal.timeout(7000) }
      );
      if (chRes.ok) {
        const chData = (await chRes.json()) as {
          items?: Array<{
            id: string;
            snippet?: { title?: string };
            contentDetails?: { relatedPlaylists?: { uploads?: string } };
          }>;
        };
        const item = chData.items?.[0];
        const uploadsId = item?.contentDetails?.relatedPlaylists?.uploads;
        if (item?.id && uploadsId) {
          const plRes = await fetch(
            `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=12&playlistId=${encodeURIComponent(
              uploadsId
            )}&key=${encodeURIComponent(ytApiKey)}`,
            { signal: AbortSignal.timeout(7000) }
          );
          if (plRes.ok) {
            const plData = (await plRes.json()) as {
              items?: Array<{
                snippet?: {
                  title?: string;
                  publishedAt?: string;
                  resourceId?: { videoId?: string };
                  thumbnails?: { high?: { url?: string }; medium?: { url?: string } };
                };
              }>;
            };
            const episodes: EpisodeSummary[] = (plData.items ?? [])
              .map((it) => {
                const vid = it.snippet?.resourceId?.videoId;
                if (!vid) return null;
                return {
                  videoId: vid,
                  title: it.snippet?.title || 'اپیزود سهیل اقتصادی',
                  publishedAt: it.snippet?.publishedAt || new Date().toISOString(),
                  thumbnailUrl:
                    it.snippet?.thumbnails?.high?.url ||
                    it.snippet?.thumbnails?.medium?.url ||
                    `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
                  url: `https://www.youtube.com/watch?v=${vid}`,
                  channelTitle: item.snippet?.title || 'Soheil Eghtesadi',
                  isLiveFetched: true,
                } as EpisodeSummary;
              })
              .filter((x): x is EpisodeSummary => x !== null);

            if (episodes.length > 0) {
              return {
                channelId: item.id,
                sourceMode: 'youtube_api_v3',
                episodes,
                notice: `فهرست زنده کانال ${cleanHandle} از YouTube Data API v3 دریافت شد.`,
              };
            }
          }
        }
      }
    } catch {
      // Fall through to public RSS feed
    }
  }

  // Public Channel Handle Resolution -> RSS XML Feed
  try {
    const channelUrl = `https://www.youtube.com/${cleanHandle}`;
    const pageRes = await fetch(channelUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; StudioMonitor/1.0)',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(7000),
    });

    if (pageRes.ok) {
      const html = await pageRes.text();
      const idMatch =
        html.match(/"externalId":"(UC[a-zA-Z0-9_-]{20,})"/) ||
        html.match(/channel_id=(UC[a-zA-Z0-9_-]{20,})/) ||
        html.match(/"browseId":"(UC[a-zA-Z0-9_-]{20,})"/);

      const channelId = idMatch?.[1];
      if (channelId) {
        const rssRes = await fetch(
          `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`,
          { signal: AbortSignal.timeout(7000) }
        );
        if (rssRes.ok) {
          const xml = await rssRes.text();
          const parsed = parseYouTubeAtomFeed(xml, 'Soheil Eghtesadi');
          if (parsed.length > 0) {
            return {
              channelId,
              sourceMode: 'youtube_rss',
              episodes: parsed,
              notice: `فید زنده RSS کانال ${cleanHandle} با موفقیت اسکن شد (${parsed.length} اپیزود اخیر).`,
            };
          }
        }
      }
    }
  } catch {
    // Fallback below
  }

  return {
    channelId: null,
    sourceMode: 'offline_catalog',
    episodes: CURATED_CHANNEL_FALLBACK,
    notice:
      'دسترسی مستقیم به فید یوتیوب در این شبکه محدود است؛ کاتالوگ اپیزودها بارگذاری شد. فایل اپیزود را از تب «فایل‌های Termux» انتخاب کنید یا فایل MP4 را بارگذاری نمایید.',
  };
}

export interface ResolvedChannelIngestResult {
  channelId: string | null;
  channelTitle: string;
  handle: string;
  channelUrl: string;
  channelRecordId: string;
  thumbnailUrl?: string;
  sourceMode: 'youtube_rss' | 'youtube_api_v3' | 'oembed_only' | 'stub';
  episodes: EpisodeSummary[];
  addedVideo?: EpisodeSummary;
  notice: string;
}

async function fetchOembedVideoMeta(videoUrl: string): Promise<{
  title?: string;
  authorName?: string;
  authorUrl?: string;
  thumbnailUrl?: string;
} | null> {
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(videoUrl)}&format=json`,
      { signal: AbortSignal.timeout(6000) }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      title?: string;
      author_name?: string;
      author_url?: string;
      thumbnail_url?: string;
    };
    return {
      title: data.title,
      authorName: data.author_name,
      authorUrl: data.author_url,
      thumbnailUrl: data.thumbnail_url,
    };
  } catch {
    return null;
  }
}

async function extractChannelIdAndTitleFromPage(pageUrl: string): Promise<{
  channelId: string | null;
  title: string | null;
  handle: string | null;
  thumbnailUrl?: string;
}> {
  try {
    const parsedUrl = new URL(pageUrl);
    if (!ALLOWED_YT_HOSTS.has(parsedUrl.hostname.toLowerCase())) {
      return { channelId: null, title: null, handle: null };
    }
    const res = await fetch(parsedUrl.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; StudioMonitor/1.0)',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return { channelId: null, title: null, handle: null };
    const html = await res.text();
    const idMatch =
      html.match(/"externalId":"(UC[a-zA-Z0-9_-]{20,})"/) ||
      html.match(/"channelId":"(UC[a-zA-Z0-9_-]{20,})"/) ||
      html.match(/channel_id=(UC[a-zA-Z0-9_-]{20,})/) ||
      html.match(/"browseId":"(UC[a-zA-Z0-9_-]{20,})"/);
    const titleMatch =
      html.match(/<meta\s+property="og:title"\s+content="([^"]+)"/i) ||
      html.match(/"author":"([^"]+)"/);
    const handleMatch =
      html.match(/<link\s+rel="canonical"\s+href="https:\/\/www\.youtube\.com\/(@[a-zA-Z0-9._-]+)"/i) ||
      html.match(/"vanityChannelUrl":"https:\/\/www\.youtube\.com\/(@[a-zA-Z0-9._-]+)"/);
    const thumbMatch = html.match(/<meta\s+property="og:image"\s+content="([^"]+)"/i);
    return {
      channelId: idMatch?.[1] || null,
      title: titleMatch?.[1] ? decodeXmlEntities(titleMatch[1].replace(/\s*-\s*YouTube$/i, '').trim()) : null,
      handle: handleMatch?.[1] || null,
      thumbnailUrl: thumbMatch?.[1] || undefined,
    };
  } catch {
    return { channelId: null, title: null, handle: null };
  }
}

export async function resolveAndFetchYouTubeChannelOrVideo(
  rawInput: string
): Promise<ResolvedChannelIngestResult> {
  const parsed = parseYouTubeInput(rawInput);
  if (parsed.kind === 'invalid') {
    throw new Error(parsed.error);
  }

  let targetChannelUrl = parsed.normalizedUrl;
  let channelId: string | null = parsed.kind === 'channel_id' ? parsed.channelId : null;
  let handle = parsed.kind === 'handle' ? parsed.handle : '';
  let channelTitle = '';
  let channelThumb: string | undefined;
  let addedVideo: EpisodeSummary | undefined;

  if (parsed.kind === 'video') {
    const oembed = await fetchOembedVideoMeta(parsed.normalizedUrl);
    const vidThumb = oembed?.thumbnailUrl || `https://i.ytimg.com/vi/${parsed.videoId}/hqdefault.jpg`;
    const vidTitle = oembed?.title || `ویدیوی یوتیوب (${parsed.videoId})`;
    channelTitle = oembed?.authorName || 'کانال یوتیوب';
    if (oembed?.authorUrl) {
      const authorParsed = parseYouTubeInput(oembed.authorUrl);
      if (authorParsed.kind !== 'invalid') {
        targetChannelUrl = authorParsed.normalizedUrl;
        if (authorParsed.kind === 'handle') handle = authorParsed.handle;
        if (authorParsed.kind === 'channel_id') channelId = authorParsed.channelId;
      }
    }
    addedVideo = {
      videoId: parsed.videoId,
      title: vidTitle,
      publishedAt: new Date().toISOString(),
      thumbnailUrl: vidThumb,
      url: parsed.normalizedUrl,
      channelTitle,
      isLiveFetched: Boolean(oembed),
    };
    channelThumb = vidThumb;
  }

  // Resolve channelId & metadata from channel page if missing
  if (!channelId || !channelTitle) {
    const pageMeta = await extractChannelIdAndTitleFromPage(
      parsed.kind === 'video' ? targetChannelUrl : parsed.normalizedUrl
    );
    if (!channelId && pageMeta.channelId) channelId = pageMeta.channelId;
    if (!channelTitle && pageMeta.title) channelTitle = pageMeta.title;
    if (!handle && pageMeta.handle) handle = pageMeta.handle;
    if (!channelThumb && pageMeta.thumbnailUrl) channelThumb = pageMeta.thumbnailUrl;
  }

  // Fallback page lookup directly on the watch page when video channelUrl wasn't resolved
  if (parsed.kind === 'video' && !channelId) {
    const watchMeta = await extractChannelIdAndTitleFromPage(parsed.normalizedUrl);
    if (watchMeta.channelId) channelId = watchMeta.channelId;
    if (!handle && watchMeta.handle) handle = watchMeta.handle;
    if (channelTitle === 'کانال یوتیوب' && watchMeta.title) channelTitle = watchMeta.title;
  }

  const finalHandle = handle || (channelId ? `@${channelId.slice(0, 12)}` : `@${makeChannelRecordId(channelTitle || 'channel').slice(0, 20)}`);
  const finalTitle = channelTitle || handle.replace(/^@/, '') || 'کانال یوتیوب';
  const finalChannelUrl = channelId
    ? `https://www.youtube.com/channel/${channelId}`
    : handle
      ? `https://www.youtube.com/${handle}`
      : targetChannelUrl;
  const channelRecordId = makeChannelRecordId(channelId || handle || finalTitle);

  let episodes: EpisodeSummary[] = [];
  let sourceMode: ResolvedChannelIngestResult['sourceMode'] = 'stub';

  // Try YouTube Data API v3 first if server key is configured
  const ytApiKey = process.env.YOUTUBE_API_KEY?.trim();
  if (ytApiKey && (channelId || handle)) {
    try {
      const chQuery = channelId
        ? `id=${encodeURIComponent(channelId)}`
        : `forHandle=${encodeURIComponent(handle)}`;
      const chRes = await fetch(
        `https://www.googleapis.com/youtube/v3/channels?part=id,snippet,contentDetails&${chQuery}&key=${encodeURIComponent(ytApiKey)}`,
        { signal: AbortSignal.timeout(7000) }
      );
      if (chRes.ok) {
        const chData = (await chRes.json()) as {
          items?: Array<{
            id: string;
            snippet?: { title?: string; customUrl?: string; thumbnails?: { default?: { url?: string } } };
            contentDetails?: { relatedPlaylists?: { uploads?: string } };
          }>;
        };
        const item = chData.items?.[0];
        const uploadsId = item?.contentDetails?.relatedPlaylists?.uploads;
        if (item?.id && uploadsId) {
          channelId = item.id;
          const resolvedTitle = item.snippet?.title || finalTitle;
          const plRes = await fetch(
            `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=15&playlistId=${encodeURIComponent(uploadsId)}&key=${encodeURIComponent(ytApiKey)}`,
            { signal: AbortSignal.timeout(7000) }
          );
          if (plRes.ok) {
            const plData = (await plRes.json()) as {
              items?: Array<{
                snippet?: {
                  title?: string;
                  publishedAt?: string;
                  resourceId?: { videoId?: string };
                  thumbnails?: { high?: { url?: string }; medium?: { url?: string } };
                };
              }>;
            };
            episodes = (plData.items ?? [])
              .map((it) => {
                const vid = it.snippet?.resourceId?.videoId;
                if (!vid) return null;
                return {
                  videoId: vid,
                  title: it.snippet?.title || 'ویدیوی یوتیوب',
                  publishedAt: it.snippet?.publishedAt || new Date().toISOString(),
                  thumbnailUrl:
                    it.snippet?.thumbnails?.high?.url ||
                    it.snippet?.thumbnails?.medium?.url ||
                    `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
                  url: `https://www.youtube.com/watch?v=${vid}`,
                  channelTitle: resolvedTitle,
                  isLiveFetched: true,
                } as EpisodeSummary;
              })
              .filter((x): x is EpisodeSummary => x !== null);
            if (episodes.length > 0) {
              sourceMode = 'youtube_api_v3';
              if (!channelThumb) channelThumb = item.snippet?.thumbnails?.default?.url || episodes[0].thumbnailUrl;
            }
          }
        }
      }
    } catch {
      // Fallback to public RSS
    }
  }

  // Try public Atom RSS feed (works without API key!)
  if (episodes.length === 0 && channelId) {
    try {
      const rssRes = await fetch(
        `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`,
        { signal: AbortSignal.timeout(7000) }
      );
      if (rssRes.ok) {
        const xml = await rssRes.text();
        const parsedFeed = parseYouTubeAtomFeed(xml, finalTitle);
        if (parsedFeed.length > 0) {
          episodes = parsedFeed;
          sourceMode = 'youtube_rss';
          if (!channelThumb) channelThumb = parsedFeed[0].thumbnailUrl;
        }
      }
    } catch {
      // Keep fallback below
    }
  }

  // Ensure added single video is always included at the top
  if (addedVideo) {
    addedVideo = { ...addedVideo, channelTitle: finalTitle };
    const exists = episodes.some((e) => e.videoId === addedVideo!.videoId);
    if (!exists) {
      episodes = [addedVideo, ...episodes];
    }
    if (sourceMode === 'stub') {
      sourceMode = 'oembed_only';
    }
  }

  const notice =
    sourceMode === 'youtube_api_v3'
      ? `کانال «${finalTitle}» ثبت شد و ${episodes.length} ویدیو از API یوتیوب دریافت گردید.`
      : sourceMode === 'youtube_rss'
        ? `کانال «${finalTitle}» ثبت شد و ${episodes.length} ویدیوی اخیر از فید RSS دریافت گردید.`
        : sourceMode === 'oembed_only'
          ? `ویدیو و کانال «${finalTitle}» ثبت شدند. برای همگام‌سازی کامل ویدیوها دکمه به‌روزرسانی را بزنید.`
          : `کانال «${finalTitle}» در استودیو ذخیره شد؛ در صورت محدودیت شبکه می‌توانید ویدیوهای تکی آن را هم اضافه کنید.`;

  return {
    channelId,
    channelTitle: finalTitle,
    handle: finalHandle,
    channelUrl: finalChannelUrl,
    channelRecordId,
    thumbnailUrl: channelThumb,
    sourceMode,
    episodes,
    addedVideo,
    notice,
  };
}

export async function attemptYtDlpDownload(
  youtubeUrl: string,
  outputPath: string,
  range?: { startSec?: number; endSec?: number }
): Promise<{ ok: boolean; reason?: string }> {
  try {
    validateYouTubeUrl(youtubeUrl);
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'لینک یوتیوب نامعتبر است.',
    };
  }

  const probe = await probeMediaTool('yt-dlp', ['--version'], 4000);
  if (!probe.ready) {
    return {
      ok: false,
      reason: `ابزار دانلود مستقیم yt-dlp روی سرور در دسترس نیست (${probe.error || 'not found'}). ${probe.suggestion || ''}`.trim(),
    };
  }

  const args = [
    '-f',
    'bestvideo[ext=mp4][height<=1080]+bestaudio[ext=m4a]/best[ext=mp4]/best',
    '--merge-output-format',
    'mp4',
    '--no-playlist',
  ];

  // Optional private self-hosted cookie file (never exposed in UI or committed to git)
  const cookieCandidates = [
    process.env.YTDLP_COOKIES_FILE?.trim() || '',
    path.join(process.cwd(), 'cookies.txt'),
    path.join(process.cwd(), '.studio-data', 'cookies.txt'),
  ].filter(Boolean);
  for (const ck of cookieCandidates) {
    if (fs.existsSync(ck)) {
      args.push('--cookies', ck);
      break;
    }
  }

  if (
    range &&
    Number.isFinite(range.startSec) &&
    Number.isFinite(range.endSec) &&
    Number(range.endSec) > Number(range.startSec)
  ) {
    const start = Math.max(0, Math.floor(Number(range.startSec)));
    const end = Math.ceil(Number(range.endSec));
    args.push('--download-sections', `*${start}-${end}`, '--force-keyframes-at-cuts');
  }

  args.push('-o', outputPath, youtubeUrl);

  try {
    await execFileAsync('yt-dlp', args, { timeout: 120000, maxBuffer: 8 * 1024 * 1024 });
    return { ok: true };
  } catch (err) {
    const errObj = err as Error & { stderr?: string };
    const stderrLines = String(errObj?.stderr || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const errorLine =
      stderrLines.find((l) => /^ERROR:/i.test(l)) ||
      stderrLines[stderrLines.length - 1] ||
      (err instanceof Error ? err.message : String(err));
    const lower = errorLine.toLowerCase();
    const isBotCheck =
      lower.includes("confirm you're not a bot") ||
      lower.includes('confirm you’re not a bot') ||
      lower.includes('sign in to confirm');
    return {
      ok: false,
      reason: isBotCheck
        ? `yt-dlp روی سرور فعال است اما یوتیوب IP ابری این سرور را با بررسی ربات مسدود کرده است (${errorLine.slice(0, 160)}). برای دانلود بدون محدودیت روی سرور شخصی از cookies یا از پل Termux / YTDLnis روی گوشی استفاده کنید.`
        : `دانلود با yt-dlp ناموفق بود: ${errorLine.slice(0, 220)}`,
    };
  }
}
