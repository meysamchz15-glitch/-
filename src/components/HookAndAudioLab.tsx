import React, { useMemo } from 'react';
import {
  Flame,
  Music,
  Plus,
  Sparkles,
  Volume2,
  Wand2,
  Zap,
} from 'lucide-react';
import type {
  ClipCandidate,
  EditorSettings,
  HookVfxPreset,
  SfxCue,
  SfxKind,
} from '../shared/types';
import { BGM_TRACK_CATALOG, buildHook3sUpgradePatch } from '../utils/clipMath';
import { playPreviewSfx } from '../utils/sfxPreview';

interface HookAndAudioLabProps {
  candidate: ClipCandidate;
  settings: EditorSettings;
  onChangeSettings: (patch: Partial<EditorSettings>) => void;
  onUpdateCandidate: (patch: Partial<ClipCandidate>) => void;
  onNotice?: (msg: string) => void;
  playingBgmId?: string | null;
  onPreviewBgm?: (trackId: string, url: string) => void;
}

const VFX_OPTIONS: Array<{ id: HookVfxPreset; label: string; desc: string }> = [
  { id: 'none', label: 'بدون افکت', desc: 'تصویر خام تمیز' },
  { id: 'pulse_flash', label: 'فلش ورود', desc: 'درخشش سریع ۰.۵ ثانیه اول' },
  { id: 'zoom_burst', label: 'پانچ کنتراست', desc: 'رنگ و کنتراست قوی‌تر در ۳s اول' },
  { id: 'cinematic_vignette', label: 'وینیت سینمایی', desc: 'تمرکز نور روی چهره گوینده' },
  { id: 'rgb_glitch', label: 'گلیچ کوتاه', desc: 'شوک بصری ۰.۵۵ ثانیه اول' },
];

const SFX_PADS: Array<{ kind: SfxKind; label: string; tag: string }> = [
  { kind: 'whoosh', label: 'ووش', tag: 'ورود' },
  { kind: 'boom', label: 'بوم', tag: 'ضربه' },
  { kind: 'cash', label: 'پول', tag: 'مالی' },
  { kind: 'shutter', label: 'شاتِر', tag: 'فکت' },
  { kind: 'heartbeat', label: 'تپش قلب', tag: 'تنش' },
  { kind: 'glitch', label: 'گلیچ', tag: 'شوک' },
  { kind: 'riser', label: 'رایزر', tag: 'صعود' },
  { kind: 'ding', label: 'دینگ', tag: 'نکته' },
  { kind: 'pop', label: 'پاپ', tag: 'متن' },
  { kind: 'boing', label: 'بوینگ', tag: 'شوخی' },
];

export const HookAndAudioLab: React.FC<HookAndAudioLabProps> = ({
  candidate,
  settings,
  onChangeSettings,
  onUpdateCandidate,
  onNotice,
  playingBgmId,
  onPreviewBgm,
}) => {
  const durationSec = Math.max(8, candidate.endSec - candidate.startSec);
  const bgmVolumePct = settings.bgmVolumePct ?? 14;
  const activeVfx = settings.hookVfxPreset || 'pulse_flash';

  const has3sHookCue = useMemo(
    () =>
      candidate.callouts.some((c) => c.startSec <= 1.2) &&
      (candidate.visualCues || []).some((v) => v.startSec <= 1.5),
    [candidate.callouts, candidate.visualCues]
  );

  const handleBoost3sHook = () => {
    const { candidatePatch, settingsPatch, summaryFa } = buildHook3sUpgradePatch(candidate);
    onUpdateCandidate(candidatePatch);
    onChangeSettings(settingsPatch);
    if (settings.enableSfx !== false) {
      playPreviewSfx('whoosh');
    }
    onNotice?.(summaryFa);
  };

  const handleAddQuickSfx = (kind: SfxKind, label: string) => {
    playPreviewSfx(kind);
    const defaultTime =
      kind === 'whoosh' || kind === 'shutter' || kind === 'glitch'
        ? 0.35
        : kind === 'heartbeat'
          ? 0.6
          : Math.min(durationSec - 1, Number((1.2 + (candidate.sfxCues?.length || 0) * 1.4) % Math.max(2, durationSec - 2)));
    const nextCue: SfxCue = {
      id: `sfx-${kind}-${Date.now().toString(36)}`,
      timeSec: Number(Math.max(0.05, defaultTime).toFixed(2)),
      kind,
      label: `افکت ${label}`,
    };
    onUpdateCandidate({
      sfxCues: [...(candidate.sfxCues || []), nextCue].slice(0, 12),
    });
    onChangeSettings({ enableSfx: true });
    onNotice?.(`افکت صوتی «${label}» در ثانیه ${nextCue.timeSec} اضافه شد.`);
  };

  return (
    <section
      className="studio-card p-4 sm:p-5 space-y-4 border-amber-500/25 bg-[#0C1018]"
      data-testid="hook-audio-lab"
    >
      {/* 1. 3-Second Hook Booster */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-sm font-bold text-amber-300">
            <Flame className="h-4 w-4" aria-hidden="true" />
            <span>آزمایشگاه قلاب ۳ ثانیه اول و جلوه‌های بصری/صوتی</span>
          </div>
          <p className="text-[11px] text-slate-400">
            افزایش توقف اسواپ با افکت شروع، تصویر کمکی (B-Roll)، ۱۰ افکت صوتی و ۶ موسیقی پس‌زمینه بدون کپی‌رایت
          </p>
        </div>

        <button
          type="button"
          data-testid="boost-3s-hook-btn"
          onClick={handleBoost3sHook}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-extrabold text-[#0B0D12] hover:bg-amber-400 transition-colors cursor-pointer"
        >
          <Zap className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{has3sHookCue ? 'بازسازی قلاب ۳ ثانیه اول' : 'تقویت هوک ۳ ثانیه اول'}</span>
        </button>
      </div>

      {/* 2. Hook Visual FX Presets */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
          <Wand2 className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
          <span>جلوه بصری ۳ ثانیه اول (VFX رندر واقعی FFmpeg)</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {VFX_OPTIONS.map((opt) => {
            const active = activeVfx === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => onChangeSettings({ hookVfxPreset: opt.id })}
                className={`rounded-lg border p-2 text-right transition-colors cursor-pointer ${
                  active
                    ? 'border-sky-400/70 bg-sky-500/15 text-sky-200'
                    : 'border-slate-800 bg-[#090B10] text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="text-[11px] font-bold">{opt.label}</div>
                <div className="text-[10px] text-slate-400 mt-0.5 leading-snug">{opt.desc}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Expanded 10-SFX Stinger Pad */}
      <div className="space-y-2 pt-1 border-t border-slate-800/80">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
            <Volume2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            <span>پد افکت‌های صوتی فوری (پخش تست + افزودن به تایم‌لاین)</span>
          </div>
          <span className="text-[10px] text-slate-400">
            {(candidate.sfxCues || []).length} افکت روی کلیپ
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
          {SFX_PADS.map((pad) => (
            <button
              key={pad.kind}
              type="button"
              onClick={() => handleAddQuickSfx(pad.kind, pad.label)}
              className="flex min-h-[38px] items-center justify-between gap-1 rounded-lg border border-slate-800 bg-[#090B10] px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:border-emerald-500/50 hover:text-emerald-200 transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-1">
                <Plus className="h-3 w-3 text-emerald-400 shrink-0" aria-hidden="true" />
                {pad.label}
              </span>
              <span className="text-[9px] text-slate-500">{pad.tag}</span>
            </button>
          ))}
        </div>
      </div>

      {/* 4. 6 Copyright-Free BGM Tracks + Volume Slider */}
      <div className="space-y-2.5 pt-1 border-t border-slate-800/80">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
            <Music className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
            <span>موسیقی پس‌زمینه هوشمند (Ducking خودکار روی صدا)</span>
          </div>
          <label className="inline-flex items-center gap-2 text-[11px] text-slate-300">
            <span>حجم موسیقی: {bgmVolumePct}%</span>
            <input
              type="range"
              min={5}
              max={35}
              step={1}
              value={bgmVolumePct}
              onChange={(e) => onChangeSettings({ bgmVolumePct: Number(e.target.value) })}
              className="w-20 accent-amber-400"
              aria-label="تنظیم حجم موسیقی پس‌زمینه"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {BGM_TRACK_CATALOG.map((track) => {
            const active =
              settings.audioMode === 'voice_sfx_bgm' &&
              (settings.bgmTrackId || 'doc_pulse') === track.id &&
              !settings.customBgmAssetId;
            const previewUrl = `/api/library/bgm-preview/${track.id}`;
            const isPlaying = playingBgmId === `bgm-${track.id}`;
            return (
              <div
                key={track.id}
                className={`rounded-lg border p-2.5 flex items-start justify-between gap-2 transition-colors ${
                  active
                    ? 'border-amber-400/70 bg-amber-500/12'
                    : 'border-slate-800 bg-[#090B10] hover:border-slate-700'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    onChangeSettings({
                      audioMode: 'voice_sfx_bgm',
                      bgmTrackId: track.id,
                      customBgmAssetId: undefined,
                      customBgmTitle: undefined,
                    })
                  }
                  className="text-right min-w-0 flex-1 cursor-pointer"
                >
                  <div className="text-[11px] font-bold text-slate-100 truncate">
                    {track.title}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5 leading-snug">
                    {track.mood} · {track.bpm} BPM
                  </div>
                </button>
                {onPreviewBgm && (
                  <button
                    type="button"
                    onClick={() => onPreviewBgm(`bgm-${track.id}`, previewUrl)}
                    className="shrink-0 rounded-md border border-slate-700 px-2 py-1 text-[10px] font-bold text-slate-200 hover:border-amber-400/60 cursor-pointer"
                    aria-label={`پخش پیش‌نمایش ${track.title}`}
                  >
                    {isPlaying ? 'توقف' : 'پخش'}
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {settings.customBgmAssetId && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-emerald-300">
            <span>بیت انتخابی کتابخانه فعال است: {settings.customBgmTitle || 'فایل کتابخانه'}</span>
            <button
              type="button"
              onClick={() =>
                onChangeSettings({
                  customBgmAssetId: undefined,
                  customBgmTitle: undefined,
                })
              }
              className="underline underline-offset-4 hover:text-rose-300 cursor-pointer"
            >
              بازگشت به بیت‌های استودیو
            </button>
          </div>
        )}
        {settings.audioMode !== 'voice_sfx_bgm' && (
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <Sparkles className="h-3.5 w-3.5 text-amber-400 shrink-0" aria-hidden="true" />
            <span>با کلیک روی هر موسیقی بالا، حالت صوتی خودکار روی «صدا + افکت + موسیقی» تنظیم می‌شود.</span>
          </div>
        )}
      </div>
    </section>
  );
};
