import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Globe,
  Sparkles,
  TrendingUp,
  Users,
  AlertTriangle,
} from 'lucide-react';
import type { ClipCandidate, EditorSettings } from '../shared/types';
import {
  buildBilingualYouTubeSeo,
  computeFirstHourDiagnostics,
} from '../utils/clipMath';

type SeoLangView = 'bilingual' | 'fa' | 'en';

interface BilingualSeoPanelProps {
  candidate: ClipCandidate;
  settings: EditorSettings;
  generatingSocial: boolean;
  onRegenerateSocialPack: () => void;
}

export const BilingualSeoPanel: React.FC<BilingualSeoPanelProps> = ({
  candidate,
  settings,
  generatingSocial,
  onRegenerateSocialPack,
}) => {
  const [langView, setLangView] = useState<SeoLangView>('bilingual');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const seo = useMemo(() => buildBilingualYouTubeSeo(candidate), [candidate]);
  const diagnostics = useMemo(
    () => computeFirstHourDiagnostics({ candidate, settings }),
    [candidate, settings]
  );

  const copyText = (key: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
  };

  const activeTitle =
    langView === 'fa'
      ? seo.title
      : langView === 'en'
        ? seo.titleEn || seo.title
        : seo.bilingualCombinedTitle;

  const activeDesc =
    langView === 'fa'
      ? `${seo.description || ''}\n\n${(seo.hashtags || []).join(' ')}`.trim()
      : langView === 'en'
        ? `${seo.descriptionEn || ''}\n\n${(seo.hashtagsEn || []).join(' ')}`.trim()
        : seo.bilingualCombinedDescription;

  const activeComment =
    langView === 'fa'
      ? seo.pinnedComment
      : langView === 'en'
        ? seo.pinnedCommentEn || seo.pinnedComment
        : `${seo.pinnedComment}\n${seo.pinnedCommentEn || ''}`.trim();

  const activeTags =
    langView === 'fa'
      ? seo.tags
      : langView === 'en'
        ? seo.tagsEn || seo.tags
        : seo.allTags;

  const allInOneText = [
    `TITLE:\n${seo.bilingualCombinedTitle}`,
    `DESCRIPTION:\n${seo.bilingualCombinedDescription}`,
    `TAGS:\n${seo.allTags.join(', ')}`,
    `PINNED COMMENT:\n${seo.pinnedComment}\n${seo.pinnedCommentEn || ''}`,
  ].join('\n\n');

  return (
    <section
      className="lg:col-span-5 studio-card p-4 sm:p-5 space-y-4"
      data-testid="bilingual-seo-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <h2 className="text-sm sm:text-base font-bold text-slate-100 flex items-center gap-1.5">
            <Globe className="h-4 w-4 text-sky-400" aria-hidden="true" />
            <span>سئوی دوزبانه (فارسی + انگلیسی) و رشد الگوریتم</span>
          </h2>
          <p className="text-[11px] text-slate-400">
            بهینه‌شده برای جذب هم‌زمان مخاطبان ایران و جستجوی انگلیسی
          </p>
        </div>
        <button
          type="button"
          onClick={onRegenerateSocialPack}
          disabled={generatingSocial}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:border-amber-500/50 disabled:opacity-50 cursor-pointer"
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{generatingSocial ? 'در حال تولید...' : 'بازتولید سئو'}</span>
        </button>
      </div>

      {/* Language Switcher + Copy All */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="انتخاب زبان متادیتای یوتیوب"
          className="inline-flex rounded-lg border border-slate-800 bg-[#090B10] p-0.5"
        >
          {(
            [
              { id: 'bilingual', label: 'دوزبانه ترکیبی' },
              { id: 'fa', label: 'فارسی' },
              { id: 'en', label: 'English' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={langView === tab.id}
              onClick={() => setLangView(tab.id)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
                langView === tab.id
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => copyText('seo-all', allInOneText)}
          className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
        >
          {copiedKey === 'seo-all' ? (
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>{copiedKey === 'seo-all' ? 'کپی شد' : 'کپی کامل یکجا'}</span>
        </button>
      </div>

      {/* Title */}
      <div className="flex items-start justify-between gap-2 rounded-lg border border-slate-800 bg-[#0B0D12] p-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>عنوان سئو ({langView === 'bilingual' ? 'فارسی + انگلیسی' : langView === 'fa' ? 'فارسی' : 'English'})</span>
            <span dir="ltr" className="font-mono-num text-[10px] text-slate-500">
              {activeTitle.length}/100
            </span>
          </div>
          <div
            dir={langView === 'en' ? 'ltr' : 'auto'}
            className="text-xs font-bold text-slate-100 mt-1 break-words"
          >
            {activeTitle}
          </div>
        </div>
        <button
          type="button"
          onClick={() => copyText('yt-title', activeTitle)}
          aria-label="کپی عنوان یوتیوب شورتس"
          className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded border border-slate-700 text-slate-300 hover:bg-slate-800 shrink-0 cursor-pointer"
        >
          {copiedKey === 'yt-title' ? (
            <Check className="h-3.5 w-3.5 text-emerald-400" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {/* Description & Hashtags */}
      <div className="flex items-start justify-between gap-2 rounded-lg border border-slate-800 bg-[#0B0D12] p-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="text-[11px] text-slate-400">توضیحات سئو و هشتگ‌های ترکیبی</div>
          <p
            dir={langView === 'en' ? 'ltr' : 'auto'}
            className="text-xs leading-relaxed text-slate-200 whitespace-pre-line break-words"
          >
            {activeDesc}
          </p>
        </div>
        <button
          type="button"
          onClick={() => copyText('yt-desc', activeDesc)}
          aria-label="کپی توضیحات و هشتگ یوتیوب"
          className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded border border-slate-700 text-slate-300 hover:bg-slate-800 shrink-0 cursor-pointer"
        >
          {copiedKey === 'yt-desc' ? (
            <Check className="h-3.5 w-3.5 text-emerald-400" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {/* Pinned Comment */}
      <div className="flex items-start justify-between gap-2 rounded-lg border border-slate-800 bg-[#0B0D12] p-3">
        <div className="min-w-0 flex-1">
          <div className="text-[11px] text-slate-400">کامنت پین‌شده تعاملی (افزایش ریپلای و واچ‌تایم)</div>
          <div
            dir={langView === 'en' ? 'ltr' : 'auto'}
            className="text-xs text-slate-200 mt-1 whitespace-pre-line break-words"
          >
            {activeComment}
          </div>
        </div>
        <button
          type="button"
          onClick={() => copyText('yt-comment', activeComment)}
          aria-label="کپی کامنت پین یوتیوب"
          className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded border border-slate-700 text-slate-300 hover:bg-slate-800 shrink-0 cursor-pointer"
        >
          {copiedKey === 'yt-comment' ? (
            <Check className="h-3.5 w-3.5 text-emerald-400" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {/* Search Tags */}
      <div className="flex items-start justify-between gap-2 rounded-lg border border-slate-800 bg-[#0B0D12] p-2.5">
        <div className="text-[11px] text-slate-400 leading-relaxed min-w-0 flex-1">
          <span className="font-semibold text-slate-300">تگ‌های جستجو ({activeTags.length}): </span>
          <span className="break-words">{activeTags.join(', ')}</span>
        </div>
        <button
          type="button"
          onClick={() => copyText('yt-tags', activeTags.join(', '))}
          aria-label="کپی تگ‌های جستجو"
          className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded border border-slate-700 text-slate-300 hover:bg-slate-800 shrink-0 cursor-pointer"
        >
          {copiedKey === 'yt-tags' ? (
            <Check className="h-3 w-3 text-emerald-400" />
          ) : (
            <Copy className="h-3 w-3" />
          )}
        </button>
      </div>

      {/* Algorithm First-Hour Score & Checklist */}
      <div className="rounded-lg border border-amber-500/25 bg-[#090C13] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
            <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
            <span>آمادگی الگوریتم ساعت اول (افزایش بازدید)</span>
          </div>
          <span className="font-mono-num text-sm font-black text-amber-300">
            {diagnostics.overallFirstHourScore}/100
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1.5 text-center text-[10px]">
          <div className="rounded border border-slate-800 bg-[#0B0D12] p-1.5">
            <div className="text-slate-400">ضد اسواپ</div>
            <div className="font-mono-num font-bold text-slate-100 mt-0.5">
              {diagnostics.viewedVsSwipedScore}%
            </div>
          </div>
          <div className="rounded border border-slate-800 bg-[#0B0D12] p-1.5">
            <div className="text-slate-400">ماندگاری و لوپ</div>
            <div className="font-mono-num font-bold text-slate-100 mt-0.5">
              {diagnostics.retentionLoopScore}%
            </div>
          </div>
          <div className="rounded border border-slate-800 bg-[#0B0D12] p-1.5">
            <div className="text-slate-400">سیگنال سئو</div>
            <div className="font-mono-num font-bold text-slate-100 mt-0.5">
              {diagnostics.topicalRelevanceScore}%
            </div>
          </div>
        </div>

        <ul className="space-y-1.5">
          {diagnostics.checks.map((item) => (
            <li key={item.id} className="flex items-start gap-1.5 text-[11px]">
              {item.passed ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div className="min-w-0">
                <span className={item.passed ? 'text-slate-200' : 'text-amber-200 font-semibold'}>
                  {item.label}
                </span>
                {!item.passed && (
                  <p className="text-[10px] text-slate-400 mt-0.5">{item.hint}</p>
                )}
              </div>
            </li>
          ))}
        </ul>

        {(seo.algorithmTips || []).length > 0 && (
          <div className="border-t border-slate-800/80 pt-2 space-y-1">
            <div className="flex items-center gap-1.5 text-[10px] font-bold text-sky-300">
              <Users className="h-3 w-3" aria-hidden="true" />
              <span>راهکارهای افزایش ویو برای این ویدیو</span>
            </div>
            {(seo.algorithmTips || []).slice(0, 3).map((tip: string, i: number) => (
              <p key={i} className="text-[10px] text-slate-300 leading-relaxed">
                • {tip}
              </p>
            ))}
          </div>
        )}
      </div>

      {/* Target Audience */}
      <div className="rounded-lg border border-slate-800 bg-[#0B0D12] p-2.5 space-y-1">
        <div className="text-[10px] font-bold text-slate-400">مخاطب هدف پیشنهادی</div>
        <p className="text-[11px] text-slate-200 leading-relaxed">{seo.targetAudience}</p>
      </div>
    </section>
  );
};
