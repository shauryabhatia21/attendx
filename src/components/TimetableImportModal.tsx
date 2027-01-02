import { useEffect, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  FileText,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  extractTimetableFromImage,
  parseTimetableText,
  type ExtractedClassSlot,
  type ExtractedSubject,
  type ExtractedTimetable,
} from '../services/ai/timetableVision';
import type { DayOfWeek, Subject } from '../types/domain';
import { DAY_OPTIONS } from './uiTypes';
import { useBottomSheetDrag } from '../hooks/useMotionPack';

export interface ImportedTimetableSelection {
  subjects: ExtractedSubject[];
  slots: ExtractedClassSlot[];
}

interface TimetableImportModalProps {
  open: boolean;
  onClose: () => void;
  existingSubjects?: Subject[];
  onImport: (selection: ImportedTimetableSelection) => Promise<void>;
  confirmLabel?: string;
}

const SAMPLE_SCHEDULE_TEXT = [
  'Mon, Wed, Fri 09:00-10:00 Data Structures [CS201] (B-201, Dr. Mehta)',
  'Mon, Thu 10:15-11:15 Operating Systems [CS301] (C-104)',
  'Tue, Fri 11:30 AM - 12:30 PM Mathematics (A-102)',
  'Tue 14:00-16:00 DBMS Lab (Lab-2)',
].join('\n');

export function TimetableImportModal({
  open,
  onClose,
  existingSubjects = [],
  onImport,
  confirmLabel,
}: TimetableImportModalProps) {
  const [mode, setMode] = useState<'photo' | 'text'>('photo');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [scheduleText, setScheduleText] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsAiSetup, setNeedsAiSetup] = useState(false);
  const [extracted, setExtracted] = useState<ExtractedTimetable | null>(null);
  const [editableSlots, setEditableSlots] = useState<
    Array<ExtractedClassSlot & { key: string; selected: boolean }>
  >([]);

  useEffect(() => {
    return () => {
      if (previewUrl && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !analyzing && !importing) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, analyzing, importing, onClose]);

  const { sheetStyle, handleProps } = useBottomSheetDrag(onClose, analyzing || importing);

  if (!open) return null;

  function applyExtractedResult(data: ExtractedTimetable) {
    setExtracted(data);
    setEditableSlots(
      data.slots.map((slot, idx) => ({
        ...slot,
        key: `imp_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        selected: true,
      }))
    );
  }

  async function runPhotoScan(file: File) {
    setAnalyzing(true);
    setErrorMsg(null);
    setNeedsAiSetup(false);
    try {
      const outcome = await extractTimetableFromImage(file);
      if (!outcome.ok) {
        setErrorMsg(outcome.message);
        setNeedsAiSetup(
          outcome.reason === 'api_not_enabled' || outcome.reason === 'not_configured'
        );
        return;
      }
      applyExtractedResult(outcome.data);
    } finally {
      setAnalyzing(false);
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (previewUrl && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(previewUrl);
    }
    setPreviewUrl(
      typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null
    );
    setSelectedFile(file);
    setExtracted(null);
    setEditableSlots([]);
    void runPhotoScan(file);
  }

  function handleParseText() {
    setErrorMsg(null);
    setNeedsAiSetup(false);
    const outcome = parseTimetableText(scheduleText);
    if (!outcome.ok) {
      setErrorMsg(outcome.message);
      return;
    }
    applyExtractedResult(outcome.data);
  }

  async function handleConfirmImport() {
    const chosenSlots = editableSlots
      .filter((s) => s.selected && s.subjectName.trim() && s.endTime > s.startTime)
      .map(({ key: _k, selected: _s, ...rest }) => rest);

    if (chosenSlots.length === 0) {
      setErrorMsg('Keep at least one valid class slot selected to import.');
      return;
    }

    const usedNames = new Set(chosenSlots.map((s) => s.subjectName.trim().toLowerCase()));
    const byName = new Map<string, ExtractedSubject>();
    for (const s of extracted?.subjects ?? []) {
      byName.set(s.name.trim().toLowerCase(), s);
    }

    const chosenSubjects: ExtractedSubject[] = Array.from(usedNames).map((nameKey) => {
      const found = byName.get(nameKey);
      const slotSample = chosenSlots.find((s) => s.subjectName.trim().toLowerCase() === nameKey)!;
      if (found) return found;
      return {
        name: slotSample.subjectName,
        code: slotSample.code,
        ...(slotSample.faculty ? { faculty: slotSample.faculty } : {}),
        color: '#D7193F',
      };
    });

    setImporting(true);
    setErrorMsg(null);
    try {
      await onImport({ subjects: chosenSubjects, slots: chosenSlots });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save imported classes.');
    } finally {
      setImporting(false);
    }
  }

  const existingNameSet = new Set(existingSubjects.map((s) => s.name.trim().toLowerCase()));
  const selectedCount = editableSlots.filter((s) => s.selected).length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Import Timetable with AI"
      className="animate-backdrop-fade fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 backdrop-blur-xs sm:items-center sm:p-4"
    >
      <div
        style={sheetStyle}
        className="attendx-card animate-sheet-in flex max-h-[90dvh] min-h-0 w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl"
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
          <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[var(--accent-deep)] to-[var(--primary)] text-white shadow-sm">
              <Camera className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="font-display text-lg font-extrabold text-[var(--text-primary)]">
                Smart Timetable Import
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Upload a timetable photo for AI scan or paste your weekly schedule text.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={analyzing || importing}
            aria-label="Close timetable import dialog"
            className="rounded-full p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
          </div>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:p-5">
          {/* Mode Tabs */}
          <div className="grid grid-cols-2 gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-1">
            <button
              type="button"
              onClick={() => {
                setMode('photo');
                setErrorMsg(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-full py-2 text-xs font-bold transition ${
                mode === 'photo'
                  ? 'bg-[var(--primary)] text-white shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Photo Scan (AI)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('text');
                setErrorMsg(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-full py-2 text-xs font-bold transition ${
                mode === 'text'
                  ? 'bg-[var(--primary)] text-white shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Text / Share Code</span>
            </button>
          </div>

          {errorMsg ? (
            <div
              role="alert"
              className="rounded-2xl border border-[var(--primary-border)] bg-[var(--bg-banner-tint)] p-3.5 text-xs text-[var(--text-primary)]"
            >
              <div className="flex items-start gap-2">
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--primary)]"
                  aria-hidden="true"
                />
                <div className="space-y-2">
                  <p className="font-bold text-[var(--primary)]">{errorMsg}</p>
                  {needsAiSetup ? (
                    <div className="space-y-2">
                      <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                        Admin setup: open{' '}
                        <span className="font-semibold text-[var(--text-primary)]">
                          Firebase Console → Build → AI Logic → Enable Gemini Developer API
                        </span>{' '}
                        (or add <code className="font-mono">GEMINI_API_KEY</code> in Vercel Env),
                        or import via text below right away:
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setMode('text');
                          if (!scheduleText.trim()) setScheduleText(SAMPLE_SCHEDULE_TEXT);
                        }}
                        className="rounded-full bg-[var(--bg-surface)] px-3 py-1 text-[11px] font-bold text-[var(--text-primary)] shadow-xs hover:bg-[var(--bg-subtle)]"
                      >
                        Use Text / Share Code Now →
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {mode === 'photo' ? (
            <div className="space-y-3">
              <label
                htmlFor="timetable-photo-upload"
                className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)]/45 px-4 py-6 text-center transition hover:border-[var(--primary-border)] hover:bg-[var(--bg-banner-tint)]/40"
              >
                {previewUrl ? (
                  <div className="relative aspect-video w-full max-w-xs overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xs">
                    <img
                      src={previewUrl}
                      alt="Uploaded timetable preview"
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-contain"
                    />
                    {analyzing ? (
                      <div
                        aria-hidden="true"
                        className="ax-ai-laser-grid pointer-events-none absolute inset-0 overflow-hidden bg-[var(--primary)]/8"
                      >
                        <div className="ax-flag-laser-travel absolute inset-0">
                          <div className="h-[3px] w-full bg-gradient-to-r from-transparent via-[var(--primary)] to-transparent shadow-[0_0_16px_var(--primary),0_4px_18px_var(--primary)]" />
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--primary-soft)] text-[var(--primary)]">
                    <Upload className="h-6 w-6" aria-hidden="true" />
                  </div>
                )}
                <div>
                  <p className="text-sm font-bold text-[var(--text-primary)]">
                    {selectedFile
                      ? `Selected: ${selectedFile.name}`
                      : 'Upload or snap your timetable photo'}
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    Supports screenshots, college PDFs converted to image, or camera photos
                  </p>
                </div>
                <input
                  id="timetable-photo-upload"
                  type="file"
                  accept="image/*"
                  onChange={handleFileChange}
                  className="sr-only"
                />
              </label>

              {analyzing ? (
                <div className="flex items-center justify-center gap-2 rounded-2xl bg-[var(--bg-gold-tint)] px-4 py-3 text-xs font-bold text-[var(--accent-gold)]">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>AI is reading subjects, days, timings &amp; rooms...</span>
                </div>
              ) : selectedFile && !extracted ? (
                <button
                  type="button"
                  onClick={() => void runPhotoScan(selectedFile)}
                  className="attendx-pill-cta flex w-full items-center justify-center gap-2 py-2.5 text-xs font-bold"
                >
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  <span>Retry AI Photo Scan</span>
                </button>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="timetable-quick-text"
                  className="text-xs font-bold text-[var(--text-primary)]"
                >
                  Paste schedule lines or classmate&apos;s ATTENDX-TT code
                </label>
                <button
                  type="button"
                  onClick={() => setScheduleText(SAMPLE_SCHEDULE_TEXT)}
                  className="rounded-full bg-[var(--accent-gold-soft)] px-3 py-1 text-[11px] font-bold text-[var(--accent-gold)]"
                >
                  Load Example
                </button>
              </div>
              <textarea
                id="timetable-quick-text"
                rows={4}
                value={scheduleText}
                onChange={(e) => setScheduleText(e.target.value)}
                placeholder={'Mon, Wed, Fri 09:00-10:00 Data Structures (B-201)\nTue, Thu 10:30-11:30 Operating Systems (Lab-2)'}
                className="attendx-input w-full rounded-2xl p-3 text-xs leading-relaxed"
              />
              <button
                type="button"
                onClick={handleParseText}
                disabled={!scheduleText.trim()}
                className="attendx-pill-cta inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Extract Classes</span>
              </button>
            </div>
          )}

          {/* Review Table */}
          {editableSlots.length > 0 ? (
            <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-extrabold text-[var(--text-primary)]">
                  Review Detected Classes ({selectedCount} selected)
                </h3>
                <span className="rounded-full bg-[var(--status-safe-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--status-safe)]">
                  {extracted?.source === 'ai-vision' ? 'Detected from Photo' : 'Ready to Add'}
                </span>
              </div>

              <div className="space-y-2.5">
                {editableSlots.map((slot) => {
                  const isExisting = existingNameSet.has(slot.subjectName.trim().toLowerCase());
                  return (
                    <div
                      key={slot.key}
                      className={`rounded-2xl border p-3 transition ${
                        slot.selected
                          ? 'border-[var(--border-strong)] bg-[var(--bg-surface)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)]/40 opacity-60'
                      }`}
                    >
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <label className="flex items-center gap-2 text-xs font-bold text-[var(--text-primary)]">
                          <input
                            type="checkbox"
                            checked={slot.selected}
                            onChange={(e) =>
                              setEditableSlots((prev) =>
                                prev.map((item) =>
                                  item.key === slot.key
                                    ? { ...item, selected: e.target.checked }
                                    : item
                                )
                              )
                            }
                            className="h-4 w-4 accent-[var(--primary)]"
                          />
                          <span>{slot.subjectName}</span>
                          {existingSubjects.length > 0 ? (
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                isExisting
                                  ? 'bg-[var(--status-safe-soft)] text-[var(--status-safe)]'
                                  : 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]'
                              }`}
                            >
                              {isExisting ? 'Existing' : 'New subject'}
                            </span>
                          ) : null}
                        </label>
                        <button
                          type="button"
                          aria-label={`Remove extracted ${slot.subjectName}`}
                          onClick={() =>
                            setEditableSlots((prev) => prev.filter((item) => item.key !== slot.key))
                          }
                          className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--primary-soft)] hover:text-[var(--primary)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-12">
                        <input
                          aria-label="Subject name"
                          type="text"
                          value={slot.subjectName}
                          onChange={(e) =>
                            setEditableSlots((prev) =>
                              prev.map((item) =>
                                item.key === slot.key
                                  ? { ...item, subjectName: e.target.value }
                                  : item
                              )
                            )
                          }
                          className="attendx-input col-span-2 rounded-xl px-2.5 py-1.5 text-xs sm:col-span-4"
                        />
                        <select
                          aria-label="Class day"
                          value={slot.dayOfWeek}
                          onChange={(e) =>
                            setEditableSlots((prev) =>
                              prev.map((item) =>
                                item.key === slot.key
                                  ? { ...item, dayOfWeek: Number(e.target.value) as DayOfWeek }
                                  : item
                              )
                            )
                          }
                          className="attendx-input rounded-xl px-2 py-1.5 text-xs sm:col-span-2"
                        >
                          {DAY_OPTIONS.map((d) => (
                            <option key={d.value} value={d.value}>
                              {d.short}
                            </option>
                          ))}
                        </select>
                        <input
                          aria-label="Start time"
                          type="time"
                          value={slot.startTime}
                          onChange={(e) =>
                            setEditableSlots((prev) =>
                              prev.map((item) =>
                                item.key === slot.key
                                  ? { ...item, startTime: e.target.value }
                                  : item
                              )
                            )
                          }
                          className="attendx-input tabular-nums rounded-xl px-2 py-1.5 text-xs sm:col-span-2"
                        />
                        <input
                          aria-label="End time"
                          type="time"
                          value={slot.endTime}
                          onChange={(e) =>
                            setEditableSlots((prev) =>
                              prev.map((item) =>
                                item.key === slot.key
                                  ? { ...item, endTime: e.target.value }
                                  : item
                              )
                            )
                          }
                          className="attendx-input tabular-nums rounded-xl px-2 py-1.5 text-xs sm:col-span-2"
                        />
                        <input
                          aria-label="Room"
                          type="text"
                          placeholder="Room"
                          value={slot.room ?? ''}
                          onChange={(e) =>
                            setEditableSlots((prev) =>
                              prev.map((item) =>
                                item.key === slot.key
                                  ? { ...item, room: e.target.value }
                                  : item
                              )
                            )
                          }
                          className="attendx-input rounded-xl px-2.5 py-1.5 text-xs sm:col-span-2"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>

        {/* Footer */}
        {editableSlots.length > 0 ? (
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 pt-3 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] sm:px-5 sm:pt-3.5">
            <button
              type="button"
              onClick={onClose}
              disabled={importing}
              className="rounded-full border border-[var(--border-subtle)] px-4 py-2 text-xs font-bold text-[var(--text-primary)]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmImport()}
              disabled={importing || selectedCount === 0}
              className="attendx-pill-cta inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {importing
                  ? 'Adding Classes...'
                  : confirmLabel || `Add ${selectedCount} Class${selectedCount === 1 ? '' : 'es'}`}
              </span>
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
