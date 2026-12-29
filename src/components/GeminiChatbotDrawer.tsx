import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Send,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  ChatMessage,
  ChatRepairActionId,
  StudioLogEntry,
} from '../shared/types';

export interface PendingDiagnosticChatRequest {
  id: string;
  prompt: string;
  logs: StudioLogEntry[];
}

interface GeminiChatbotDrawerProps {
  contextSummary: string;
  open: boolean;
  onClose: () => void;
  pendingDiagnosticRequest?: PendingDiagnosticChatRequest | null;
  onClearPendingDiagnostic?: () => void;
  onExecuteRepairAction?: (actionId: ChatRepairActionId) => Promise<string | void>;
}

const QUICK_PROMPTS = [
  'لاگ‌ها و خطاهای اخیر را بررسی کن',
  'الان دقیقاً چیکار کنم؟',
  '۳ تیتر قلاب +100K بنویس',
];

const CHAT_STORAGE_KEY = 'soheil_studio_chat_history_v1';

const WELCOME_MESSAGE: ChatMessage = {
  id: 'welcome',
  role: 'assistant',
  text: 'سلام! من دستیار هوشمند و مهندس عیب‌یاب استودیوی سهیل اقتصادی هستم. تمام گفتگوهای ما در حافظه دائمی ذخیره می‌شود تا بعد از رفرش یا بستن اپ هیچ نکته‌ای فراموش نشود.',
  timestamp: new Date().toISOString(),
};

function readLocalChatHistory(): ChatMessage[] {
  try {
    const raw = window.localStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return [WELCOME_MESSAGE];
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed
        .filter((m): m is ChatMessage =>
          Boolean(m && typeof m === 'object' && 'id' in m && 'text' in m && 'role' in m)
        )
        .slice(-120);
    }
  } catch {
    // ignore corrupted localStorage
  }
  return [WELCOME_MESSAGE];
}

function mergeChatHistories(localList: ChatMessage[], remoteList: ChatMessage[]): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const m of [...remoteList, ...localList]) {
    if (!m?.id || !m?.text) continue;
    if (m.id === 'welcome' && (remoteList.length > 1 || localList.length > 1)) continue;
    byId.set(m.id, m);
  }
  const merged = Array.from(byId.values()).sort((a, b) =>
    String(a.timestamp || '').localeCompare(String(b.timestamp || ''))
  );
  return merged.length > 0 ? merged.slice(-120) : [WELCOME_MESSAGE];
}

export const GeminiChatbotDrawer: React.FC<GeminiChatbotDrawerProps> = ({
  contextSummary,
  open,
  onClose,
  pendingDiagnosticRequest,
  onClearPendingDiagnostic,
  onExecuteRepairAction,
}) => {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [executingActionId, setExecutingActionId] = useState<string | null>(null);
  const [copiedReportId, setCopiedReportId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [memorySynced, setMemorySynced] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>(() => readLocalChatHistory());

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const lastHandledReqIdRef = useRef<string | null>(null);
  const messagesRef = useRef<ChatMessage[]>(messages);
  const hydratedServerRef = useRef(false);
  messagesRef.current = messages;

  // Hydrate persistent memory from server once on mount & merge with localStorage
  useEffect(() => {
    let cancelled = false;
    fetch('/api/chat/history')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { messages?: ChatMessage[] } | null) => {
        if (cancelled) return;
        hydratedServerRef.current = true;
        if (data?.messages && Array.isArray(data.messages) && data.messages.length > 0) {
          setMessages((prev) => {
            const merged = mergeChatHistories(prev, data.messages!);
            try {
              window.localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(merged));
            } catch {
              // ignore storage quota errors
            }
            return merged;
          });
          setMemorySynced(true);
        } else {
          setMemorySynced(true);
        }
      })
      .catch(() => {
        hydratedServerRef.current = true;
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist every conversation update immediately to localStorage and server DB
  useEffect(() => {
    try {
      window.localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages.slice(-120)));
    } catch {
      // ignore quota error
    }
    if (!hydratedServerRef.current) return;
    const timer = window.setTimeout(() => {
      fetch('/api/chat/history', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: messages.slice(-120) }),
      })
        .then(() => setMemorySynced(true))
        .catch(() => {
          // localStorage still preserves history offline
        });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [messages]);

  const handleClearChatHistory = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      window.setTimeout(() => setConfirmClear(false), 3500);
      return;
    }
    setConfirmClear(false);
    const reset = [{ ...WELCOME_MESSAGE, timestamp: new Date().toISOString() }];
    setMessages(reset);
    try {
      window.localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(reset));
    } catch {
      // ignore
    }
    void fetch('/api/chat/history', { method: 'DELETE' }).catch(() => {});
  };

  useEffect(() => {
    if (open) {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const sendMessage = useCallback(
    async (textOverride?: string, attachedLogs: StudioLogEntry[] = []) => {
      const content = (textOverride ?? input).trim();
      if (!content || sending) return;

      const userMsg: ChatMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        text:
          attachedLogs.length > 0
            ? `${content}\n\n(${attachedLogs.length} لاگ انتخاب‌شده ضمیمه شد)`
            : content,
        timestamp: new Date().toISOString(),
        attachedLogIds: attachedLogs.map((l) => l.id),
      };

      const nextHistory = [...messagesRef.current, userMsg];
      setMessages(nextHistory);
      if (!textOverride) setInput('');
      setSending(true);

      try {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: nextHistory,
            contextSummary,
            attachedLogs,
          }),
        });
        const data = await res.json();
        if (res.ok && data.reply) {
          setMessages((prev) => [
            ...prev,
            {
              id: `a-${Date.now()}`,
              role: 'assistant',
              text: data.reply as string,
              timestamp: new Date().toISOString(),
              repairActions: Array.isArray(data.repairActions) ? data.repairActions : undefined,
              escalationReport:
                typeof data.escalationReport === 'string' ? data.escalationReport : undefined,
            },
          ]);
        } else {
          setMessages((prev) => [
            ...prev,
            {
              id: `err-${Date.now()}`,
              role: 'assistant',
              isError: true,
              text: data.error || 'پاسخی از جیمینای دریافت نشد. لطفاً دوباره امتحان کنید.',
              timestamp: new Date().toISOString(),
              repairActions: [
                {
                  id: 'scan_diagnostics',
                  label: 'اسکن کامل سلامت سیستم',
                  variant: 'primary',
                },
                {
                  id: 'switch_to_logs_tab',
                  label: 'مشاهده صفحه لاگ زنده',
                  variant: 'secondary',
                },
              ],
            },
          ]);
        }
      } catch {
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: 'assistant',
            isError: true,
            text: 'در برقراری ارتباط با دستیار جیمینای خطای شبکه رخ داد.',
            timestamp: new Date().toISOString(),
            repairActions: [
              {
                id: 'scan_diagnostics',
                label: 'اسکن کامل سلامت سیستم',
                variant: 'primary',
              },
            ],
          },
        ]);
      } finally {
        setSending(false);
      }
    },
    [contextSummary, input, sending]
  );

  // Trigger incoming log inspection automatically when drawer opens with pending logs
  useEffect(() => {
    if (
      open &&
      pendingDiagnosticRequest &&
      pendingDiagnosticRequest.id !== lastHandledReqIdRef.current &&
      !sending
    ) {
      lastHandledReqIdRef.current = pendingDiagnosticRequest.id;
      const req = pendingDiagnosticRequest;
      onClearPendingDiagnostic?.();
      void sendMessage(req.prompt, req.logs);
    }
  }, [open, pendingDiagnosticRequest, onClearPendingDiagnostic, sendMessage, sending]);

  const handleRunAction = async (actionId: ChatRepairActionId, label: string) => {
    if (!onExecuteRepairAction || executingActionId) return;
    setExecutingActionId(actionId);
    try {
      const outcome = await onExecuteRepairAction(actionId);
      setMessages((prev) => [
        ...prev,
        {
          id: `act-${Date.now()}`,
          role: 'assistant',
          text: outcome ? `نتیجه «${label}»:\n${outcome}` : `اقدام «${label}» با موفقیت انجام شد.`,
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `act-err-${Date.now()}`,
          role: 'assistant',
          isError: true,
          text:
            err instanceof Error
              ? `خطا در اجرای «${label}»: ${err.message}`
              : `اجرای «${label}» ناموفق بود.`,
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setExecutingActionId(null);
    }
  };

  const handleCopyReport = (msgId: string, report: string) => {
    void navigator.clipboard?.writeText(report);
    setCopiedReportId(msgId);
    setTimeout(() => setCopiedReportId(null), 2000);
  };

  if (!open) return null;

  return (
    <div className="fixed bottom-16 md:bottom-4 left-3 sm:left-4 z-50">
      <aside
        data-testid="chatbot-drawer"
        aria-label="دستیار هوش مصنوعی کلیپر سهیل اقتصادی"
        className="flex h-[min(520px,calc(100vh-6rem))] w-[min(395px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border border-slate-700 bg-[#131720] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-[#0B0D12] px-3.5 py-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-amber-400 shrink-0" aria-hidden="true" />
              <span className="text-xs font-extrabold text-slate-100 truncate">
                مشاور و عیب‌یاب هوشمند
              </span>
            </div>
            <div
              data-testid="chat-memory-status"
              className="text-[10px] text-emerald-300/90 mt-0.5 truncate"
            >
              {memorySynced
                ? `حافظه دائمی فعال (${messages.filter((m) => m.id !== 'welcome').length} پیام ذخیره‌شده)`
                : 'ذخیره‌سازی خودکار روی مرورگر و سرور'}
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              data-testid="clear-chat-history-btn"
              onClick={handleClearChatHistory}
              aria-label="پاک‌سازی تاریخچه گفتگو"
              className={`min-h-[30px] inline-flex items-center gap-1 rounded-md px-2 text-[10px] font-bold transition-colors ${
                confirmClear
                  ? 'bg-rose-500 text-white'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-rose-300'
              }`}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              {confirmClear && <span>تایید پاک‌سازی</span>}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="بستن دستیار"
              className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Messages */}
        <div className="flex-1 space-y-3 overflow-y-auto p-3.5">
          {messages.map((m) => (
            <div key={m.id} className="space-y-2">
              <div
                data-testid={`chat-message-${m.role}`}
                className={`max-w-[92%] rounded-xl px-3 py-2.5 text-xs leading-relaxed whitespace-pre-line ${
                  m.role === 'user'
                    ? 'mr-auto bg-amber-500 text-slate-950 font-semibold'
                    : m.isError
                      ? 'ml-auto border border-rose-500/45 bg-rose-950/30 text-rose-200'
                      : 'ml-auto border border-slate-800 bg-[#0B0D12] text-slate-200'
                }`}
              >
                {m.isError && (
                  <div className="mb-1 flex items-center gap-1 font-bold text-rose-300">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>خطای موقت</span>
                  </div>
                )}
                {m.text}
              </div>

              {/* Executable Auto-Repair Buttons */}
              {m.role === 'assistant' && m.repairActions && m.repairActions.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pr-1">
                  {m.repairActions.map((act) => (
                    <button
                      key={act.id}
                      type="button"
                      disabled={Boolean(executingActionId)}
                      onClick={() => void handleRunAction(act.id, act.label)}
                      className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg border px-2.5 text-[11px] font-bold transition-colors disabled:opacity-45 ${
                        act.variant === 'primary'
                          ? 'border-amber-400/60 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                          : act.variant === 'warning'
                            ? 'border-emerald-500/45 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500'
                      }`}
                    >
                      <Wrench className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>
                        {executingActionId === act.id ? 'در حال اجرا...' : act.label}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {/* Copyable AI Studio Bug Report Card (collapsed by default to keep UI clean) */}
              {m.role === 'assistant' && m.escalationReport && (
                <details
                  data-testid="ai-studio-escalation-card"
                  className="rounded-xl border border-amber-500/30 bg-[#090C12] p-2.5"
                >
                  <summary className="cursor-pointer flex items-center justify-between gap-2 text-[11px] font-bold text-amber-300 list-none">
                    <span>جزئیات فنی (آماده کپی برای عیب‌یابی)</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        handleCopyReport(m.id, m.escalationReport!);
                      }}
                      className="inline-flex min-h-[26px] items-center gap-1 rounded-md bg-amber-500 px-2 text-[10px] font-extrabold text-slate-950 hover:bg-amber-400"
                    >
                      {copiedReportId === m.id ? (
                        <>
                          <Check className="h-3 w-3" aria-hidden="true" />
                          <span>کپی شد</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" aria-hidden="true" />
                          <span>کپی</span>
                        </>
                      )}
                    </button>
                  </summary>
                  <pre className="mt-2 max-h-28 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-800 bg-black/50 p-2 text-[10px] text-slate-300 leading-relaxed">
                    {m.escalationReport}
                  </pre>
                </details>
              )}
            </div>
          ))}

          {sending && (
            <div className="ml-auto max-w-[80%] rounded-xl border border-slate-800 bg-[#0B0D12] px-3 py-2 text-xs text-amber-300">
              در حال بررسی لاگ‌ها و تنظیم پاسخ...
            </div>
          )}
          <div ref={listEndRef} />
        </div>

        {/* Quick Prompt Chips */}
        <div className="flex flex-wrap gap-1.5 border-t border-slate-800/80 px-3 py-2 bg-[#0F131A]">
          {QUICK_PROMPTS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => void sendMessage(q)}
              disabled={sending}
              className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[10px] font-semibold text-slate-300 hover:border-amber-500/50 hover:text-amber-300"
            >
              {q}
            </button>
          ))}
        </div>

        {/* Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage();
          }}
          className="flex items-center gap-2 border-t border-slate-800 bg-[#0B0D12] p-2.5"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="سوال یا مشکل را بنویسید..."
            aria-label="پیام به دستیار جیمینای"
            className="min-h-[38px] flex-1 rounded-lg border border-slate-700 bg-[#131720] px-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            aria-label="ارسال پیام"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-45"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>
      </aside>
    </div>
  );
};
