import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_OPTIMIZED_TUNING,
  TUNING_PRESETS,
  buildClickbaitThumbnailPrompt,
  buildThumbnailWordLines,
  clampSensitivity,
} from './thumbnailTuning';

test('buildClickbaitThumbnailPrompt preserves identity, 9:16 safe zone, and forbids text', () => {
  const prompt = buildClickbaitThumbnailPrompt('Dollar inflation mistake', 'این اشتباه پولتو می‌سوزونه');
  assert.match(prompt, /9:16/i);
  assert.match(prompt, /Soheil Eghtesadi/i);
  assert.match(prompt, /emerald green/i);
  assert.match(prompt, /gold/i);
  assert.match(prompt, /y=22% to 42%/i);
  assert.match(prompt, /Do NOT draw or render ANY text/i);
});

test('buildThumbnailWordLines splits lines and highlights key finance words', () => {
  const lines = buildThumbnailWordLines('این اشتباه پولتو صفر میکنه راز ثروت');
  assert.ok(lines.length >= 1 && lines.length <= 3);
  const allTokens = lines.flat();
  assert.ok(allTokens.some((t) => t.color === '#FACC15'), 'expected yellow punch highlight');
  assert.ok(allTokens.some((t) => t.color === '#10B981'), 'expected emerald punch highlight');
});

test('DEFAULT_OPTIMIZED_TUNING prioritizes hook and controversy over flat 1.0 weights', () => {
  assert.ok(DEFAULT_OPTIMIZED_TUNING.hookWeight > 1.3);
  assert.ok(DEFAULT_OPTIMIZED_TUNING.controversyWeight > 1.3);
  assert.equal(clampSensitivity(undefined, 68), 68);
  assert.equal(clampSensitivity(150, 68), 98);
  assert.equal(clampSensitivity(10, 68), 40);
  assert.equal(TUNING_PRESETS.length, 3);
});

test('buildClickbaitThumbnailPrompt differentiates Variant A/B and injects customIdea safely', () => {
  const promptA = buildClickbaitThumbnailPrompt('Wealth strategy', 'راز ثروت', {
    variant: 'A',
    customIdea: 'Golden vault bokeh background',
  });
  const promptB = buildClickbaitThumbnailPrompt('Wealth strategy', 'چرا فقیر می‌مانیم؟', {
    variant: 'B',
    customIdea: 'Urgent red warning glow',
  });
  assert.match(promptA, /LUXURY AUTHORITY/i);
  assert.match(promptA, /Golden vault bokeh background/i);
  assert.match(promptB, /HIGH URGENCY CONTRAST/i);
  assert.match(promptB, /Urgent red warning glow/i);
  assert.match(promptB, /Do NOT draw or render ANY text/i);
});
