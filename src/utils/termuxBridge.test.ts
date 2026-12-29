import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildClipFilenameFromCandidate,
  buildNoTunnelRecoveryGuide,
  computeSmartKeyframeTimestamps,
  decodeBase64ToBlob,
  describeCombinedBridgeState,
  diagnoseTermuxBridgeError,
  extractFetchErrorDetails,
  fetchAudioBlobFromTermuxDirect,
  fetchClipBlobFromTermuxDirect,
  findDownloadedTermuxFile,
  formatBridgeFetchErrorFa,
  getBridgeLatencyGrade,
  parseYtDlpProgressLine,
  runTermuxPreflightCheck,
  shouldRecommendNoTunnel,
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

test('buildNoTunnelRecoveryGuide maps disconnects, port busy, proxy 502, cookies, and healthy states accurately', () => {
  const stopped = buildNoTunnelRecoveryGuide({
    localDirect: { reachable: false, baseUrl: 'http://127.0.0.1:8787', latencyMs: 0 },
  });
  assert.equal(stopped.scenario, 'bridge_stopped');
  assert.ok(stopped.commands.some((c) => c.command.includes('NO_TUNNEL=1')));

  const portBusy = buildNoTunnelRecoveryGuide({
    localDirect: { reachable: false, baseUrl: 'http://127.0.0.1:8787', latencyMs: 0 },
    lastErrorText: 'listen EADDRINUSE :::8787',
  });
  assert.equal(portBusy.scenario, 'port_busy');
  assert.equal(portBusy.tone, 'err');
  assert.ok(portBusy.commands[0].command.includes('pkill -f bridge.mjs'));

  const proxy502 = buildNoTunnelRecoveryGuide({
    localDirect: { reachable: false, baseUrl: 'http://127.0.0.1:8787', latencyMs: 0 },
    serverTechnicalCode: 'PROXY_502',
  });
  assert.equal(proxy502.scenario, 'tunnel_proxy_blocked');
  assert.ok(proxy502.titleFa.includes('لازم نیست'));

  const noCookies = buildNoTunnelRecoveryGuide({
    localDirect: {
      reachable: true,
      baseUrl: 'http://127.0.0.1:8787',
      latencyMs: 12,
      hasCookies: false,
      version: 7,
    },
  });
  assert.equal(noCookies.scenario, 'cookies_missing');
  assert.equal(noCookies.tone, 'warn');

  const healthy = buildNoTunnelRecoveryGuide({
    localDirect: {
      reachable: true,
      baseUrl: 'http://127.0.0.1:8787',
      latencyMs: 9,
      hasCookies: true,
      version: 7,
    },
  });
  assert.equal(healthy.scenario, 'healthy_local');
  assert.equal(healthy.tone, 'ok');

  assert.equal(diagnoseTermuxBridgeError('EADDRINUSE :::8787').ruleId, 'termux_port_busy');
  assert.equal(shouldRecommendNoTunnel({ serverTechnicalCode: 'PROXY_502' }), true);
  assert.equal(shouldRecommendNoTunnel({ latencyMs: 900, hasTunnelUrl: true }), true);
});

test('runTermuxPreflightCheck catches offline, pairing mismatch 403, missing cookies, and passes healthy v7 bridge', async () => {
  const originalFetch = globalThis.fetch;
  try {
    // 1. Offline
    globalThis.fetch = (async () => {
      throw new Error('ECONNREFUSED');
    }) as typeof fetch;
    const off = await runTermuxPreflightCheck({ pairingCode: 'ABC' });
    assert.equal(off.ok, false);
    assert.equal(off.mode, 'offline');
    assert.ok(off.errorFa?.includes('NO_TUNNEL=1'));

    // 2. Pairing mismatch (403 on /files)
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/health')) {
        return new Response(JSON.stringify({ ok: true, version: 7, hasCookies: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'unauthorized' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
    const mismatch = await runTermuxPreflightCheck({ pairingCode: 'OLD' });
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.pairingValid, false);
    assert.ok(mismatch.errorFa?.includes('کد جفت‌سازی'));

    // 3. Healthy v7 with cookies
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/health')) {
        return new Response(JSON.stringify({ ok: true, version: 7, hasCookies: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true, files: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
    const healthy = await runTermuxPreflightCheck({ pairingCode: 'MATCH' });
    assert.equal(healthy.ok, true);
    assert.equal(healthy.mode, 'local_direct');
    assert.equal(healthy.pairingValid, true);
    assert.equal(healthy.hasCookies, true);
    assert.equal(healthy.warnings.length, 0);

    // 4. Missing cookies warning vs hard-fail
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/health')) {
        return new Response(JSON.stringify({ ok: true, version: 6, hasCookies: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true, files: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
    const warnOnly = await runTermuxPreflightCheck({ pairingCode: 'MATCH', requireCookies: false });
    assert.equal(warnOnly.ok, true);
    assert.equal(warnOnly.warnings.length, 2);

    const strictCookies = await runTermuxPreflightCheck({ pairingCode: 'MATCH', requireCookies: true });
    assert.equal(strictCookies.ok, false);
    assert.equal(strictCookies.hasCookies, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});



