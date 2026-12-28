import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import type { SavedChannel } from '../shared/types';

interface ChannelManagerModalProps {
  open: boolean;
  onClose: () => void;
  savedChannels: SavedChannel[];
  activeChannelId: string | null;
  onSelectChannel: (channel: SavedChannel) => void;
  onAddChannelOrVideo: (input: { urlOrHandle: string; category?: string }) => Promise<void>;
  onSyncChannel: (channelId: string) => Promise<void>;
  onDeleteChannel: (channelId: string) => Promise<void>;
}

export const ChannelManagerModal: React.FC<ChannelManagerModalProps> = ({
  open,
  onClose,
  savedChannels,
  activeChannelId,
  onSelectChannel,
  onAddChannelOrVideo,
  onSyncChannel,
  onDeleteChannel,
}) => {
  const [urlInput, setUrlInput] = useState('');
  const [categoryInput, setCategoryInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = urlInput.trim();
    if (!cleaned) return;
    setSubmitting(true);
    setError(null);
    try {
      await onAddChannelOrVideo({ urlOrHandle: cleaned, category: categoryInput.trim() });
      setUrlInput('');
      setCategoryInput('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ثبت کانال یا ویدیو انجام نشد.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSync = async (id: string) => {
    setSyncingId(id);
    setError(null);
    try {
      await onSyncChannel(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'همگام‌سازی انجام نشد.');
    } finally {
      setSyncingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="مدیریت کانال‌ها و مشتریان"
      data-testid="channel-manager-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-2xl border border-white/[0.12] bg-[#0B1019] p-4 sm:p-5 space-y-4 shadow-2xl max-h-[88vh] flex flex-col">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Tv className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <h2 className="text-sm sm:text-base font-black text-slate-100">
              مدیریت کانال‌ها و ویدیوها
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن مدیریت کانال‌ها"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.1] text-slate-300 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-2.5">
          <div className="space-y-1">
            <label
              htmlFor="channel-url-input"
              className="block text-[11px] font-bold text-slate-300"
            >
              لینک کانال، ‎@handle‎ یا یک ویدیوی یوتیوب:
            </label>
            <input
              id="channel-url-input"
              type="text"
              dir="ltr"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://youtube.com/@handle or watch?v=..."
              aria-label="لینک کانال یا ویدیوی یوتیوب"
              data-testid="channel-url-input"
              className="min-h-[42px] w-full rounded-xl border border-white/[0.1] bg-[#070A10] px-3 text-xs text-slate-100 placeholder:text-slate-500 font-mono-num focus:border-amber-400 focus:outline-none text-left"
            />
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={categoryInput}
              onChange={(e) => setCategoryInput(e.target.value)}
              placeholder="برچسب دلخواه (مثلاً: پادکست، مشتری دلاری...)"
              className="min-h-[40px] flex-1 rounded-xl border border-white/[0.1] bg-[#070A10] px-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={submitting || !urlInput.trim()}
              data-testid="add-channel-submit-btn"
              className="studio-btn-3d inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#F5A623] px-4 text-xs font-black text-slate-950 hover:bg-amber-400 disabled:opacity-45 whitespace-nowrap"
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{submitting ? 'در حال ثبت...' : 'افزودن'}</span>
            </button>
          </div>
          <p className="text-[11px] text-slate-400">
            با وارد کردن لینک یک ویدیو، هم خود ویدیو و هم کانالش به‌صورت خودکار ذخیره می‌شوند.
          </p>
        </form>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-500/35 bg-rose-950/30 p-2.5 text-xs text-rose-200">
            <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex-1 overflow-y-auto space-y-2 border-t border-white/[0.08] pt-3">
          {savedChannels.map((ch) => {
            const active = ch.id === activeChannelId;
            return (
              <div
                key={ch.id}
                className={`flex items-center justify-between gap-3 rounded-xl border p-3 transition-colors ${
                  active
                    ? 'border-amber-400/55 bg-amber-500/10'
                    : 'border-white/[0.08] bg-[#0F1520] hover:border-white/[0.16]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectChannel(ch);
                    onClose();
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-right"
                >
                  {ch.thumbnailUrl ? (
                    <img
                      src={ch.thumbnailUrl}
                      alt={ch.title}
                      referrerPolicy="no-referrer"
                      className="h-9 w-9 rounded-lg object-cover border border-white/[0.1] shrink-0"
                    />
                  ) : (
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-800 border border-white/[0.1] shrink-0">
                      <Tv className="h-4 w-4 text-amber-400" aria-hidden="true" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-extrabold text-slate-100 truncate">{ch.title}</div>
                    <div className="flex items-center gap-1.5 text-[10px] text-slate-400 truncate">
                      <span dir="ltr" className="font-mono-num">{ch.handle}</span>
                      <span>·</span>
                      <span>
                        <span className="font-mono-num">{ch.videoCount}</span> ویدیو
                      </span>
                      {ch.category && (
                        <>
                          <span>·</span>
                          <span className="truncate">{ch.category}</span>
                        </>
                      )}
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={syncingId === ch.id}
                    onClick={() => void handleSync(ch.id)}
                    aria-label={`به‌روزرسانی ویدیوهای ${ch.title}`}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.1] bg-slate-900/70 text-slate-300 hover:text-amber-300 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${syncingId === ch.id ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                  {savedChannels.length > 1 && (
                    <button
                      type="button"
                      onClick={() => void onDeleteChannel(ch.id)}
                      aria-label={`حذف کانال ${ch.title}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.1] bg-slate-900/70 text-slate-400 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
