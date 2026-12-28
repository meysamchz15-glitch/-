export type ParsedYouTubeInput =
  | { kind: 'handle'; handle: string; normalizedUrl: string }
  | { kind: 'channel_id'; channelId: string; normalizedUrl: string }
  | { kind: 'custom_path'; path: string; normalizedUrl: string }
  | { kind: 'video'; videoId: string; normalizedUrl: string }
  | { kind: 'invalid'; error: string };

const ALLOWED_YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'music.youtube.com',
]);

/**
 * Parses arbitrary user input (channel @handle, channel URL, /channel/UC...,
 * /c/..., /user/..., or a single YouTube video URL) safely without network calls.
 */
export function parseYouTubeInput(rawInput: string): ParsedYouTubeInput {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    return { kind: 'invalid', error: 'لینک ویدیو، لینک کانال یا @handle یوتیوب را وارد کنید.' };
  }

  // Raw @handle
  if (trimmed.startsWith('@')) {
    const clean = trimmed.replace(/[^@a-zA-Z0-9._-]/g, '');
    if (clean.length < 3) {
      return { kind: 'invalid', error: 'هندل کانال معتبر نیست (مثلاً @SoheilEghtesadi-Official).' };
    }
    return {
      kind: 'handle',
      handle: clean,
      normalizedUrl: `https://www.youtube.com/${clean}`,
    };
  }

  // Raw channel ID (UC...)
  if (/^UC[a-zA-Z0-9_-]{20,}$/.test(trimmed)) {
    return {
      kind: 'channel_id',
      channelId: trimmed,
      normalizedUrl: `https://www.youtube.com/channel/${trimmed}`,
    };
  }

  // Try parsing as URL (allow missing https:// prefix)
  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    if (candidate.startsWith('youtube.com') || candidate.startsWith('www.youtube.com') || candidate.startsWith('youtu.be') || candidate.startsWith('m.youtube.com')) {
      candidate = `https://${candidate}`;
    } else if (/^[a-zA-Z0-9._-]{3,}$/.test(candidate)) {
      return {
        kind: 'handle',
        handle: `@${candidate}`,
        normalizedUrl: `https://www.youtube.com/@${candidate}`,
      };
    } else {
      return { kind: 'invalid', error: 'آدرس واردشده فرمت معتبر یوتیوب ندارد.' };
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { kind: 'invalid', error: 'آدرس یوتیوب معتبر نیست.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { kind: 'invalid', error: 'فقط لینک‌های HTTP/HTTPS یوتیوب مجاز هستند.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YT_HOSTS.has(host)) {
    return { kind: 'invalid', error: 'فقط لینک دامنه رسمی یوتیوب (youtube.com / youtu.be) پذیرفته می‌شود.' };
  }

  if (host === 'youtu.be') {
    const vid = parsed.pathname.replace(/^\/+/, '').split('/')[0];
    if (vid && /^[a-zA-Z0-9_-]{6,20}$/.test(vid)) {
      return {
        kind: 'video',
        videoId: vid,
        normalizedUrl: `https://www.youtube.com/watch?v=${vid}`,
      };
    }
    return { kind: 'invalid', error: 'شناسه ویدیو در لینک youtu.be یافت نشد.' };
  }

  const vParam = parsed.searchParams.get('v');
  if (vParam && /^[a-zA-Z0-9_-]{6,20}$/.test(vParam)) {
    return {
      kind: 'video',
      videoId: vParam,
      normalizedUrl: `https://www.youtube.com/watch?v=${vParam}`,
    };
  }

  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length === 0) {
    return { kind: 'invalid', error: 'لینک صفحه اصلی یوتیوب کافی نیست؛ لینک کانال یا ویدیو را وارد کنید.' };
  }

  if (parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'embed') {
    const vid = parts[1];
    if (vid && /^[a-zA-Z0-9_-]{6,20}$/.test(vid)) {
      return {
        kind: 'video',
        videoId: vid,
        normalizedUrl: `https://www.youtube.com/watch?v=${vid}`,
      };
    }
    return { kind: 'invalid', error: 'شناسه ویدیو در لینک یافت نشد.' };
  }

  if (parts[0].startsWith('@')) {
    const clean = parts[0].replace(/[^@a-zA-Z0-9._-]/g, '');
    if (clean.length < 3) {
      return { kind: 'invalid', error: 'نام کاربری کانال معتبر نیست.' };
    }
    return {
      kind: 'handle',
      handle: clean,
      normalizedUrl: `https://www.youtube.com/${clean}`,
    };
  }

  if (parts[0] === 'channel' && parts[1] && /^UC[a-zA-Z0-9_-]{20,}$/.test(parts[1])) {
    return {
      kind: 'channel_id',
      channelId: parts[1],
      normalizedUrl: `https://www.youtube.com/channel/${parts[1]}`,
    };
  }

  if ((parts[0] === 'c' || parts[0] === 'user') && parts[1]) {
    const safeName = parts[1].replace(/[^a-zA-Z0-9._-]/g, '');
    if (safeName.length >= 2) {
      return {
        kind: 'custom_path',
        path: `/${parts[0]}/${safeName}`,
        normalizedUrl: `https://www.youtube.com/${parts[0]}/${safeName}`,
      };
    }
  }

  return {
    kind: 'invalid',
    error: 'لینک باید مربوط به یک کانال (@handle یا /channel/UC...) یا یک ویدیوی یوتیوب باشد.',
  };
}

export function makeChannelRecordId(seed: string): string {
  const cleaned = seed
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return cleaned || `ch-${Date.now()}`;
}
