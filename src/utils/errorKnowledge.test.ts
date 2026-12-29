import test from 'node:test';
import assert from 'node:assert/strict';
import {
  diagnoseErrorText,
  diagnoseStudioLogEntry,
  isTransientErrorText,
  summarizeLiveLogErrors,
} from './errorKnowledge';
import type { StudioLogEntry } from '../shared/types';

test('diagnoseErrorText accurately classifies Termux, No-Tunnel, cookies, yt-dlp, media, Gemini, and YouTube errors', () => {
  const portBusy = diagnoseErrorText('Error: listen EADDRINUSE: address already in use :::8787');
  assert.equal(portBusy.ruleId, 'termux_port_busy');
  assert.equal(portBusy.category, 'termux');
  assert.equal(portBusy.autoRetryable, false);
  assert.ok(portBusy.termuxCommand?.includes('pkill -f bridge.mjs'));

  const refused = diagnoseErrorText('Failed to fetch http://127.0.0.1:8787/health (ERR_CONNECTION_REFUSED)');
  assert.equal(refused.ruleId, 'termux_local_refused');
  assert.ok(refused.termuxCommand?.includes('NO_TUNNEL=1'));

  const botCheck = diagnoseErrorText("ERROR: Sign in to confirm you're not a bot. Use --cookies");
  assert.equal(botCheck.ruleId, 'cookies_expired_or_bot');
  assert.equal(botCheck.category, 'cookies');
  assert.equal(botCheck.autoRetryable, false);

  const proxy502 = diagnoseErrorText('Proxy response (502) !== 200 when HTTP Tunneling');
  assert.equal(proxy502.ruleId, 'tunnel_proxy_blocked');
  assert.equal(proxy502.autoRetryable, true);

  const noVideo = diagnoseErrorText('فایل انتخاب‌شده فاقد ترک ویدیویی معتبر است');
  assert.equal(noVideo.ruleId, 'missing_video_track');
  assert.equal(noVideo.category, 'media');

  const timeout = diagnoseErrorText('زمان آماده‌سازی ویدیوی تحلیلی در Termux به پایان رسید (150 ثانیه).');
  assert.equal(timeout.ruleId, 'termux_timeout_or_stall');
  assert.equal(timeout.autoRetryable, true);

  const gemini429 = diagnoseErrorText('429 RESOURCE_EXHAUSTED quota hit');
  assert.equal(gemini429.ruleId, 'gemini_quota_429');
  assert.equal(gemini429.autoRetryable, true);

  const ytAuth = diagnoseErrorText('invalid_grant: token expired');
  assert.equal(ytAuth.ruleId, 'youtube_oauth_account');
  assert.equal(ytAuth.category, 'youtube');
});

test('isTransientErrorText retries transient failures and skips fatal errors', () => {
  assert.equal(isTransientErrorText('Proxy response (502)'), true);
  assert.equal(isTransientErrorText('read ECONNRESET'), true);
  assert.equal(isTransientErrorText('429 RESOURCE_EXHAUSTED'), true);
  assert.equal(isTransientErrorText('دریافت برش متوقف شد (Stall)'), true);

  assert.equal(isTransientErrorText('EADDRINUSE :::8787'), false);
  assert.equal(isTransientErrorText("Sign in to confirm you're not a bot"), false);
  assert.equal(isTransientErrorText('API_KEY_INVALID'), false);
  assert.equal(isTransientErrorText('فایل انتخاب‌شده فاقد ترک ویدیویی معتبر است'), false);
});

test('summarizeLiveLogErrors deduplicates repeated errors and sorts critical before warning', () => {
  const mkLog = (id: string, level: StudioLogEntry['level'], title: string, detail: string, iso: string): StudioLogEntry => ({
    id,
    seq: 1,
    timestamp: iso,
    source: 'termux',
    level,
    stage: 'برش',
    title,
    detail,
  });

  const logs: StudioLogEntry[] = [
    mkLog('1', 'warning', 'Proxy HTTP 502', 'Proxy response (502)', '2026-12-29T00:01:00Z'),
    mkLog('2', 'warning', 'Proxy HTTP 502 retry', 'Proxy response (502)', '2026-12-29T00:02:00Z'),
    mkLog('3', 'error', 'Bot check', "Sign in to confirm you're not a bot", '2026-12-29T00:00:30Z'),
    mkLog('4', 'success', 'OK', 'done', '2026-12-29T00:03:00Z'),
  ];

  const groups = summarizeLiveLogErrors(logs);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].diagnosis.ruleId, 'cookies_expired_or_bot');
  assert.equal(groups[0].count, 1);
  assert.equal(groups[1].diagnosis.ruleId, 'tunnel_proxy_blocked');
  assert.equal(groups[1].count, 2);
  assert.equal(groups[1].sampleEntry.id, '2');

  const singleDiag = diagnoseStudioLogEntry(logs[0]);
  assert.equal(singleDiag.ruleId, 'tunnel_proxy_blocked');
});
