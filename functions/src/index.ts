import * as admin from 'firebase-admin';
import { logger } from 'firebase-functions/v2';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';

admin.initializeApp();

const db = admin.firestore();
const messaging = admin.messaging();

interface SubjectDoc {
  initialAttended?: number;
  initialTotal?: number;
  loggedAttended?: number;
  loggedTotal?: number;
}

function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Reconciles subject logged counts server-side on attendance document changes
 * and sends FCM alerts if attendance crosses below or recovers to target.
 */
export const onAttendanceWrite = onDocumentWritten(
  'users/{userId}/attendance/{attendanceId}',
  async (event) => {
    const { userId } = event.params;
    const afterData = event.data?.after.data();
    const beforeData = event.data?.before.data();
    const subjectId = String(afterData?.subjectId ?? beforeData?.subjectId ?? '');

    if (!subjectId) return;

    const subjectRef = db.doc(`users/${userId}/subjects/${subjectId}`);
    const logsSnap = await db
      .collection(`users/${userId}/attendance`)
      .where('subjectId', '==', subjectId)
      .get();

    let loggedAttended = 0;
    let loggedTotal = 0;
    for (const docSnap of logsSnap.docs) {
      const st = docSnap.data().status;
      if (st === 'attended') {
        loggedAttended += 1;
        loggedTotal += 1;
      } else if (st === 'absent') {
        loggedTotal += 1;
      }
    }

    const subSnap = await subjectRef.get();
    if (subSnap.exists) {
      const cur = subSnap.data() as SubjectDoc;
      if (cur.loggedAttended !== loggedAttended || cur.loggedTotal !== loggedTotal) {
        await subjectRef.update({
          loggedAttended,
          loggedTotal,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        logger.info('attendx.subject.reconciled', { userId, subjectId, loggedAttended, loggedTotal });
      }
    }

    // Check overall target transition for push alert
    const [profileSnap, settingsSnap, allSubjectsSnap] = await Promise.all([
      db.doc(`users/${userId}/profile/default`).get(),
      db.doc(`users/${userId}/settings/default`).get(),
      db.collection(`users/${userId}/subjects`).get(),
    ]);

    if (!profileSnap.exists || !settingsSnap.exists) return;
    const profile = profileSnap.data()!;
    const settings = settingsSnap.data()!;
    if (!settings.enabled || !settings.attendanceAlertsEnabled || !settings.fcmToken) {
      return;
    }

    let totalAttended = 0;
    let totalConducted = 0;
    for (const s of allSubjectsSnap.docs) {
      const d = s.data() as SubjectDoc;
      totalAttended += (d.initialAttended ?? 0) + (d.loggedAttended ?? 0);
      totalConducted += (d.initialTotal ?? 0) + (d.loggedTotal ?? 0);
    }
    if (totalConducted === 0) return;

    const pct = (totalAttended / totalConducted) * 100;
    const target = Number(profile.targetPercentage ?? 75);
    const prevWasSafe = Boolean(settings.lastKnownSafe ?? true);
    const nowSafe = pct >= target;

    if (prevWasSafe !== nowSafe) {
      await settingsSnap.ref.set({ lastKnownSafe: nowSafe }, { merge: true });
      await messaging
        .send({
          token: String(settings.fcmToken),
          notification: {
            title: nowSafe ? 'AttendX: Target Recovered!' : 'AttendX: Below Target Alert',
            body: nowSafe
              ? `Your attendance is back at ${pct.toFixed(1)}% (target ${target}%).`
              : `Your overall attendance dropped to ${pct.toFixed(1)}% (target ${target}%).`,
          },
          data: { tag: `alert_${toLocalDateKey(new Date())}` },
        })
        .catch((err) => logger.warn('attendx.fcm.alert_failed', { userId, err }));
    }
  }
);

/**
 * Scheduled 10-minute pre-class FCM reminder dispatcher.
 */
export const sendScheduledClassReminders = onSchedule('every 5 minutes', async () => {
  const settingsSnap = await db
    .collectionGroup('settings')
    .where('classRemindersEnabled', '==', true)
    .get();

  const now = new Date();
  const dateKey = toLocalDateKey(now);
  const dow = now.getDay();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  for (const sDoc of settingsSnap.docs) {
    const sData = sDoc.data();
    const token = sData.fcmToken;
    if (!sData.enabled || typeof token !== 'string' || !token) continue;

    const userId = sDoc.ref.parent.parent?.id;
    if (!userId) continue;

    const lead = Math.min(60, Math.max(1, Number(sData.leadMinutes ?? 10)));
    const slotsSnap = await db
      .collection(`users/${userId}/timetable`)
      .where('dayOfWeek', '==', dow)
      .where('active', '==', true)
      .get();

    for (const slotDoc of slotsSnap.docs) {
      const slot = slotDoc.data();
      const startMins = hhmmToMinutes(String(slot.startTime ?? '00:00'));
      const diff = startMins - nowMinutes;

      if (diff >= lead - 2 && diff <= lead + 3) {
        const dispatchId = `${dateKey}__${slotDoc.id}`;
        const dispatchRef = db.doc(`users/${userId}/notificationDispatches/${dispatchId}`);
        const alreadySent = await dispatchRef.get();
        if (alreadySent.exists) continue;

        const subSnap = await db
          .doc(`users/${userId}/subjects/${String(slot.subjectId)}`)
          .get();
        const subjectName = String(subSnap.data()?.name ?? 'Class');
        const roomSuffix = slot.room ? ` • ${String(slot.room)}` : '';

        await messaging
          .send({
            token,
            notification: {
              title: `Class in ${diff} mins`,
              body: `${subjectName} starts at ${String(slot.startTime)}${roomSuffix}`,
            },
            data: { tag: dispatchId },
          })
          .then(() =>
            dispatchRef.set({
              sentAt: admin.firestore.FieldValue.serverTimestamp(),
            })
          )
          .catch((err) => logger.warn('attendx.fcm.class_reminder_failed', { userId, err }));
      }
    }
  }
});

/**
 * Scheduled Daily Summary FCM dispatcher.
 */
export const sendDailyAttendanceSummary = onSchedule('every 60 minutes', async () => {
  const settingsSnap = await db
    .collectionGroup('settings')
    .where('dailySummaryEnabled', '==', true)
    .get();

  const now = new Date();
  const currentHour = now.getHours();

  for (const sDoc of settingsSnap.docs) {
    const sData = sDoc.data();
    const token = sData.fcmToken;
    if (!sData.enabled || typeof token !== 'string' || !token) continue;
    const summaryHour = Number(String(sData.dailySummaryTime ?? '20:00').split(':')[0]);
    if (summaryHour !== currentHour) continue;

    const userId = sDoc.ref.parent.parent?.id;
    if (!userId) continue;

    const dateKey = toLocalDateKey(now);
    const todayLogs = await db
      .collection(`users/${userId}/attendance`)
      .where('date', '==', dateKey)
      .get();

    const attended = todayLogs.docs.filter((d) => d.data().status === 'attended').length;
    const absent = todayLogs.docs.filter((d) => d.data().status === 'absent').length;

    await messaging
      .send({
        token,
        notification: {
          title: 'AttendX Daily Summary',
          body: `Today: ${attended} present, ${absent} absent. Stay on track!`,
        },
        data: { tag: `daily_${dateKey}` },
      })
      .catch((err) => logger.warn('attendx.fcm.daily_failed', { userId, err }));
  }
});

/**
 * Scheduled Weekly Report FCM dispatcher (Sundays at 18:00).
 */
export const sendWeeklyAttendanceReport = onSchedule('every sunday 18:00', async () => {
  const settingsSnap = await db
    .collectionGroup('settings')
    .where('weeklyReportEnabled', '==', true)
    .get();

  for (const sDoc of settingsSnap.docs) {
    const sData = sDoc.data();
    const token = sData.fcmToken;
    if (!sData.enabled || typeof token !== 'string' || !token) continue;

    const userId = sDoc.ref.parent.parent?.id;
    if (!userId) continue;

    await messaging
      .send({
        token,
        notification: {
          title: 'AttendX Weekly Report Ready',
          body: 'Open AttendX Analytics to inspect your weekly trend and safe bunk budget.',
        },
        data: { tag: `weekly_${toLocalDateKey(new Date())}` },
      })
      .catch((err) => logger.warn('attendx.fcm.weekly_failed', { userId, err }));
  }
});

/**
 * Server-side integrity audit & counter recalculation with App Check + rate limiting.
 */
export const recomputeAttendanceStats = onCall(
  { enforceAppCheck: true },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) {
      throw new HttpsError('unauthenticated', 'Authentication required.');
    }

    const rateRef = db.doc(`users/${uid}/rateLimits/recompute`);
    const rateSnap = await rateRef.get();
    const lastMs = rateSnap.data()?.lastAt?.toMillis?.() ?? 0;
    if (Date.now() - lastMs < 60_000) {
      throw new HttpsError(
        'resource-exhausted',
        'Please wait 60 seconds before running stats reconciliation again.'
      );
    }

    const [subjectsSnap, attendanceSnap] = await Promise.all([
      db.collection(`users/${uid}/subjects`).get(),
      db.collection(`users/${uid}/attendance`).get(),
    ]);

    const counts = new Map<string, { attended: number; total: number }>();
    for (const log of attendanceSnap.docs) {
      const data = log.data();
      const sid = String(data.subjectId ?? '');
      if (!sid) continue;
      const cur = counts.get(sid) ?? { attended: 0, total: 0 };
      if (data.status === 'attended') {
        cur.attended += 1;
        cur.total += 1;
      } else if (data.status === 'absent') {
        cur.total += 1;
      }
      counts.set(sid, cur);
    }

    const batch = db.batch();
    for (const subDoc of subjectsSnap.docs) {
      const c = counts.get(subDoc.id) ?? { attended: 0, total: 0 };
      batch.update(subDoc.ref, {
        loggedAttended: c.attended,
        loggedTotal: c.total,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    }
    batch.set(rateRef, { lastAt: admin.firestore.FieldValue.serverTimestamp() });
    await batch.commit();

    return { ok: true, subjectsReconciled: subjectsSnap.size };
  }
);

/**
 * Clean server-side account data deletion with App Check enforcement.
 */
export const deleteUserAccountData = onCall(
  { enforceAppCheck: true },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) {
      throw new HttpsError('unauthenticated', 'Authentication required.');
    }

    await db.recursiveDelete(db.doc(`users/${uid}`));
    await admin.auth().deleteUser(uid);
    logger.info('attendx.account.deleted', { uid });
    return { ok: true };
  }
);
