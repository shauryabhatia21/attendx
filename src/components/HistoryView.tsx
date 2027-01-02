import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import { History, Search, X } from 'lucide-react';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { formatTime12h } from '../lib/timetable';
import type {
  AttendanceHistoryFilter,
  AttendanceHistoryPage,
} from '../services/firebase';
import type {
  AttendanceRecord,
  AttendanceStatus,
  Subject,
} from '../types/domain';
import { EmptyState } from './EmptyState';
import { SkeletonCard } from './SkeletonCard';

interface HistoryViewProps {
  open: boolean;
  onClose: () => void;
  uid: string;
  subjects: Subject[];
  fetchHistoryPage: (filter: AttendanceHistoryFilter) => Promise<AttendanceHistoryPage>;
  onUpdateLogStatus: (
    log: AttendanceRecord,
    nextStatus: AttendanceStatus | null
  ) => Promise<void>;
  onNotifyError: (message: string) => void;
}

export function HistoryView({
  open,
  onClose,
  uid,
  subjects,
  fetchHistoryPage,
  onUpdateLogStatus,
  onNotifyError,
}: HistoryViewProps) {
  const [subjectFilter, setSubjectFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | AttendanceStatus>('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const debouncedSearch = useDebouncedValue(searchInput, 300);

  const [items, setItems] = useState<AttendanceRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(
    null
  );
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyLogId, setBusyLogId] = useState<string | null>(null);

  const requestSeqRef = useRef(0);

  const loadInitialPage = useCallback(async () => {
    if (!open || !uid) return;
    const seq = ++requestSeqRef.current;
    setLoading(true);
    try {
      const page = await fetchHistoryPage({
        uid,
        pageSize: 20,
        ...(subjectFilter ? { subjectId: subjectFilter } : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(fromDate ? { fromDate } : {}),
        ...(toDate ? { toDate } : {}),
      });
      if (seq !== requestSeqRef.current) return;
      setItems(page.items);
      setNextCursor(page.nextCursor);
      setHasMore(page.hasMore);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      onNotifyError(
        err instanceof Error ? err.message : 'Unable to load attendance history.'
      );
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [open, uid, subjectFilter, statusFilter, fromDate, toDate, fetchHistoryPage, onNotifyError]);

  useEffect(() => {
    void loadInitialPage();
  }, [loadInitialPage]);

  async function handleLoadMore() {
    if (!hasMore || !nextCursor || loadingMore) return;
    const seq = requestSeqRef.current;
    setLoadingMore(true);
    try {
      const page = await fetchHistoryPage({
        uid,
        pageSize: 20,
        cursor: nextCursor,
        ...(subjectFilter ? { subjectId: subjectFilter } : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(fromDate ? { fromDate } : {}),
        ...(toDate ? { toDate } : {}),
      });
      if (seq !== requestSeqRef.current) return;
      setItems((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        const merged = [...prev];
        for (const row of page.items) {
          if (!seen.has(row.id)) merged.push(row);
        }
        return merged;
      });
      setNextCursor(page.nextCursor);
      setHasMore(page.hasMore);
    } catch (err) {
      onNotifyError(
        err instanceof Error ? err.message : 'Unable to load more attendance records.'
      );
    } finally {
      setLoadingMore(false);
    }
  }

  async function handleInlineStatusChange(
    log: AttendanceRecord,
    nextStatus: AttendanceStatus | null
  ) {
    if (log.status === nextStatus) return;
    const previousItems = items;
    setBusyLogId(log.id);

    if (nextStatus === null) {
      setItems((prev) => prev.filter((item) => item.id !== log.id));
    } else {
      setItems((prev) =>
        prev.map((item) => (item.id === log.id ? { ...item, status: nextStatus } : item))
      );
    }

    try {
      await onUpdateLogStatus(log, nextStatus);
    } catch {
      setItems(previousItems);
    } finally {
      setBusyLogId(null);
    }
  }

  const visibleItems = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (log) =>
        log.subjectName.toLowerCase().includes(q) ||
        log.date.includes(q) ||
        log.status.toLowerCase().includes(q) ||
        formatTime12h(log.startTime).toLowerCase().includes(q)
    );
  }, [items, debouncedSearch]);

  if (!open) return null;

  const dialogContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Attendance History"
      className="animate-backdrop-fade fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 backdrop-blur-xs sm:items-center sm:p-4"
    >
      <div className="attendx-card ax-enter-sheet-spring flex h-[90dvh] min-h-0 w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl sm:h-[82dvh] sm:rounded-3xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="flex items-center gap-2.5">
            <History className="ax-micro-tag h-5 w-5 text-[var(--primary)]" aria-hidden="true" />
            <div>
              <h2 className="font-display text-lg font-extrabold text-[var(--text-primary)]">
                Attendance History
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Search, filter, and correct past attendance logs.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close attendance history"
            className="ax-micro-close-spin rounded-full p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Filters */}
        <div className="grid shrink-0 grid-cols-1 gap-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]/55 p-3.5 sm:grid-cols-2 sm:p-4 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <label htmlFor="hist-search" className="sr-only">
              Search Loaded Logs
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--text-secondary)]"
                aria-hidden="true"
              />
              <input
                id="hist-search"
                type="search"
                placeholder="Search subject, date, status..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="attendx-input w-full rounded-xl py-2 pr-3 pl-9 text-xs"
              />
            </div>
          </div>

          <select
            aria-label="Filter by subject"
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            className="attendx-input rounded-xl px-3 py-2 text-xs"
          >
            <option value="">All subjects</option>
            {subjects.map((sub) => (
              <option key={sub.id} value={sub.id}>
                {sub.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as '' | AttendanceStatus)}
            className="attendx-input rounded-xl px-3 py-2 text-xs"
          >
            <option value="">All statuses</option>
            <option value="attended">Present</option>
            <option value="absent">Absent</option>
            <option value="cancelled">Cancelled</option>
          </select>

          <div className="grid grid-cols-2 gap-1.5">
            <input
              aria-label="From date"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="attendx-input tabular-nums rounded-xl px-2 py-2 text-[11px]"
            />
            <input
              aria-label="To date"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="attendx-input tabular-nums rounded-xl px-2 py-2 text-[11px]"
            />
          </div>
        </div>

        {/* Scrollable History Rows */}
        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3.5 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] sm:p-5">
          {loading ? (
            <SkeletonCard variant="history" count={4} />
          ) : visibleItems.length === 0 ? (
            <EmptyState
              compact
              title="No attendance records found"
              description="Try clearing filters or mark classes from your Dashboard."
            />
          ) : (
            <>
              {visibleItems.map((log, rowIdx) => (
                <div
                  key={log.id}
                  data-testid={`history-row-${log.id}`}
                  style={{ animationDelay: `${Math.min(rowIdx, 10) * 28}ms` }}
                  className="ax-micro-row ax-hover-lift flex flex-col justify-between gap-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/40 p-3.5 sm:flex-row sm:items-center"
                >
                  <div>
                    <p className="font-display text-sm font-bold text-[var(--text-primary)]">
                      {log.subjectName}
                    </p>
                    <p className="tabular-nums text-xs text-[var(--text-secondary)]">
                      {log.date} • {formatTime12h(log.startTime)} – {formatTime12h(log.endTime)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'attended', label: 'Present' },
                        { id: 'absent', label: 'Absent' },
                        { id: 'cancelled', label: 'Cancelled' },
                      ] as const
                    ).map((st) => {
                      const active = log.status === st.id;
                      return (
                        <button
                          key={st.id}
                          type="button"
                          disabled={busyLogId === log.id}
                          onClick={() => void handleInlineStatusChange(log, st.id)}
                          aria-pressed={active}
                          className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                            active
                              ? 'bg-[var(--primary)] text-white'
                              : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {st.label}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      disabled={busyLogId === log.id}
                      onClick={() => void handleInlineStatusChange(log, null)}
                      className="rounded-full bg-[var(--bg-surface)] px-3 py-1 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--primary)]"
                    >
                      Clear
                    </button>
                  </div>
                </div>
              ))}

              {hasMore ? (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    onClick={() => void handleLoadMore()}
                    disabled={loadingMore}
                    className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-6 py-2 text-xs font-bold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-60"
                  >
                    {loadingMore ? 'Loading more...' : 'Load more'}
                  </button>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(dialogContent, document.body);
  }
  return dialogContent;
}
