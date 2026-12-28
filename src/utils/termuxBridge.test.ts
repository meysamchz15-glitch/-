import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildClipFilenameFromCandidate,
  computeSmartKeyframeTimestamps,
  decodeBase64ToBlob,
  describeCombinedBridgeState,
  extractFetchErrorDetails,
  fetchAudioBlobFromTermuxDirect,
  fetchClipBlobFromTermuxDirect,
  findDownloadedTermuxFile,
  formatBridgeFetchErrorFa,
  getBridgeLatencyGrade,
  parseYtDlpProgressLine,
} from './termuxBridge';

test('extractFetchErrorDetails unwraps nested DOMException + undici proxy 502 cause', () => {
  const inner = Object.assign(
    new Error('Proxy response (502) !== 200 when HTTP Tunneling'),
    { code: 'UND_ERR_ABORTED' }
  );
  const middle = Object.assign(new Error('Request was cancelled.'), {
    name: 'AbortError',
    cause: inner,
  });
  const outer = new TypeError('fetch failed', { cause: middle });

  const details = extractFetchErrorDetails(outer);
  assert.equal(details.code, 'AbortError');
  assert.ok(details.causeSummary.includes('Proxy response (502)'));
  assert.equal(details.isRetryable, true);
});

test('formatBridgeFetchErrorFa never returns bare fetch failed and decodes common failures', () => {
  const proxyErr = new TypeError('fetch failed', {
    cause: Object.assign(new Error('Proxy response (502) !== 200 when HTTP Tunneling'), {
      code: 'UND_ERR_ABORTED',
    }),
  });
  const proxyRes = formatBridgeFetchErrorFa(proxyErr);
  assert.ok(proxyRes.text.includes('502'));
  assert.ok(proxyRes.text.includes('127.0.0.1:8787'));
  assert.equal(proxyRes.technicalCode, 'PROXY_502');

  const bareFetch = new TypeError('fetch failed');
  const bareRes = formatBridgeFetchErrorFa(bareFetch);
  assert.notEqual(bareRes.text.trim(), 'fetch failed');
  assert.ok(bareRes.text.includes('127.0.0.1:8787'));

  const dnsErr = new TypeError('fetch failed', {
    cause: Object.assign(new Error('getaddrinfo ENOTFOUND example.trycloudflare.com'), {
      code: 'ENOTFOUND',
    }),
  });
  const dnsRes = formatBridgeFetchErrorFa(dnsErr, {
    tunnelUrl: 'https://example.trycloudflare.com',
  });
  assert.ok(dnsRes.text.includes('DNS'));
  assert.equal(dnsRes.technicalCode, 'ENOTFOUND');

  const resetErr = new TypeError('fetch failed', {
    cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }),
  });
  assert.equal(formatBridgeFetchErrorFa(resetErr).technicalCode, 'ECONNRESET');
});

test('describeCombinedBridgeState prioritizes local_direct over failing server proxy', () => {
  const localOk = describeCombinedBridgeState({
    localDirect: {
      reachable: true,
      baseUrl: 'http://127.0.0.1:8787',
      latencyMs: 14,
      cors: true,
    },
    serverOnline: false,
    serverError: 'Proxy HTTP 502',
    serverTechnicalCode: 'PROXY_502',
    hasTunnelUrl: true,
  });
  assert.equal(localOk.online, true);
  assert.equal(localOk.mode, 'local_direct');
  assert.equal(localOk.tone, 'ok');
  assert.ok(localOk.summaryText.includes('127.0.0.1:8787'));

  const browserTunnelOk = describeCombinedBridgeState({
    localDirect: {
      reachable: false,
      baseUrl: 'http://127.0.0.1:8787',
      latencyMs: 1500,
    },
    browserTunnel: {
      reachable: true,
      baseUrl: 'https://abc.trycloudflare.com',
      latencyMs: 240,
    },
    serverOnline: false,
    serverTechnicalCode: 'PROXY_502',
    hasTunnelUrl: true,
  });
  assert.equal(browserTunnelOk.online, true);
  assert.equal(browserTunnelOk.mode, 'browser_tunnel');
  assert.ok(browserTunnelOk.detailText.includes('PROXY_502'));

  const offlineNoUrl = describeCombinedBridgeState({
    serverOnline: false,
    hasTunnelUrl: false,
    hasDraftInput: true,
  });
  assert.equal(offlineNoUrl.online, false);
  assert.equal(offlineNoUrl.tone, 'warn');
  assert.ok(offlineNoUrl.summaryText.includes('اتصال تانل'));

  const offlineDead = describeCombinedBridgeState({
    serverOnline: false,
    serverError: 'پروکسی خروجی خطای 502 داد.',
    serverTechnicalCode: 'PROXY_502',
    hasTunnelUrl: true,
  });
  assert.equal(offlineDead.online, false);
  assert.equal(offlineDead.tone, 'err');
  assert.equal(offlineDead.technicalCode, 'PROXY_502');
});

test('getBridgeLatencyGrade classifies local vs high-latency tunnel pings accurately', () => {
  assert.equal(getBridgeLatencyGrade(undefined), null);
  assert.equal(getBridgeLatencyGrade(18)?.grade, 'fast');
  assert.equal(getBridgeLatencyGrade(120)?.grade, 'fast');
  assert.equal(getBridgeLatencyGrade(260)?.grade, 'ok');
  assert.equal(getBridgeLatencyGrade(1700)?.grade, 'slow');
  assert.ok(getBridgeLatencyGrade(1700)?.advice.includes('127.0.0.1:8787'));
});

test('fetchClipBlobFromTermuxDirect does not trigger stall timer before headers arrive and rejects empty blobs', async () => {
  const originalFetch = globalThis.fetch;
  try {
    // 1. Delay headers longer than stallTimeoutMs (40ms < 120ms), ensure prepare succeeds
    globalThis.fetch = (async () => {
      await new Promise((r) => setTimeout(r, 120));
      const payload = new Uint8Array(6000);
      return new Response(payload, {
        status: 200,
        headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(payload.length) },
      });
    }) as typeof fetch;

    const okBlob = await fetchClipBlobFromTermuxDirect({
      baseUrl: 'http://127.0.0.1:8787',
      pairingCode: 'TEST',
      youtubeUrl: 'https://www.youtube.com/watch?v=4ueIWOt1v2I',
      startSec: 10,
      endSec: 40,
      timeoutMs: 2000,
      stallTimeoutMs: 40,
    });
    assert.equal(okBlob.size, 6000);

    // 2. Reject 0-byte MP4
    globalThis.fetch = (async () =>
      new Response(new Uint8Array(0), {
        status: 200,
        headers: { 'Content-Type': 'video/mp4' },
      })) as typeof fetch;

    await assert.rejects(
      () =>
        fetchClipBlobFromTermuxDirect({
          baseUrl: 'http://127.0.0.1:8787',
          pairingCode: 'TEST',
          youtubeUrl: 'https://www.youtube.com/watch?v=4ueIWOt1v2I',
          startSec: 10,
          endSec: 40,
        }),
      /صفر بایت یا ناقص/
    );

    // 3. Reject JSON error masked with HTTP 200 & check audio fetch
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'yt-dlp blocked' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    await assert.rejects(
      () =>
        fetchAudioBlobFromTermuxDirect({
          baseUrl: 'http://127.0.0.1:8787',
          pairingCode: 'TEST',
          youtubeUrl: 'https://www.youtube.com/watch?v=4ueIWOt1v2I',
        }),
      /نامعتبر/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('parseYtDlpProgressLine extracts live percent, size, speed, ETA, merger, and errors', () => {
  const prog = parseYtDlpProgressLine(
    '[download]  42.8% of  225.68MiB at  845.46KiB/s ETA 03:12'
  );
  assert.ok(prog);
  assert.equal(prog.stage, 'downloading');
  assert.equal(prog.percent, 42.8);
  assert.equal(prog.totalSizeText, '225.68MiB');
  assert.equal(prog.speedText, '845.46KiB/s');
  assert.equal(prog.etaText, '03:12');

  const merge = parseYtDlpProgressLine(
    '[Merger] Merging formats into "/data/data/com.termux/files/home/outputs/Podcast [nUp-UgFsPPk].mp4"'
  );
  assert.ok(merge);
  assert.equal(merge.stage, 'merging');
  assert.equal(merge.percent, 99);
  assert.equal(
    merge.mergedPath,
    '/data/data/com.termux/files/home/outputs/Podcast [nUp-UgFsPPk].mp4'
  );

  const err = parseYtDlpProgressLine('ERROR: [youtube] nUp-UgFsPPk: Requested format is not available');
  assert.ok(err);
  assert.ok(err.errorLine?.includes('Requested format is not available'));
});

test('findDownloadedTermuxFile matches by path, filename, or YouTube [videoId] bracket', () => {
  const files = [
    {
      name: '67PODCAST [nUp-UgFsPPk].mp4',
      path: '/data/data/com.termux/files/home/outputs/67PODCAST [nUp-UgFsPPk].mp4',
      sizeBytes: 251 * 1024 * 1024,
      sizeMb: 251,
      mtime: Date.now(),
    },
    {
      name: 'episode.mp4',
      path: '/data/data/com.termux/files/home/outputs/episode.mp4',
      sizeBytes: 200 * 1024 * 1024,
      sizeMb: 200,
      mtime: Date.now() - 1000,
    },
  ];

  const byId = findDownloadedTermuxFile(files, { videoId: 'nUp-UgFsPPk' });
  assert.equal(byId?.name, '67PODCAST [nUp-UgFsPPk].mp4');

  const byName = findDownloadedTermuxFile(files, { fileName: 'episode.mp4' });
  assert.equal(byName?.path, '/data/data/com.termux/files/home/outputs/episode.mp4');

  const missing = findDownloadedTermuxFile(files, { videoId: 'nonexistent123' });
  assert.equal(missing, null);
});

test('computeSmartKeyframeTimestamps produces evenly spaced sorted interior timestamps', () => {
  const frames = computeSmartKeyframeTimestamps(180, 8);
  assert.equal(frames.length, 8);
  assert.ok(frames[0] >= 1.5 && frames[0] <= 2.5);
  assert.ok(frames[frames.length - 1] >= 177 && frames[frames.length - 1] <= 179);
  for (let i = 1; i < frames.length; i += 1) {
    assert.ok(frames[i] > frames[i - 1]);
  }
});

test('buildClipFilenameFromCandidate sanitizes illegal filename characters cleanly', () => {
  const name = buildClipFilenameFromCandidate('راز ۵۰۰ هزار: چطور؟ / تست*', 125.2, 168.4, 2);
  assert.ok(name.startsWith('02_'));
  assert.ok(name.endsWith('_125s-169s.mp4'));
  assert.equal(/[\\/:*?"<>|]/.test(name), false);
});

test('decodeBase64ToBlob decodes valid base64 audio bytes', async () => {
  const raw = Buffer.from('ID3_TEST_MP3_PAYLOAD').toString('base64');
  const blob = decodeBase64ToBlob(`data:audio/mpeg;base64,${raw}`, 'audio/mpeg');
  assert.equal(blob.type, 'audio/mpeg');
  assert.equal(await blob.text(), 'ID3_TEST_MP3_PAYLOAD');
});

