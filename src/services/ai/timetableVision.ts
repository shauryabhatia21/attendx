import {
  getAI,
  getGenerativeModel,
  GoogleAIBackend,
  Schema,
  type InlineDataPart,
} from 'firebase/ai';
import { SUBJECT_COLORS } from '../../components/uiTypes';
import { logger } from '../../lib/logger';
import { validateSubjectInput, validateTimetableSlotInput } from '../../lib/validation';
import type { DayOfWeek } from '../../types/domain';
import { getFirebaseApp, getFirebaseAppCheckSiteKey } from '../firebase/config';

const SHARE_CODE_PREFIX = 'ATTENDX-TT:';

function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary);
}

function decodeUtf8Base64(encoded: string): string {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Encodes active subjects and weekly slots into a compact shareable code
 * (`ATTENDX-TT:...`) that batchmates can paste into Quick Text / Share Import.
 */
export function encodeTimetableShareCode(
  subjects: ReadonlyArray<{ name: string; code?: string; faculty?: string }>,
  slots: ReadonlyArray<{
    subjectId: string;
    dayOfWeek: DayOfWeek;
    startTime: string;
    endTime: string;
    room?: string;
    faculty?: string;
    active?: boolean;
  }>,
  subjectsWithIds?: ReadonlyArray<{ id: string; name: string; code?: string; faculty?: string }>
): string {
  const byId = new Map<string, { name: string; code?: string; faculty?: string }>();
  for (const s of subjectsWithIds ?? []) {
    byId.set(s.id, s);
  }

  const compactSubjects = subjects.map((s) => ({
    n: s.name,
    ...(s.code ? { c: s.code } : {}),
    ...(s.faculty ? { f: s.faculty } : {}),
  }));

  const compactSlots = slots
    .filter((slot) => slot.active !== false && byId.has(slot.subjectId))
    .map((slot) => {
      const sub = byId.get(slot.subjectId)!;
      return {
        s: sub.name,
        ...(sub.code ? { c: sub.code } : {}),
        d: slot.dayOfWeek,
        st: slot.startTime,
        en: slot.endTime,
        ...(slot.room ? { r: slot.room } : {}),
        ...(slot.faculty ? { f: slot.faculty } : {}),
      };
    });

  const payload = JSON.stringify({ v: 1, subjects: compactSubjects, slots: compactSlots });
  return `${SHARE_CODE_PREFIX}${encodeUtf8Base64(payload)}`;
}

export interface ExtractedSubject {
  name: string;
  code: string;
  faculty?: string;
  color: string;
}

export interface ExtractedClassSlot {
  subjectName: string;
  code: string;
  dayOfWeek: DayOfWeek;
  startTime: string;
  endTime: string;
  room?: string;
  faculty?: string;
}

export interface ExtractedTimetable {
  subjects: ExtractedSubject[];
  slots: ExtractedClassSlot[];
  warnings: string[];
  source: 'ai-vision' | 'text-parser';
}

export type TimetableExtractionOutcome =
  | { ok: true; data: ExtractedTimetable }
  | {
      ok: false;
      reason: 'invalid_file' | 'not_configured' | 'api_not_enabled' | 'empty' | 'error';
      message: string;
    };

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_DIM = 1360;
const FAST_RAW_IMAGE_BYTES = 450 * 1024;

let clientAppCheckBlocked = false;

const TIMETABLE_RESPONSE_SCHEMA = Schema.object({
  description: 'Structured college subjects and weekly class timetable slots extracted from image.',
  properties: {
    subjects: Schema.array({
      description: 'Unique subjects or courses visible in the timetable.',
      items: Schema.object({
        properties: {
          name: Schema.string({ description: 'Full subject name cleanly formatted.' }),
          code: Schema.string({ description: 'Course code like CS201 if visible, else empty string.' }),
          faculty: Schema.string({ description: 'Instructor name if visible, else empty string.' }),
        },
        optionalProperties: ['code', 'faculty'],
      }),
    }),
    slots: Schema.array({
      description: 'Individual weekly class slots visible on the timetable grid or list.',
      items: Schema.object({
        properties: {
          subjectName: Schema.string({ description: 'Matching subject name.' }),
          code: Schema.string({ description: 'Course code if visible.' }),
          dayOfWeek: Schema.integer({
            description: 'Day of week integer: 0=Sunday, 1=Monday, 2=Tuesday, 3=Wednesday, 4=Thursday, 5=Friday, 6=Saturday.',
            minimum: 0,
            maximum: 6,
          }),
          startTime: Schema.string({ description: '24-hour HH:MM start time, e.g. 09:00 or 14:30.' }),
          endTime: Schema.string({ description: '24-hour HH:MM end time, e.g. 10:00 or 15:30.' }),
          room: Schema.string({ description: 'Classroom or lab name if visible, else empty string.' }),
          faculty: Schema.string({ description: 'Teacher/faculty name if visible, else empty string.' }),
        },
        optionalProperties: ['code', 'room', 'faculty'],
      }),
    }),
  },
});

const TIMETABLE_VISION_PROMPT = [
  'Analyze this college class timetable photo or screenshot carefully.',
  'Extract EVERY scheduled class session across Monday (1) through Sunday (0).',
  'Rules:',
  '- Convert all times to strict 24-hour HH:MM format (e.g. 09:00, 14:15).',
  '- Map weekdays to dayOfWeek numbers: Monday=1, Tuesday=2, Wednesday=3, Thursday=4, Friday=5, Saturday=6, Sunday=0.',
  '- Expand merged multi-hour cells cleanly as startTime to endTime.',
  '- Skip lunch breaks, free periods, and holidays — include only actual classes/labs.',
  '- If a cell has subject abbreviations (like DS, OS, DBMS) alongside a legend/key in the image, use the full readable name in subjects and matching subjectName in slots.',
  '- Keep room/classroom (e.g. B-201, Lab-3) and faculty separate if shown.',
].join('\n');

function readModelOverride(): string {
  const env = import.meta.env as Record<string, string | boolean | undefined> | undefined;
  const val = env?.VITE_FIREBASE_AI_MODEL;
  return typeof val === 'string' && val.trim() ? val.trim() : '';
}

function getModelCandidates(): string[] {
  const override = readModelOverride();
  const base = [
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-3.5-flash-lite',
    'gemini-3.8-flash',
  ];
  return override ? [override, ...base.filter((m) => m !== override)] : base;
}

function isModelUnavailableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes('not found') ||
    msg.includes('404') ||
    msg.includes('503') ||
    msg.includes('500') ||
    msg.includes('429') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('temporarily unavailable') ||
    msg.includes('unsupported model') ||
    msg.includes('deprecated') ||
    msg.includes('shut down') ||
    msg.includes('no longer available') ||
    msg.includes('not supported for generatecontent')
  );
}

function sanitizeTimeHHMM(raw: string, fallback = ''): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return fallback;

  const ampmMatch = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/.exec(trimmed);
  if (ampmMatch) {
    let hour = Number(ampmMatch[1]);
    const min = Number(ampmMatch[2] ?? '0');
    const meridiem = ampmMatch[3];
    if (meridiem === 'pm' && hour < 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    if (hour >= 0 && hour <= 23 && min >= 0 && min <= 59) {
      return `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    }
  }

  const hhmmMatch = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(trimmed);
  if (hhmmMatch) {
    const hour = Number(hhmmMatch[1]);
    const min = Number(hhmmMatch[2]);
    if (hour >= 0 && hour <= 23 && min >= 0 && min <= 59) {
      return `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    }
  }

  const plainHour = /^(\d{1,2})$/.exec(trimmed);
  if (plainHour) {
    let hour = Number(plainHour[1]);
    // Standard college hours heuristic when AM/PM omitted (1-6 -> afternoon PM)
    if (hour >= 1 && hour <= 6) hour += 12;
    if (hour >= 7 && hour <= 22) {
      return `${String(hour).padStart(2, '0')}:00`;
    }
  }

  return fallback;
}

function addOneHour(startHHMM: string): string {
  const [hStr, mStr] = startHHMM.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isInteger(h) || !Number.isInteger(m)) return '10:00';
  const nextMin = Math.min(23 * 60 + 55, h * 60 + m + 60);
  return `${String(Math.floor(nextMin / 60)).padStart(2, '0')}:${String(nextMin % 60).padStart(2, '0')}`;
}

function normalizeDay(raw: unknown): DayOfWeek | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 6) {
    return raw as DayOfWeek;
  }
  const s = String(raw ?? '').trim().toLowerCase();
  if (/^[0-6]$/.test(s)) return Number(s) as DayOfWeek;
  if (/^mon/.test(s)) return 1;
  if (/^tue/.test(s)) return 2;
  if (/^wed/.test(s)) return 3;
  if (/^thu/.test(s)) return 4;
  if (/^fri/.test(s)) return 5;
  if (/^sat/.test(s)) return 6;
  if (/^sun/.test(s)) return 0;
  return null;
}

export function normalizeExtractedTimetable(
  raw: {
    subjects?: Array<{ name?: unknown; code?: unknown; faculty?: unknown }>;
    slots?: Array<{
      subjectName?: unknown;
      code?: unknown;
      dayOfWeek?: unknown;
      startTime?: unknown;
      endTime?: unknown;
      room?: unknown;
      faculty?: unknown;
    }>;
  },
  source: ExtractedTimetable['source']
): ExtractedTimetable {
  const warnings: string[] = [];
  const subjectMap = new Map<string, ExtractedSubject>();

  function registerSubject(
    rawName: string,
    rawCode = '',
    rawFaculty = ''
  ): ExtractedSubject | null {
    const cleanName = rawName.trim().slice(0, 80);
    if (!cleanName) return null;
    const key = cleanName.toLowerCase();
    const existing = subjectMap.get(key);
    if (existing) {
      if (!existing.code && rawCode.trim()) existing.code = rawCode.trim().slice(0, 20);
      if (!existing.faculty && rawFaculty.trim()) existing.faculty = rawFaculty.trim().slice(0, 60);
      return existing;
    }

    const color = SUBJECT_COLORS[subjectMap.size % SUBJECT_COLORS.length];
    const check = validateSubjectInput({
      name: cleanName,
      code: rawCode.trim().slice(0, 20),
      faculty: rawFaculty.trim().slice(0, 60),
      color,
      initialAttended: 0,
      initialTotal: 0,
    });
    if (!check.ok || !check.data) return null;

    const entry: ExtractedSubject = {
      name: check.data.name,
      code: check.data.code,
      ...(check.data.faculty ? { faculty: check.data.faculty } : {}),
      color: check.data.color,
    };
    subjectMap.set(key, entry);
    return entry;
  }

  for (const s of raw.subjects ?? []) {
    if (typeof s?.name === 'string') {
      registerSubject(
        s.name,
        typeof s.code === 'string' ? s.code : '',
        typeof s.faculty === 'string' ? s.faculty : ''
      );
    }
  }

  const slots: ExtractedClassSlot[] = [];
  const seenKeys = new Set<string>();

  for (const row of raw.slots ?? []) {
    const rawSubName = typeof row?.subjectName === 'string' ? row.subjectName.trim() : '';
    const day = normalizeDay(row?.dayOfWeek);
    const start = sanitizeTimeHHMM(String(row?.startTime ?? ''));
    let end = sanitizeTimeHHMM(String(row?.endTime ?? ''));

    if (!rawSubName || day === null || !start) continue;
    if (!end || end <= start) {
      end = addOneHour(start);
    }

    const slotCheck = validateTimetableSlotInput({
      subjectId: 'temp',
      dayOfWeek: day,
      startTime: start,
      endTime: end,
      room: typeof row?.room === 'string' ? row.room.trim().slice(0, 40) : '',
      faculty: typeof row?.faculty === 'string' ? row.faculty.trim().slice(0, 60) : '',
      active: true,
    });
    if (!slotCheck.ok || !slotCheck.data) {
      warnings.push(`Skipped invalid slot for "${rawSubName}" (${start}–${end}).`);
      continue;
    }

    const subject = registerSubject(
      rawSubName,
      typeof row?.code === 'string' ? row.code : '',
      slotCheck.data.faculty ?? ''
    );
    if (!subject) continue;

    const dedupeKey = `${day}|${slotCheck.data.startTime}|${slotCheck.data.endTime}|${subject.name.toLowerCase()}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    slots.push({
      subjectName: subject.name,
      code: subject.code,
      dayOfWeek: day,
      startTime: slotCheck.data.startTime,
      endTime: slotCheck.data.endTime,
      ...(slotCheck.data.room ? { room: slotCheck.data.room } : {}),
      ...(slotCheck.data.faculty || subject.faculty
        ? { faculty: slotCheck.data.faculty || subject.faculty }
        : {}),
    });
  }

  slots.sort((a, b) =>
    a.dayOfWeek !== b.dayOfWeek
      ? a.dayOfWeek - b.dayOfWeek
      : a.startTime.localeCompare(b.startTime)
  );

  return {
    subjects: Array.from(subjectMap.values()),
    slots,
    warnings,
    source,
  };
}

function readRawFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read uploaded image.'));
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

function normalizeImageMime(file: File): string {
  const raw = (file.type || '').trim().toLowerCase();
  if (raw === 'image/jpg') return 'image/jpeg';
  if (/^image\/(?:jpeg|png|webp|heic|heif)$/.test(raw)) return raw;
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.webp')) return 'image/webp';
  if (name.endsWith('.heic')) return 'image/heic';
  if (name.endsWith('.heif')) return 'image/heif';
  return 'image/jpeg';
}

export async function fileToInlineImagePart(file: File): Promise<InlineDataPart> {
  const dataUrl = await readRawFileAsDataUrl(file);
  const commaIdx = dataUrl.indexOf(',');
  const fallbackData = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const fallbackMime = normalizeImageMime(file);

  if (
    typeof Image === 'undefined' ||
    typeof document === 'undefined' ||
    (file.size <= FAST_RAW_IMAGE_BYTES &&
      /^image\/(?:jpeg|png|webp)$/i.test(fallbackMime))
  ) {
    return { inlineData: { data: fallbackData, mimeType: fallbackMime } };
  }

  try {
    const loadedImg = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      const timer = setTimeout(() => reject(new Error('Image decode timeout')), 2000);
      img.onload = () => {
        clearTimeout(timer);
        resolve(img);
      };
      img.onerror = () => {
        clearTimeout(timer);
        reject(new Error('Image decode failed'));
      };
      img.src = dataUrl;
    });

    const largest = Math.max(loadedImg.width, loadedImg.height);
    if (largest <= MAX_IMAGE_DIM && file.size <= FAST_RAW_IMAGE_BYTES) {
      return { inlineData: { data: fallbackData, mimeType: fallbackMime } };
    }

    const scale = largest > MAX_IMAGE_DIM ? MAX_IMAGE_DIM / largest : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(loadedImg.width * scale));
    canvas.height = Math.max(1, Math.round(loadedImg.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { inlineData: { data: fallbackData, mimeType: fallbackMime } };
    }

    ctx.drawImage(loadedImg, 0, 0, canvas.width, canvas.height);
    const outUrl = canvas.toDataURL('image/jpeg', 0.82);
    const outComma = outUrl.indexOf(',');
    return {
      inlineData: {
        data: outComma >= 0 ? outUrl.slice(outComma + 1) : fallbackData,
        mimeType: 'image/jpeg',
      },
    };
  } catch {
    return { inlineData: { data: fallbackData, mimeType: fallbackMime } };
  }
}

function stripJsonCodeFences(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

async function scanTimetableViaServerApi(
  imagePart: InlineDataPart,
  fetchFn: typeof fetch
): Promise<string> {
  const response = await fetchFn('/api/ai/scan-timetable', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      base64Data: imagePart.inlineData.data,
      mimeType: imagePart.inlineData.mimeType,
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    code?: string;
    error?: string;
    rawJsonText?: string;
    data?: unknown;
  };

  if (!response.ok || !payload.ok) {
    const serverMsg =
      payload.error || `Server photo scan returned HTTP ${response.status}.`;
    const isServerUnconfigured = payload.code === 'AI_PHOTO_NOT_CONFIGURED';
    const isSetupMissing =
      isServerUnconfigured ||
      payload.code === 'AI_API_NOT_ENABLED' ||
      response.status === 503;
    if (isSetupMissing) {
      throw Object.assign(new Error(serverMsg), {
        code: 'ai/api-not-enabled',
        serverNotConfigured: isServerUnconfigured,
      });
    }
    throw new Error(serverMsg);
  }

  if (typeof payload.rawJsonText === 'string' && payload.rawJsonText.trim()) {
    return payload.rawJsonText;
  }
  return JSON.stringify(payload.data ?? {});
}

export async function extractTimetableFromImage(
  file: File,
  deps?: {
    runVision?: (imagePart: InlineDataPart) => Promise<string>;
    fetchFn?: typeof fetch;
  }
): Promise<TimetableExtractionOutcome> {
  if (
    !file ||
    (!file.type.startsWith('image/') && !/\.(png|jpe?g|webp|heic|heif)$/i.test(file.name))
  ) {
    return {
      ok: false,
      reason: 'invalid_file',
      message: 'Please select a PNG, JPG, or WebP photo/screenshot of your timetable.',
    };
  }

  if (file.size > MAX_FILE_BYTES) {
    return {
      ok: false,
      reason: 'invalid_file',
      message: 'Image is larger than 20 MB. Please crop or upload a smaller screenshot.',
    };
  }

  try {
    const imagePart = await fileToInlineImagePart(file);
    let rawJsonText = '';

    if (deps?.runVision) {
      try {
        rawJsonText = await deps.runVision(imagePart);
      } catch (visionErr) {
        if (!deps.fetchFn) {
          throw visionErr;
        }
        rawJsonText = await scanTimetableViaServerApi(imagePart, deps.fetchFn);
      }
    } else {
      const fetchImpl = deps?.fetchFn ?? fetch;
      const app = getFirebaseApp();
      const preferServerFirst =
        !app || clientAppCheckBlocked || !getFirebaseAppCheckSiteKey();
      let clientErr: unknown = null;
      let serverErr: unknown = null;

      if (preferServerFirst) {
        try {
          rawJsonText = await scanTimetableViaServerApi(imagePart, fetchImpl);
        } catch (err) {
          serverErr = err;
        }
      }

      const serverUnconfigured = Boolean(
        (serverErr as { serverNotConfigured?: boolean } | null)?.serverNotConfigured
      );

      if (!rawJsonText && app && (!preferServerFirst || serverUnconfigured)) {
        const ai = getAI(app, { backend: new GoogleAIBackend() });
        const candidates = getModelCandidates();

        for (const modelName of candidates) {
          try {
            const model = getGenerativeModel(ai, {
              model: modelName,
              generationConfig: {
                responseMimeType: 'application/json',
                responseSchema: TIMETABLE_RESPONSE_SCHEMA,
                temperature: 0.1,
              },
            });
            const result = await model.generateContent([TIMETABLE_VISION_PROMPT, imagePart]);
            rawJsonText = result.response.text();
            clientErr = null;
            break;
          } catch (err) {
            clientErr = err;
            const errMsg = err instanceof Error ? err.message : String(err);
            if (/app check|app-check|appcheck/i.test(errMsg)) {
              clientAppCheckBlocked = true;
              break;
            }
            if (!isModelUnavailableError(err)) {
              break;
            }
          }
        }
      }

      if (!rawJsonText && !preferServerFirst) {
        try {
          rawJsonText = await scanTimetableViaServerApi(imagePart, fetchImpl);
        } catch (err) {
          serverErr = err;
        }
      }

      if (!rawJsonText) {
        const serverNotConfigured = Boolean(
          (serverErr as { serverNotConfigured?: boolean } | null)?.serverNotConfigured
        );
        if (serverNotConfigured && clientErr) {
          throw clientErr;
        }
        throw serverErr ?? clientErr ?? new Error('Photo scan is unavailable right now.');
      }
    }

    const parsed = JSON.parse(stripJsonCodeFences(rawJsonText)) as {
      subjects?: Array<{ name?: unknown; code?: unknown; faculty?: unknown }>;
      slots?: Array<{
        subjectName?: unknown;
        code?: unknown;
        dayOfWeek?: unknown;
        startTime?: unknown;
        endTime?: unknown;
        room?: unknown;
        faculty?: unknown;
      }>;
    };

    const normalized = normalizeExtractedTimetable(parsed, 'ai-vision');
    if (normalized.slots.length === 0 && normalized.subjects.length === 0) {
      return {
        ok: false,
        reason: 'empty',
        message:
          'AI could not spot clear timetable classes in that photo. Try a sharper crop or switch to Quick Text Import.',
      };
    }

    return { ok: true, data: normalized };
  } catch (err) {
    logger.warn('ai.timetable_vision.failed', { error: err });
    const msg = err instanceof Error ? err.message : String(err);
    const code = (err as { code?: string })?.code ?? '';

    if (/app check|app-check|appcheck/i.test(msg)) {
      return {
        ok: false,
        reason: 'api_not_enabled',
        message:
          'Photo scan is blocked by Firebase App Check (401). Add GEMINI_API_KEY in Vercel, or turn off App Check enforcement / register AttendX Web in Firebase Console -> App Check. Please use Text Import right below.',
      };
    }

    if (
      code.includes('api-not-enabled') ||
      /api-not-enabled|firebase ai|generative language api|permission_denied|not configured|ai_photo_not_configured|403/i.test(
        msg
      )
    ) {
      return {
        ok: false,
        reason: 'api_not_enabled',
        message:
          'Photo scan needs Firebase AI Logic enabled in Firebase Console (or GEMINI_API_KEY set on server). Please use Text Import right below.',
      };
    }

    return {
      ok: false,
      reason: 'error',
      message: msg || 'Could not analyze timetable image right now. Try Quick Text Import below.',
    };
  }
}

const DAY_TOKEN_MAP: ReadonlyArray<{ pattern: RegExp; days: DayOfWeek[] }> = [
  { pattern: /\bmon\s*[-–to]+\s*fri\b/i, days: [1, 2, 3, 4, 5] },
  { pattern: /\bmon\s*[-–to]+\s*sat\b/i, days: [1, 2, 3, 4, 5, 6] },
  { pattern: /\bmwf\b/i, days: [1, 3, 5] },
  { pattern: /\btt\b|\btth\b/i, days: [2, 4] },
  { pattern: /\b(?:mon(?:day)?|somvar)\b/i, days: [1] },
  { pattern: /\b(?:tue(?:s|sday)?|mangalvar)\b/i, days: [2] },
  { pattern: /\b(?:wed(?:s|nesday)?|budhvar)\b/i, days: [3] },
  { pattern: /\b(?:thu(?:r|rs|rsday)?|guruvar)\b/i, days: [4] },
  { pattern: /\b(?:fri(?:day)?|shukravar)\b/i, days: [5] },
  { pattern: /\b(?:sat(?:urday)?|shanivar)\b/i, days: [6] },
  { pattern: /\b(?:sun(?:day)?|ravivar)\b/i, days: [0] },
];

function extractDaysFromFragment(text: string): { days: DayOfWeek[]; cleaned: string } {
  const days = new Set<DayOfWeek>();
  let cleaned = text;
  for (const entry of DAY_TOKEN_MAP) {
    if (entry.pattern.test(cleaned)) {
      for (const d of entry.days) days.add(d);
      cleaned = cleaned.replace(new RegExp(entry.pattern.source, 'gi'), ' ');
    }
  }
  return { days: Array.from(days), cleaned: cleaned.replace(/\s+/g, ' ').trim() };
}

/**
 * Local zero-network parser for WhatsApp/portal timetable lines such as:
 * "Mon, Wed 09:00-10:00 Data Structures (B-201) - Dr. Mehta"
 * or sectioned day blocks starting with "Monday".
 */
export function parseTimetableText(rawText: string): TimetableExtractionOutcome {
  const trimmedRaw = rawText.trim();
  if (trimmedRaw.startsWith(SHARE_CODE_PREFIX)) {
    try {
      const jsonStr = decodeUtf8Base64(trimmedRaw.slice(SHARE_CODE_PREFIX.length).trim());
      const parsed = JSON.parse(jsonStr) as {
        v?: number;
        subjects?: Array<{ n?: string; c?: string; f?: string; name?: string; code?: string; faculty?: string }>;
        slots?: Array<{
          s?: string;
          c?: string;
          d?: unknown;
          st?: string;
          en?: string;
          r?: string;
          f?: string;
          subjectName?: string;
          code?: string;
          dayOfWeek?: unknown;
          startTime?: string;
          endTime?: string;
          room?: string;
          faculty?: string;
        }>;
      };
      const normalized = normalizeExtractedTimetable(
        {
          subjects: (parsed.subjects ?? []).map((s) => ({
            name: s.name ?? s.n,
            code: s.code ?? s.c,
            faculty: s.faculty ?? s.f,
          })),
          slots: (parsed.slots ?? []).map((slot) => ({
            subjectName: slot.subjectName ?? slot.s,
            code: slot.code ?? slot.c,
            dayOfWeek: slot.dayOfWeek ?? slot.d,
            startTime: slot.startTime ?? slot.st,
            endTime: slot.endTime ?? slot.en,
            room: slot.room ?? slot.r,
            faculty: slot.faculty ?? slot.f,
          })),
        },
        'text-parser'
      );
      if (normalized.slots.length > 0 || normalized.subjects.length > 0) {
        return { ok: true, data: normalized };
      }
    } catch {
      return {
        ok: false,
        reason: 'empty',
        message: 'That AttendX share code looks incomplete or corrupted. Ask your classmate to copy the full ATTENDX-TT:... code.',
      };
    }
  }

  const lines = rawText
    .split(/\r?\n|;/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return {
      ok: false,
      reason: 'empty',
      message: 'Paste at least one class line (e.g. "Mon, Wed 09:00-10:00 Data Structures (B-201)").',
    };
  }

  let contextDays: DayOfWeek[] = [1];
  const rawSlots: Array<{
    subjectName: string;
    code: string;
    dayOfWeek: DayOfWeek;
    startTime: string;
    endTime: string;
    room: string;
    faculty: string;
  }> = [];

  for (const originalLine of lines) {
    const timeRangeRe =
      /(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:-|–|to)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i;
    const singleTimeRe = /(\d{1,2}(?::\d{2})?\s*(?:am|pm))/i;

    const dayInfo = extractDaysFromFragment(originalLine);
    const hasTime = timeRangeRe.test(originalLine) || singleTimeRe.test(originalLine);

    if (dayInfo.days.length > 0 && !hasTime && dayInfo.cleaned.replace(/[:,]/g, '').trim().length <= 3) {
      contextDays = dayInfo.days;
      continue;
    }

    const activeDays = dayInfo.days.length > 0 ? dayInfo.days : contextDays;
    let body = dayInfo.cleaned;

    let start = '';
    let end = '';
    const rangeMatch = timeRangeRe.exec(body);
    if (rangeMatch) {
      start = sanitizeTimeHHMM(rangeMatch[1]);
      end = sanitizeTimeHHMM(rangeMatch[2]);
      body = body.replace(rangeMatch[0], ' ');
    } else {
      const singleMatch = singleTimeRe.exec(body);
      if (singleMatch) {
        start = sanitizeTimeHHMM(singleMatch[1]);
        end = start ? addOneHour(start) : '';
        body = body.replace(singleMatch[0], ' ');
      }
    }

    if (!start) continue;
    if (!end || end <= start) end = addOneHour(start);

    let room = '';
    let faculty = '';
    let code = '';

    // Extract code like [CS201]
    const codeMatch = /\[([A-Za-z]{2,6}\s*-?\d{2,4})\]/.exec(body);
    if (codeMatch) {
      code = codeMatch[1].replace(/\s+/g, '').toUpperCase();
      body = body.replace(codeMatch[0], ' ');
    }

    // Extract parenthesized room/faculty like (B-201) or (B-201, Dr. Mehta)
    const parenMatch = /\(([^)]+)\)/.exec(body);
    if (parenMatch) {
      const innerParts = parenMatch[1]
        .split(/[,|]/)
        .map((p) => p.trim())
        .filter(Boolean);
      for (const part of innerParts) {
        if (/^(?:dr\.?|prof\.?|mr\.?|ms\.?|mrs\.?)/i.test(part)) {
          faculty = faculty || part;
        } else {
          room = room || part;
        }
      }
      body = body.replace(parenMatch[0], ' ');
    }

    // Split optional pipe/dash metadata: "Data Structures | B-201 | Dr. Mehta"
    const segments = body
      .replace(/^[:,\-–|\s]+|[:,\-–|\s]+$/g, '')
      .split(/\s*[|]\s*|\s+-\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const subjectName = (segments[0] ?? '').replace(/^[,:\-.\s]+/, '').trim();
    if (
      !subjectName ||
      /^(?:(?:lunch|tea|short|midday)\s*(?:break|time|hour|period)?|break|recess|free(?:\s*period)?)$/i.test(
        subjectName
      )
    ) {
      continue;
    }

    for (const extra of segments.slice(1)) {
      if (/^(?:dr\.?|prof\.?|mr\.?|ms\.?|mrs\.?)/i.test(extra)) {
        faculty = faculty || extra;
      } else if (!room) {
        room = extra.replace(/^room\s+/i, '').trim();
      } else if (!faculty) {
        faculty = extra;
      }
    }

    for (const day of activeDays) {
      rawSlots.push({
        subjectName,
        code,
        dayOfWeek: day,
        startTime: start,
        endTime: end,
        room,
        faculty,
      });
    }
  }

  const normalized = normalizeExtractedTimetable({ slots: rawSlots }, 'text-parser');
  if (normalized.slots.length === 0) {
    return {
      ok: false,
      reason: 'empty',
      message:
        'Could not find a time & subject on those lines. Try formats like "Mon, Wed 09:00-10:00 Data Structures (B-201)".',
    };
  }

  return { ok: true, data: normalized };
}
