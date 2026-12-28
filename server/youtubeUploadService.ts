import fs from 'node:fs';
import type {
  YouTubeChannelInfo,
  YouTubePublishRecord,
  YouTubeSyncedVideoStats,
} from '../src/shared/types';

const YT_CHANNELS_URL =
  'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true';
const YT_UPLOAD_INIT_URL =
  'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status';
const YT_VIDEOS_URL = 'https://www.googleapis.com/youtube/v3/videos';
const YT_THUMBNAIL_URL = 'https://www.googleapis.com/upload/youtube/v3/thumbnails/set';

export function parseBearerToken(authHeader?: string): string | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  return token && token.length > 10 ? token : null;
}

export async function fetchConnectedYouTubeChannel(
  accessToken: string
): Promise<YouTubeChannelInfo> {
  const res = await fetch(YT_CHANNELS_URL, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(12000),
  });

  if (res.status === 401 || res.status === 403) {
    throw new Error('توکن دسترسی یوتیوب منقضی یا فاقد مجوز است (401/403). لطفاً دوباره به یوتیوب متصل شوید.');
  }

  const data = (await res.json()) as {
    items?: Array<{
      id: string;
      snippet?: {
        title?: string;
        customUrl?: string;
        thumbnails?: { default?: { url?: string }; medium?: { url?: string } };
      };
      statistics?: {
        subscriberCount?: string;
        videoCount?: string;
      };
    }>;
    error?: { message?: string };
  };

  if (!res.ok) {
    throw new Error(data.error?.message || 'دریافت اطلاعات کانال یوتیوب ناموفق بود.');
  }

  const ch = data.items?.[0];
  if (!ch) {
    throw new Error(
      'برای این حساب گوگل هنوز کانال یوتیوبی ساخته نشده است. ابتدا یک کانال در YouTube بسازید و دوباره امتحان کنید.'
    );
  }

  return {
    channelId: ch.id,
    title: ch.snippet?.title || 'کانال یوتیوب شما',
    customUrl: ch.snippet?.customUrl,
    thumbnailUrl: ch.snippet?.thumbnails?.medium?.url || ch.snippet?.thumbnails?.default?.url,
    subscriberCount: ch.statistics?.subscriberCount,
    videoCount: ch.statistics?.videoCount,
  };
}

export async function uploadShortToYouTube(params: {
  accessToken: string;
  videoPath: string;
  coverPath?: string;
  title: string;
  description: string;
  tags: string[];
  categoryId?: string;
  madeForKids?: boolean;
  privacyStatus: 'private' | 'unlisted' | 'public';
  publishAt?: string;
}): Promise<YouTubePublishRecord> {
  if (!fs.existsSync(params.videoPath)) {
    throw new Error('فایل MP4 رندرشده روی سرور یافت نشد.');
  }

  const stat = fs.statSync(params.videoPath);
  const cleanTitle = params.title.trim().slice(0, 98) || 'سهیل اقتصادی #Shorts';
  const normalizedPrivacy: 'private' | 'unlisted' | 'public' = params.publishAt
    ? 'private'
    : params.privacyStatus;

  const metadataBody = {
    snippet: {
      title: cleanTitle,
      description: params.description.trim().slice(0, 4800),
      tags: params.tags.filter(Boolean).slice(0, 20),
      categoryId: params.categoryId || '22',
      defaultLanguage: 'fa',
    },
    status: {
      privacyStatus: normalizedPrivacy,
      selfDeclaredMadeForKids: Boolean(params.madeForKids),
      ...(params.publishAt ? { publishAt: params.publishAt } : {}),
    },
  };

  // Step 1: Initialize Resumable Upload session
  const initRes = await fetch(YT_UPLOAD_INIT_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(stat.size),
      'X-Upload-Content-Type': 'video/mp4',
    },
    body: JSON.stringify(metadataBody),
    signal: AbortSignal.timeout(20000),
  });

  if (initRes.status === 401 || initRes.status === 403) {
    throw new Error('مجوز آپلود در یوتیوب منقضی یا رد شد. لطفاً مجدداً به کانال یوتیوب متصل شوید.');
  }

  const uploadUrl = initRes.headers.get('location');
  if (!initRes.ok || !uploadUrl) {
    const errText = await initRes.text().catch(() => '');
    throw new Error(`شروع آپلود در یوتیوب ناموفق بود (${initRes.status}): ${errText.slice(0, 140)}`);
  }

  // Step 2: Upload the rendered 9:16 MP4 video bytes
  const videoBuffer = await fs.promises.readFile(params.videoPath);
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Length': String(videoBuffer.byteLength),
      'Content-Type': 'video/mp4',
    },
    body: videoBuffer,
    signal: AbortSignal.timeout(180000),
  });

  const uploadedData = (await putRes.json().catch(() => ({}))) as {
    id?: string;
    error?: { message?: string };
  };

  if (!putRes.ok || !uploadedData.id) {
    throw new Error(
      uploadedData.error?.message || `آپلود فایل ویدیو در یوتیوب خطا داد (${putRes.status}).`
    );
  }

  const videoId = uploadedData.id;
  let thumbnailUploaded = false;

  // Step 3: Attempt custom 9:16 PNG thumbnail upload (non-fatal if channel lacks custom-thumb verification)
  if (params.coverPath && fs.existsSync(params.coverPath)) {
    try {
      const thumbBytes = await fs.promises.readFile(params.coverPath);
      const thumbRes = await fetch(
        `${YT_THUMBNAIL_URL}?videoId=${encodeURIComponent(videoId)}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${params.accessToken}`,
            'Content-Type': 'image/png',
            'Content-Length': String(thumbBytes.byteLength),
          },
          body: thumbBytes,
          signal: AbortSignal.timeout(20000),
        }
      );
      thumbnailUploaded = thumbRes.ok;
    } catch {
      thumbnailUploaded = false;
    }
  }

  return {
    videoId,
    url: `https://www.youtube.com/shorts/${videoId}`,
    privacyStatus: normalizedPrivacy,
    publishAt: params.publishAt,
    publishedAt: new Date().toISOString(),
    thumbnailUploaded,
  };
}

export async function updateYouTubeVideoPrivacy(params: {
  accessToken: string;
  videoId: string;
  privacyStatus: 'private' | 'unlisted' | 'public';
  publishAt?: string;
}): Promise<{ privacyStatus: 'private' | 'unlisted' | 'public'; publishAt?: string }> {
  const statusPayload: Record<string, unknown> = {
    privacyStatus: params.publishAt ? 'private' : params.privacyStatus,
  };
  if (params.publishAt) {
    statusPayload.publishAt = params.publishAt;
  }

  const res = await fetch(`${YT_VIDEOS_URL}?part=status`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
    body: JSON.stringify({
      id: params.videoId,
      status: statusPayload,
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (res.status === 401 || res.status === 403) {
    throw new Error('مجوز تغییر وضعیت ویدیو منقضی یا رد شد. لطفاً مجدداً متصل شوید.');
  }

  const data = (await res.json().catch(() => ({}))) as {
    status?: { privacyStatus?: 'private' | 'unlisted' | 'public'; publishAt?: string };
    error?: { message?: string };
  };

  if (!res.ok) {
    throw new Error(data.error?.message || 'تغییر وضعیت انتشار ویدیو در یوتیوب ناموفق بود.');
  }

  return {
    privacyStatus: data.status?.privacyStatus || params.privacyStatus,
    publishAt: data.status?.publishAt,
  };
}

export async function fetchYouTubeVideoStats(
  accessToken: string,
  videoIds: string[]
): Promise<YouTubeSyncedVideoStats[]> {
  const cleanIds = Array.from(new Set(videoIds.map((id) => id.trim()).filter(Boolean))).slice(0, 50);
  if (cleanIds.length === 0) return [];

  const url = `${YT_VIDEOS_URL}?part=statistics,snippet&id=${encodeURIComponent(cleanIds.join(','))}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(15000),
  });

  if (res.status === 401 || res.status === 403) {
    throw new Error('مجوز خواندن آمار یوتیوب منقضی یا رد شد (401/403). لطفاً دوباره به یوتیوب متصل شوید.');
  }

  const data = (await res.json().catch(() => ({}))) as {
    items?: Array<{
      id: string;
      snippet?: { title?: string };
      statistics?: {
        viewCount?: string;
        likeCount?: string;
        commentCount?: string;
      };
    }>;
    error?: { message?: string };
  };

  if (!res.ok) {
    throw new Error(data.error?.message || `دریافت آمار ویدیوهای یوتیوب ناموفق بود (${res.status}).`);
  }

  return (data.items || []).map((item) => ({
    videoId: item.id,
    views: Number(item.statistics?.viewCount || 0) || 0,
    likes: Number(item.statistics?.likeCount || 0) || 0,
    comments: Number(item.statistics?.commentCount || 0) || 0,
    title: item.snippet?.title,
  }));
}

const YT_COMMENT_THREADS_URL =
  'https://www.googleapis.com/youtube/v3/commentThreads?part=snippet';

export async function postFirstYouTubeComment(params: {
  accessToken: string;
  videoId: string;
  commentText: string;
}): Promise<{ ok: true; commentId: string } | { ok: false; error: string }> {
  const cleanText = params.commentText.trim();
  if (!cleanText) {
    return { ok: false, error: 'متن کامنت اول خالی است.' };
  }

  try {
    const res = await fetch(YT_COMMENT_THREADS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        snippet: {
          videoId: params.videoId,
          topLevelComment: {
            snippet: {
              textOriginal: cleanText.slice(0, 9500),
            },
          },
        },
      }),
      signal: AbortSignal.timeout(15000),
    });

    const data = (await res.json().catch(() => ({}))) as {
      id?: string;
      error?: { message?: string };
    };

    if (!res.ok || !data.id) {
      return {
        ok: false,
        error:
          data.error?.message ||
          `ثبت خودکار کامنت اول ناموفق بود (${res.status}) — از دکمه کپی متن کامنت پین استفاده کنید.`,
      };
    }

    return { ok: true, commentId: data.id };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'خطای شبکه هنگام ثبت خودکار کامنت اول یوتیوب.',
    };
  }
}

