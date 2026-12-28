import test from 'node:test';
import assert from 'node:assert/strict';
import type { EditorSettings } from '../shared/types';
import {
  DEFAULT_TRANSFORMATIVE_CONFIG,
  TRANSFORMATIVE_AGENTS,
  applyTransformativeConfigToSettings,
  evaluateTransformativeReadiness,
} from './transformativeShield';

const BASE_SETTINGS: EditorSettings = {
  reframeMode: 'blur_bg',
  dynamicPunchZoom: false,
  jumpCutSilence: false,
  flashForwardHook: false,
  audioMode: 'clean_voice_sfx',
  bgmTrackId: 'doc_pulse',
  bannerStyle: 'cinematic_dark',
  captionPalette: 'amber_pop',
  watermarkHandle: '@test',
  showCallouts: false,
  showProgressBar: false,
  normalizeLufs: false,
  exportAbVariant: false,
  enableSfx: false,
  subjectFocusX: 0.5,
  showVisualCues: false,
  showCtaOverlays: false,
  lowRamMobileMode: false,
  hookVfxPreset: 'pulse_flash',
  hookIntensity: 1,
  bgmVolumePct: 12,
};

test('TRANSFORMATIVE_AGENTS exposes exactly 5 agents', () => {
  assert.equal(TRANSFORMATIVE_AGENTS.length, 5);
});

test('evaluateTransformativeReadiness scores minimal when disabled and strong when fully enabled with license', () => {
  const off = evaluateTransformativeReadiness({
    config: { ...DEFAULT_TRANSFORMATIVE_CONFIG, enabled: false, licenseConfirmed: false },
  });
  assert.equal(off.scorePct, 0);
  assert.equal(off.level, 'minimal');

  const partial = evaluateTransformativeReadiness({
    config: {
      ...DEFAULT_TRANSFORMATIVE_CONFIG,
      enabled: true,
      sourceAttributionLabel: '',
      licenseConfirmed: false,
    },
  });
  assert.equal(partial.level, 'moderate');
  assert.ok(partial.scorePct >= 50 && partial.scorePct < 80);

  const strong = evaluateTransformativeReadiness({
    config: {
      ...DEFAULT_TRANSFORMATIVE_CONFIG,
      enabled: true,
      sourceAttributionLabel: '@MySource',
      licenseConfirmed: true,
    },
    hasSubtitles: true,
    hasBroll: true,
  });
  assert.equal(strong.scorePct, 100);
  assert.equal(strong.level, 'strong');
  assert.equal(strong.checks.length, 7);
  assert.ok(strong.checks.some((c) => c.id === 'anti_fingerprint_motion' && c.passed));
  assert.ok(strong.policyDisclaimerFa.includes('مجوز'));
});

test('applyTransformativeConfigToSettings preserves base flags when disabled and activates real FFmpeg options when enabled', () => {
  const unchanged = applyTransformativeConfigToSettings(BASE_SETTINGS, {
    ...DEFAULT_TRANSFORMATIVE_CONFIG,
    enabled: false,
  });
  assert.equal(unchanged.dynamicPunchZoom, false);
  assert.equal(unchanged.normalizeLufs, false);
  assert.equal(unchanged.transformativeEdit?.enabled, false);

  const upgraded = applyTransformativeConfigToSettings(BASE_SETTINGS, {
    ...DEFAULT_TRANSFORMATIVE_CONFIG,
    enabled: true,
    dynamicFraming: true,
    pacingTrimTight: true,
    forceHookAndCallouts: true,
    audioMasterBoost: true,
    subtleFilmTexture: true,
  });
  assert.equal(upgraded.dynamicPunchZoom, true);
  assert.equal(upgraded.jumpCutSilence, true);
  assert.equal(upgraded.flashForwardHook, true);
  assert.equal(upgraded.showCallouts, true);
  assert.equal(upgraded.showProgressBar, true);
  assert.equal(upgraded.showVisualCues, true);
  assert.equal(upgraded.showCtaOverlays, true);
  assert.equal(upgraded.normalizeLufs, true);
  assert.equal(upgraded.enableFilmGrain, true);
  assert.equal(upgraded.transformativeEdit?.enabled, true);
});
