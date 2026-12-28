import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  OtpHttpError,
  applyCorsHeaders,
  handleOtpRouteError,
  readJsonBody,
  sendJsonResponse,
} from '../_lib/otpService.js';

const DEFAULT_GEMINI_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
] as const;

const PER_MODEL_TIMEOUT_MS = 14_000;
const MAX_BASE64_CHARS = 14_000_000;
const SUPPORTED_IMAGE_MIME_RE = /^image\/(?:jpeg|png|webp|heic|heif)$/i;

const SERVER_VISION_PROMPT = [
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

const TIMETABLE_JSON_SCHEMA = {
  type: 'OBJECT',
  properties: {
    subjects: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          code: { type: 'STRING' },
          faculty: { type: 'STRING' },
        },
        required: ['name'],
      },
    },
    slots: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          subjectName: { type: 'STRING' },
          code: { type: 'STRING' },
          dayOfWeek: { type: 'INTEGER' },
          startTime: { type: 'STRING' },
          endTime: { type: 'STRING' },
          room: { type: 'STRING' },
          faculty: { type: 'STRING' },
        },
        required: ['subjectName', 'dayOfWeek', 'startTime', 'endTime'],
      },
    },
  },
  required: ['subjects', 'slots'],
} as const;

export interface AiScanRouteDeps {
  fetchFn?: typeof fetch;
}

function resolveGeminiApiKey(env: Record<string, string | undefined>): string | undefined {
  return (
    env.GEMINI_API_KEY?.trim() ||
    env.GOOGLE_AI_API_KEY?.trim() ||
    env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ||
    undefined
  );
}

function resolveGeminiModels(env: Record<string, string | undefined>): string[] {
  const override = env.FIREBASE_AI_MODEL?.trim() || env.VITE_FIREBASE_AI_MODEL?.trim() || '';
  const base: string[] = [...DEFAULT_GEMINI_MODELS];
  return override ? [override, ...base.filter((model) => model !== override)] : base;
}

function normalizeImageMime(rawMime: unknown): string {
  const cleaned = String(rawMime ?? '').trim().toLowerCase();
  if (!cleaned || cleaned === 'image/jpg') return 'image/jpeg';
  return cleaned;
}

function stripBase64DataUrlPrefix(rawData: unknown): string {
  if (typeof rawData !== 'string') return '';
  const trimmed = rawData.trim();
  const commaIdx = trimmed.indexOf(',');
  if (trimmed.startsWith('data:') && commaIdx >= 0) {
    return trimmed.slice(commaIdx + 1).trim();
  }
  return trimmed;
}

function stripMarkdownJsonFences(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

function isModelFailoverCandidate(status: number, message: string): boolean {
  if (status === 404 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const lower = message.toLowerCase();
  return (
    lower.includes('not found') ||
    lower.includes('unsupported model') ||
    lower.includes('deprecated') ||
    lower.includes('shut down') ||
    lower.includes('no longer available') ||
    lower.includes('not supported for generatecontent') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('temporarily unavailable')
  );
}

export async function handleAiScanTimetableRequest(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
  envOverrides?: Record<string, string | undefined>,
  deps: AiScanRouteDeps = {}
): Promise<void> {
  applyCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const rawEnv = envOverrides ?? process.env;
  const apiKey = resolveGeminiApiKey(rawEnv);
  const models = resolveGeminiModels(rawEnv);

  if (req.method === 'GET') {
    sendJsonResponse(res, 200, {
      ok: Boolean(apiKey),
      configured: Boolean(apiKey),
      hasGeminiKey: Boolean(apiKey),
      models,
      missing: apiKey ? [] : ['GEMINI_API_KEY'],
    });
    return;
  }

  if (req.method !== 'POST') {
    sendJsonResponse(res, 405, {
      ok: false,
      code: 'METHOD_NOT_ALLOWED',
      error: 'Use POST with base64Data and mimeType to scan a timetable image.',
    });
    return;
  }

  try {
    if (!apiKey) {
      throw new OtpHttpError(
        503,
        'AI_PHOTO_NOT_CONFIGURED',
        'AI Photo scan needs Firebase AI Logic enabled in Firebase Console or GEMINI_API_KEY configured on the server.'
      );
    }

    const body = await readJsonBody<{
      base64Data?: unknown;
      mimeType?: unknown;
    }>(req);

    const base64Data = stripBase64DataUrlPrefix(body.base64Data);
    if (!base64Data) {
      throw new OtpHttpError(400, 'MISSING_IMAGE', 'Please attach a timetable photo to scan.');
    }
    if (base64Data.length > MAX_BASE64_CHARS) {
      throw new OtpHttpError(
        413,
        'IMAGE_TOO_LARGE',
        'Uploaded timetable photo is too large. Please crop or use a smaller image.'
      );
    }

    const mimeType = normalizeImageMime(body.mimeType);
    if (!SUPPORTED_IMAGE_MIME_RE.test(mimeType)) {
      throw new OtpHttpError(
        400,
        'UNSUPPORTED_MIME_TYPE',
        'Unsupported photo format. Upload a PNG, JPG, WebP, or HEIC image.'
      );
    }

    const fetchFn = deps.fetchFn ?? fetch;
    let lastErrorMessage = 'Gemini API request failed.';
    let sawRateLimit = false;

    for (const modelName of models) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        modelName
      )}:generateContent`;

      const generationConfig: Record<string, unknown> = {
        responseMimeType: 'application/json',
        responseSchema: TIMETABLE_JSON_SCHEMA,
        temperature: 0.1,
      };
      if (modelName.startsWith('gemini-2.5-flash')) {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      }

      const timeoutSignal =
        typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(PER_MODEL_TIMEOUT_MS)
          : undefined;

      let response: Response;
      try {
        response = await fetchFn(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          ...(timeoutSignal ? { signal: timeoutSignal } : {}),
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  { text: SERVER_VISION_PROMPT },
                  {
                    inlineData: {
                      mimeType,
                      data: base64Data,
                    },
                  },
                ],
              },
            ],
            generationConfig,
          }),
        });
      } catch (fetchErr) {
        lastErrorMessage =
          fetchErr instanceof Error ? fetchErr.message : 'Model request timed out.';
        continue;
      }

      const payload = (await response.json().catch(() => ({}))) as {
        error?: { message?: string; status?: string };
        candidates?: Array<{
          content?: {
            parts?: Array<{ text?: string }>;
          };
        }>;
      };

      if (!response.ok) {
        const apiMessage = payload.error?.message || `Gemini returned HTTP ${response.status}.`;
        lastErrorMessage = apiMessage;
        if (response.status === 429 || payload.error?.status === 'RESOURCE_EXHAUSTED') {
          sawRateLimit = true;
        }

        if (
          response.status === 401 ||
          response.status === 403 ||
          /api key|permission_denied|has not been used|disabled/i.test(apiMessage)
        ) {
          throw new OtpHttpError(
            503,
            'AI_API_NOT_ENABLED',
            'Generative Language API key or Firebase AI Logic is not enabled yet. Check Google AI Studio / Firebase Console or use Text Import.'
          );
        }

        if (isModelFailoverCandidate(response.status, apiMessage)) {
          continue;
        }
        throw new OtpHttpError(502, 'AI_UPSTREAM_ERROR', apiMessage);
      }

      const rawText = payload.candidates?.[0]?.content?.parts
        ?.map((part) => part.text ?? '')
        .join('')
        .trim();

      if (!rawText) {
        throw new OtpHttpError(
          422,
          'AI_EMPTY_RESPONSE',
          'AI could not spot classes in that image. Try a clearer crop or Text Import.'
        );
      }

      const cleanedText = stripMarkdownJsonFences(rawText);
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(cleanedText) as Record<string, unknown>;
      } catch {
        throw new OtpHttpError(
          422,
          'AI_INVALID_OUTPUT',
          'AI returned an incomplete timetable response. Please try a clearer photo or Text Import.'
        );
      }

      sendJsonResponse(res, 200, {
        ok: true,
        model: modelName,
        rawJsonText: cleanedText,
        data: parsed,
      });
      return;
    }

    if (sawRateLimit) {
      throw new OtpHttpError(
        429,
        'AI_RATE_LIMITED',
        'AI Photo scan quota is temporarily busy. Wait a moment and retry, or use Text Import.'
      );
    }

    throw new OtpHttpError(
      503,
      'AI_MODEL_UNAVAILABLE',
      `All Gemini vision models are temporarily busy (${lastErrorMessage}). Retry in a few seconds or use Text Import.`
    );
  } catch (error) {
    handleOtpRouteError(res, error);
  }
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
): Promise<void> {
  await handleAiScanTimetableRequest(req, res);
}
