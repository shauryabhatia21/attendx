import { describe, expect, it, vi } from 'vitest';
import {
  encodeTimetableShareCode,
  extractTimetableFromImage,
  normalizeExtractedTimetable,
  parseTimetableText,
} from '../../src/services/ai/timetableVision';

describe('normalizeExtractedTimetable', () => {
  it('deduplicates subjects, normalizes day/time values, and skips duplicate slots', () => {
    const out = normalizeExtractedTimetable(
      {
        subjects: [
          { name: 'Data Structures', code: 'CS201', faculty: 'Dr. Mehta' },
          { name: 'data structures', code: 'CS201' },
        ],
        slots: [
          {
            subjectName: 'Data Structures',
            dayOfWeek: 1,
            startTime: '9:00 am',
            endTime: '10:00 am',
            room: 'B-201',
          },
          {
            subjectName: 'Data Structures',
            dayOfWeek: 1,
            startTime: '09:00',
            endTime: '10:00',
            room: 'B-201',
          },
          {
            subjectName: 'Operating Systems',
            dayOfWeek: 'Tue',
            startTime: '14:00',
            endTime: '13:00', // invalid end <= start -> +1h fallback
            room: 'Lab-2',
          },
        ],
      },
      'ai-vision'
    );

    expect(out.subjects).toHaveLength(2);
    expect(out.subjects[0].name).toBe('Data Structures');
    expect(out.subjects[1].name).toBe('Operating Systems');
    expect(out.slots).toHaveLength(2);
    expect(out.slots[0].startTime).toBe('09:00');
    expect(out.slots[1]).toMatchObject({
      subjectName: 'Operating Systems',
      dayOfWeek: 2,
      startTime: '14:00',
      endTime: '15:00',
      room: 'Lab-2',
    });
  });
});

describe('parseTimetableText', () => {
  it('parses inline multi-day lines, AM/PM times, codes, rooms, faculty, and day-section blocks', () => {
    const raw = [
      'Mon, Wed, Fri 09:00-10:00 Data Structures [CS201] (B-201, Dr. Mehta)',
      'Tue 2pm-3:30pm DBMS | Lab-3 | Prof. Rao',
      'Thursday',
      '10:15 AM - 11:15 AM Operating Systems (C-105)',
      '13:00 - 14:00 Lunch Break',
    ].join('\n');

    const res = parseTimetableText(raw);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.data.source).toBe('text-parser');
    expect(res.data.subjects.map((s) => s.name)).toEqual([
      'Data Structures',
      'DBMS',
      'Operating Systems',
    ]);
    // 3 MWF slots + 1 Tue slot + 1 Thu slot = 5 slots (Lunch Break skipped)
    expect(res.data.slots).toHaveLength(5);

    const dsMon = res.data.slots.find((s) => s.subjectName === 'Data Structures' && s.dayOfWeek === 1);
    expect(dsMon).toMatchObject({
      code: 'CS201',
      startTime: '09:00',
      endTime: '10:00',
      room: 'B-201',
      faculty: 'Dr. Mehta',
    });

    const dbmsTue = res.data.slots.find((s) => s.subjectName === 'DBMS');
    expect(dbmsTue).toMatchObject({
      dayOfWeek: 2,
      startTime: '14:00',
      endTime: '15:30',
      room: 'Lab-3',
      faculty: 'Prof. Rao',
    });
  });

  it('returns helpful error when input has no parseable schedule lines', () => {
    const res = parseTimetableText('hello world');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('empty');
    }
  });
});

describe('extractTimetableFromImage', () => {
  it('rejects non-image files cleanly', async () => {
    const txt = new File(['abc'], 'notes.txt', { type: 'text/plain' });
    const res = await extractTimetableFromImage(txt);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('invalid_file');
    }
  });

  it('extracts and normalizes structured timetable JSON from uploaded image via vision runner', async () => {
    const png = new File([new Uint8Array([137, 80, 78, 71])], 'timetable.png', {
      type: 'image/png',
    });

    const runVision = vi.fn(async () =>
      JSON.stringify({
        subjects: [{ name: 'Computer Networks', code: 'CS303', faculty: 'Dr. Sen' }],
        slots: [
          {
            subjectName: 'Computer Networks',
            code: 'CS303',
            dayOfWeek: 1,
            startTime: '11:00',
            endTime: '12:00',
            room: 'D-301',
          },
          {
            subjectName: 'Computer Networks',
            code: 'CS303',
            dayOfWeek: 3,
            startTime: '11:00',
            endTime: '12:00',
            room: 'D-301',
          },
        ],
      })
    );

    const res = await extractTimetableFromImage(png, { runVision });
    expect(runVision).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.data.source).toBe('ai-vision');
    expect(res.data.subjects).toHaveLength(1);
    expect(res.data.slots).toHaveLength(2);
    expect(res.data.slots[0].room).toBe('D-301');
  });

  it('maps API_NOT_ENABLED error to actionable setup guidance', async () => {
    const png = new File([new Uint8Array([137, 80, 78, 71])], 'timetable.png', {
      type: 'image/png',
    });

    const err = Object.assign(new Error('Firebase AI API not enabled'), {
      code: 'ai/api-not-enabled',
    });
    const res = await extractTimetableFromImage(png, {
      runVision: async () => {
        throw err;
      },
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('api_not_enabled');
      expect(res.message).toContain('Text Import');
    }
  });

  it('falls back to /api/ai/scan-timetable when client Firebase AI fails and fetchFn is provided', async () => {
    const jpg = new File([new Uint8Array([255, 216, 255])], 'schedule.jpg', {
      type: 'image/jpg',
    });

    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          model: 'gemini-2.5-flash',
          rawJsonText: JSON.stringify({
            subjects: [{ name: 'Computer Networks', code: 'CS305' }],
            slots: [
              {
                subjectName: 'Computer Networks',
                code: 'CS305',
                dayOfWeek: 4,
                startTime: '14:00',
                endTime: '15:00',
                room: 'A-202',
              },
            ],
          }),
        }),
        { status: 200 }
      )
    );

    const res = await extractTimetableFromImage(jpg, {
      runVision: async () => {
        throw Object.assign(new Error('Firebase AI API not enabled'), {
          code: 'ai/api-not-enabled',
        });
      },
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.slots[0]).toMatchObject({
      subjectName: 'Computer Networks',
      dayOfWeek: 4,
      startTime: '14:00',
      endTime: '15:00',
      room: 'A-202',
    });
  });

  it('surfaces Firebase App Check 401 errors with exact fix guidance while keeping Text Import hint', async () => {
    const png = new File([new Uint8Array([137, 80, 78, 71])], 'timetable.png', {
      type: 'image/png',
    });

    const res = await extractTimetableFromImage(png, {
      runVision: async () => {
        throw Object.assign(new Error('[401 ] Firebase App Check token is invalid.'), {
          code: 'AI/fetch-error',
        });
      },
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('api_not_enabled');
      expect(res.message).toContain('App Check');
      expect(res.message).toContain('Text Import');
    }
  });
});

describe('encodeTimetableShareCode', () => {
  it('round-trips subjects and slots through ATTENDX-TT share codes', () => {
    const code = encodeTimetableShareCode(
      [{ name: 'Machine Learning', code: 'CS401', faculty: 'Dr. Kapoor' }],
      [
        {
          subjectId: 's1',
          dayOfWeek: 1,
          startTime: '09:00',
          endTime: '10:00',
          room: 'Lab-1',
          active: true,
        },
        {
          subjectId: 's1',
          dayOfWeek: 5,
          startTime: '14:00',
          endTime: '15:00',
          active: false, // paused slots excluded
        },
      ],
      [{ id: 's1', name: 'Machine Learning', code: 'CS401', faculty: 'Dr. Kapoor' }]
    );

    expect(code.startsWith('ATTENDX-TT:')).toBe(true);
    const decoded = parseTimetableText(code);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;

    expect(decoded.data.subjects).toHaveLength(1);
    expect(decoded.data.subjects[0].name).toBe('Machine Learning');
    expect(decoded.data.slots).toHaveLength(1);
    expect(decoded.data.slots[0]).toMatchObject({
      dayOfWeek: 1,
      startTime: '09:00',
      endTime: '10:00',
      room: 'Lab-1',
    });
  });

  it('rejects malformed ATTENDX-TT share codes gracefully', () => {
    const res = parseTimetableText('ATTENDX-TT:not-valid-base64!!!');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.message).toContain('ATTENDX-TT');
    }
  });
});
