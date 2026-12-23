import test from 'node:test';
import assert from 'node:assert/strict';
import {
  describeCombinedBridgeState,
  extractFetchErrorDetails,
  formatBridgeFetchErrorFa,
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
