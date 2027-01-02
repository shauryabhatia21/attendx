import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { AttendXAiLogo } from './AttendXLogo';
import { useBottomSheetDrag } from '../hooks/useMotionPack';
import {
  answerStudentQuestion,
  fetchStudentDatabaseSnapshot,
  getInitialBotGreeting,
  summarizeCountsLine,
  type AssistantAction,
  type AssistantMetricChip,
  type RawDatabaseExport,
  type StudentDatabaseSnapshot,
} from '../services/chatbot/attendanceAssistant';
import type {
  AttendanceRecord,
  StudentProfile,
  Subject,
  TimetableSlot,
} from '../types/domain';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  metrics?: AssistantMetricChip[];
  suggestions?: string[];
  action?: AssistantAction;
  actionDone?: boolean;
  dbSourceLabel?: string;
  timestamp: string;
}

interface AiChatbotModalProps {
  open: boolean;
  onClose: () => void;
  uid: string;
  fetchDatabase: (uid: string) => Promise<RawDatabaseExport>;
  fallbackData: {
    profile: StudentProfile | null;
    subjects: Subject[];
    slots: TimetableSlot[];
    logs: AttendanceRecord[];
  };
  onExecuteAction?: (action: AssistantAction) => Promise<string>;
  clock?: () => Date;
}

function renderFormattedLine(line: string): ReactNode[] {
  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-bold text-[var(--text-primary)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function renderMessageText(text: string) {
  const lines = text.split('\n');
  return lines.map((line, idx) => (
    <p
      key={idx}
      className={idx === 0 ? 'leading-relaxed' : 'mt-1.5 leading-relaxed'}
    >
      {renderFormattedLine(line)}
    </p>
  ));
}

function metricToneClasses(tone: AssistantMetricChip['tone']): string {
  switch (tone) {
    case 'safe':
      return 'border-[var(--status-safe)]/25 bg-[var(--status-safe-soft)] text-[var(--status-safe)]';
    case 'warn':
      return 'border-[var(--status-warn)]/25 bg-[var(--status-warn-soft)] text-[var(--status-warn)]';
    case 'risk':
      return 'border-[var(--primary-border)] bg-[var(--primary-soft)] text-[var(--primary)]';
    default:
      return 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-primary)]';
  }
}

export function AiChatbotModal({
  open,
  onClose,
  uid,
  fetchDatabase,
  fallbackData,
  onExecuteAction,
  clock = () => new Date(),
}: AiChatbotModalProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [syncingDb, setSyncingDb] = useState(false);
  const [snapshot, setSnapshot] = useState<StudentDatabaseSnapshot | null>(null);
  const lastSubjectIdRef = useRef<string | undefined>(undefined);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const syncSnapshot = useCallback(async () => {
    setSyncingDb(true);
    try {
      const next = await fetchStudentDatabaseSnapshot({
        uid,
        fetchDatabase,
        fallback: fallbackData,
        now: clock(),
      });
      setSnapshot(next);
      return next;
    } finally {
      setSyncingDb(false);
    }
  }, [uid, fetchDatabase, fallbackData, clock]);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    void syncSnapshot().then((snap) => {
      if (cancelled) return;
      setMessages((prev) => {
        if (prev.length > 0) return prev;
        const greeting = getInitialBotGreeting(snap, clock());
        return [
          {
            id: 'welcome',
            role: 'assistant',
            text: greeting.text,
            metrics: greeting.metrics,
            suggestions: greeting.suggestions,
            dbSourceLabel: summarizeCountsLine(snap),
            timestamp: clock().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            }),
          },
        ];
      });
    });

    const focusTimer = setTimeout(() => inputRef.current?.focus(), 60);
    return () => {
      cancelled = true;
      clearTimeout(focusTimer);
    };
  }, [open, syncSnapshot, clock]);

  useEffect(() => {
    if (!open) return;
    scrollEndRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' });
  }, [messages, busy, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  async function askQuestion(rawQuestion: string) {
    const trimmed = rawQuestion.trim();
    if (!trimmed || busy) return;

    const now = clock();
    const userMsg: ChatMessage = {
      id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      text: trimmed,
      timestamp: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setBusy(true);

    try {
      // Fresh database fetch on every student question so attendance & timetable answers stay current
      const freshSnapshot = await syncSnapshot();
      const reply = answerStudentQuestion({
        question: trimmed,
        snapshot: freshSnapshot,
        now: clock(),
        lastSubjectId: lastSubjectIdRef.current,
      });

      if (reply.matchedSubjectId) {
        lastSubjectIdRef.current = reply.matchedSubjectId;
      }

      const botMsg: ChatMessage = {
        id: `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        text: reply.text,
        metrics: reply.metrics,
        suggestions: reply.suggestions,
        ...(reply.action ? { action: reply.action, actionDone: false } : {}),
        dbSourceLabel: summarizeCountsLine(freshSnapshot),
        timestamp: clock().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };

      setMessages((prev) => [...prev, botMsg]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'assistant',
          text: 'Could not read your latest attendance records cleanly. Please check your connection and try again.',
          suggestions: ['Overall attendance', "Today's timetable"],
          timestamp: clock().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  async function handleRunAction(messageId: string, action: AssistantAction) {
    if (!onExecuteAction || busy) return;
    setBusy(true);
    try {
      const confirmationText = await onExecuteAction(action);
      const freshSnapshot = await syncSnapshot();
      setMessages((prev) => [
        ...prev.map((m) => (m.id === messageId ? { ...m, actionDone: true } : m)),
        {
          id: `act_${Date.now()}`,
          role: 'assistant',
          text: confirmationText,
          suggestions: ['Overall attendance status', "Today's timetable"],
          dbSourceLabel: summarizeCountsLine(freshSnapshot),
          timestamp: clock().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `act_err_${Date.now()}`,
          role: 'assistant',
          text: err instanceof Error ? err.message : 'Unable to execute action right now.',
          timestamp: clock().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void askQuestion(input);
  }

  async function handleClearChat() {
    lastSubjectIdRef.current = undefined;
    const fresh = snapshot ?? (await syncSnapshot());
    const greeting = getInitialBotGreeting(fresh, clock());
    setMessages([
      {
        id: `welcome_${Date.now()}`,
        role: 'assistant',
        text: greeting.text,
        metrics: greeting.metrics,
        suggestions: greeting.suggestions,
        dbSourceLabel: summarizeCountsLine(fresh),
        timestamp: clock().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ]);
  }

  const { sheetStyle, handleProps } = useBottomSheetDrag(onClose);

  if (!open) return null;

  const dialogContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="AttendX AI Assistant"
      className="attendx-chatbot animate-backdrop-fade fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 backdrop-blur-xs sm:items-center sm:p-4"
    >
      <div
        style={sheetStyle}
        className="attendx-card ax-enter-sheet-spring flex h-[86dvh] max-h-[86dvh] min-h-0 w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl sm:h-[660px] sm:max-h-[90dvh] sm:rounded-3xl"
      >
        {/* Draggable Mobile Handle + Header */}
        <div
          {...handleProps}
          className="shrink-0 touch-none cursor-grab border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 pt-2 pb-3.5 active:cursor-grabbing sm:px-5 sm:py-4"
        >
          <div
            aria-hidden="true"
            className="mx-auto mb-2.5 h-1.5 w-10 rounded-full bg-[var(--border-strong)]/60 sm:hidden"
          />
          <div className="flex items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <div className="ax-ai-orb-breathe relative flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[var(--accent-deep)] to-[var(--primary)] text-white shadow-sm shadow-[var(--primary-glow)] sm:h-10 sm:w-10">
              <AttendXAiLogo size={24} className="sm:h-[26px] sm:w-[26px]" />
              <span
                aria-hidden="true"
                className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--bg-surface)] bg-[var(--status-safe)] sm:h-3 sm:w-3"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <h2 className="truncate text-base font-bold tracking-tight text-[var(--text-primary)] sm:text-lg">
                  AttendX AI
                </h2>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent-gold-soft)] px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-[var(--accent-gold)]">
                  <Sparkles className="ax-ai-sparkle-1 h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Live</span>
                </span>
              </div>
              <p className="truncate text-[11px] font-light text-[var(--text-secondary)] sm:text-xs">
                {snapshot
                  ? summarizeCountsLine(snapshot)
                  : 'Loading your attendance...'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void syncSnapshot()}
              disabled={syncingDb}
              aria-label="Refresh attendance data"
              title="Refresh"
              className="rounded-full p-2 text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${syncingDb ? 'animate-spin text-[var(--primary)]' : ''}`}
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              onClick={() => void handleClearChat()}
              aria-label="Clear chat"
              title="Reset conversation"
              className="rounded-full p-2 text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close AI assistant"
              className="rounded-full p-2 text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          </div>
        </div>

        {/* Message List */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-[var(--bg-canvas)]/55 p-4 sm:p-5">
          {messages.map((msg, index) => {
            const isUser = msg.role === 'user';
            const isLatestBot = !isUser && index === messages.length - 1 && !busy;

            return (
              <div
                key={msg.id}
                data-testid={`chat-msg-${msg.role}`}
                className={`flex flex-col ${
                  isUser ? 'ax-ai-bubble-user items-end' : 'ax-ai-bubble-bot items-start'
                }`}
              >
                <div
                  className={`max-w-[90%] rounded-2xl px-4 py-3 text-sm sm:max-w-[84%] ${
                    isUser
                      ? 'rounded-br-md bg-gradient-to-br from-[var(--accent-deep)] to-[var(--primary)] text-white shadow-sm shadow-[var(--primary-glow)]'
                      : 'rounded-bl-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  }`}
                >
                  <div className={isUser ? 'font-normal text-white' : 'font-normal text-[var(--text-primary)]'}>
                    {isUser ? <p className="leading-relaxed">{msg.text}</p> : renderMessageText(msg.text)}
                  </div>

                  {!isUser && msg.metrics && msg.metrics.length > 0 ? (
                    <div className="mt-3 flex flex-wrap gap-1.5 border-t border-[var(--border-subtle)] pt-2.5">
                      {msg.metrics.map((chip) => (
                        <span
                          key={`${chip.label}-${chip.value}`}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${metricToneClasses(chip.tone)}`}
                        >
                          <span className="opacity-80">{chip.label}:</span>
                          <strong className="tabular-nums font-bold">{chip.value}</strong>
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {!isUser && msg.action && onExecuteAction ? (
                    <div className="mt-3 border-t border-[var(--border-subtle)] pt-2.5">
                      <button
                        type="button"
                        disabled={busy || msg.actionDone}
                        onClick={() => void handleRunAction(msg.id, msg.action!)}
                        className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                          msg.actionDone
                            ? 'bg-[var(--status-safe-soft)] text-[var(--status-safe)]'
                            : 'attendx-pill-cta'
                        } disabled:opacity-65`}
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{msg.actionDone ? 'Done ✓' : msg.action.label}</span>
                      </button>
                    </div>
                  ) : null}

                  <div
                    className={`mt-2 flex items-center justify-between gap-3 text-[10px] font-light ${
                      isUser ? 'text-white/75' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {!isUser && msg.dbSourceLabel ? (
                      <span className="inline-flex items-center gap-1">
                        <Sparkles className="h-3 w-3" aria-hidden="true" />
                        <span>{msg.dbSourceLabel}</span>
                      </span>
                    ) : (
                      <span />
                    )}
                    <span className="tabular-nums">{msg.timestamp}</span>
                  </div>
                </div>

                {isLatestBot && msg.suggestions && msg.suggestions.length > 0 ? (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {msg.suggestions.map((suggestion) => (
                      <button
                        key={suggestion}
                        type="button"
                        onClick={() => void askQuestion(suggestion)}
                        className="ax-ai-prompt-pill rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:border-[var(--primary-border)] hover:bg-[var(--primary-soft)] hover:text-[var(--primary)]"
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}

          {busy ? (
            <div className="ax-ai-bubble-bot flex items-start">
              <div className="flex items-center gap-2.5 rounded-2xl rounded-bl-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-xs font-medium text-[var(--text-secondary)] shadow-xs">
                <span aria-hidden="true" className="inline-flex items-center gap-1">
                  <span className="ax-ai-thinking-dot-1 h-1.5 w-1.5 rounded-full bg-[var(--primary)]" />
                  <span className="ax-ai-thinking-dot-2 h-1.5 w-1.5 rounded-full bg-[var(--accent-gold)]" />
                  <span className="ax-ai-thinking-dot-3 h-1.5 w-1.5 rounded-full bg-[var(--primary)]" />
                </span>
                <span>Checking your attendance...</span>
              </div>
            </div>
          ) : null}

          <div ref={scrollEndRef} />
        </div>

        {/* Input Composer */}
        <form
          onSubmit={handleSubmit}
          className="flex shrink-0 items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 pt-3 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] sm:px-5 sm:py-3.5"
        >
          <label htmlFor="attendx-ai-input" className="sr-only">
            Ask AttendX AI
          </label>
          <input
            ref={inputRef}
            id="attendx-ai-input"
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={busy}
            placeholder="Type your question (bunks, timetable, stats)..."
            className="attendx-input min-w-0 flex-1 rounded-full px-4 py-2.5 text-sm font-normal"
          />
          <button
            type="submit"
            disabled={busy || !input.trim()}
            aria-label="Send message"
            className="attendx-ai-cta inline-flex h-10 w-10 shrink-0 items-center justify-center gap-1.5 px-0 text-xs font-bold disabled:opacity-45 sm:w-auto sm:px-4"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Ask</span>
          </button>
        </form>
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(dialogContent, document.body);
  }
  return dialogContent;
}
