import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { EpisodeSummary } from '../src/shared/types';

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
      'دسترسی مستقیم به فید یوتیوب در این شبکه محدود است؛ کاتالوگ اپیزودها بارگذاری شد. می‌توانید لینک مستقیم یوتیوب را برای تحلیل جیمینای وارد کنید یا فایل MP4 را رها کنید.',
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

  try {
    await execFileAsync('which', ['yt-dlp'], { timeout: 3000 });
  } catch {
    return {
      ok: false,
      reason:
        'ابزار دانلود مستقیم yt-dlp روی سرور ابری فعال نیست یا IP ابری توسط یوتیوب محدود می‌شود. می‌توانید از «ضبط خودکار بازه از پخش‌کننده» یا لینک مستقیم MP4 / آپلود فایل استفاده کنید.',
    };
  }

  const args = [
    '-f',
    'bestvideo[ext=mp4][height<=1080]+bestaudio[ext=m4a]/best[ext=mp4]/best',
    '--merge-output-format',
    'mp4',
    '--no-playlist',
  ];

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
    await execFileAsync('yt-dlp', args, { timeout: 120000 });
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      reason: `دانلود از یوتیوب مسدود شد (${msg.slice(0, 120)}). لطفاً از ضبط خودکار پخش‌کننده یا آپلود فایل MP4 استفاده کنید.`,
    };
  }
}
