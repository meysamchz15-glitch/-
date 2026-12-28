import test from 'node:test';
import assert from 'node:assert/strict';
import { makeChannelRecordId, parseYouTubeInput } from './channelManager';

test('parseYouTubeInput parses @handle and bare handle', () => {
  const res = parseYouTubeInput('@SoheilEghtesadi-Official');
  assert.equal(res.kind, 'handle');
  if (res.kind === 'handle') {
    assert.equal(res.handle, '@SoheilEghtesadi-Official');
    assert.equal(res.normalizedUrl, 'https://www.youtube.com/@SoheilEghtesadi-Official');
  }

  const resUrl = parseYouTubeInput('https://www.youtube.com/@mychannel/videos');
  assert.equal(resUrl.kind, 'handle');
  if (resUrl.kind === 'handle') {
    assert.equal(resUrl.handle, '@mychannel');
  }
});

test('parseYouTubeInput parses UC channel IDs and custom paths', () => {
  const uc = 'UC1234567890abcdefghijKL';
  const res = parseYouTubeInput(`https://youtube.com/channel/${uc}`);
  assert.equal(res.kind, 'channel_id');
  if (res.kind === 'channel_id') {
    assert.equal(res.channelId, uc);
  }

  const rawUc = parseYouTubeInput(uc);
  assert.equal(rawUc.kind, 'channel_id');

  const custom = parseYouTubeInput('https://www.youtube.com/c/SomeCreator');
  assert.equal(custom.kind, 'custom_path');
  if (custom.kind === 'custom_path') {
    assert.equal(custom.path, '/c/SomeCreator');
  }
});

test('parseYouTubeInput parses watch, youtu.be, and shorts video URLs', () => {
  const watch = parseYouTubeInput('https://www.youtube.com/watch?v=4ueIWOt1v2I&t=12s');
  assert.equal(watch.kind, 'video');
  if (watch.kind === 'video') {
    assert.equal(watch.videoId, '4ueIWOt1v2I');
    assert.equal(watch.normalizedUrl, 'https://www.youtube.com/watch?v=4ueIWOt1v2I');
  }

  const shortLink = parseYouTubeInput('https://youtu.be/Z0d5JeDXw0k');
  assert.equal(shortLink.kind, 'video');
  if (shortLink.kind === 'video') {
    assert.equal(shortLink.videoId, 'Z0d5JeDXw0k');
  }

  const shorts = parseYouTubeInput('https://m.youtube.com/shorts/AbCdEf12345');
  assert.equal(shorts.kind, 'video');
  if (shorts.kind === 'video') {
    assert.equal(shorts.videoId, 'AbCdEf12345');
  }
});

test('parseYouTubeInput rejects non-YouTube hosts, empty, and malformed inputs', () => {
  assert.equal(parseYouTubeInput('').kind, 'invalid');
  assert.equal(parseYouTubeInput('https://evil.com/@handle').kind, 'invalid');
  assert.equal(parseYouTubeInput('https://youtube.com/').kind, 'invalid');
  assert.equal(parseYouTubeInput('javascript:alert(1)').kind, 'invalid');
  assert.equal(parseYouTubeInput('https://youtu.be/').kind, 'invalid');
});

test('makeChannelRecordId sanitizes and truncates identifiers', () => {
  assert.equal(makeChannelRecordId('@SoheilEghtesadi-Official'), 'soheileghtesadi-official');
  assert.match(makeChannelRecordId('!!!'), /^ch-\d+$/);
  const longId = makeChannelRecordId('a'.repeat(80));
  assert.equal(longId.length, 48);
});
