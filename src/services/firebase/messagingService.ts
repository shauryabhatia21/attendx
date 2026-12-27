import { getToken, isSupported, onMessage, getMessaging } from 'firebase/messaging';
import { logger } from '../../lib/logger';
import { getFirebaseApp, getFirebaseOptions, getFirebaseVapidKey } from './config';

export interface ForegroundPushPayload {
  title: string;
  body: string;
  tag?: string;
}

export async function registerWebPushMessaging(
  onForegroundMessage?: (payload: ForegroundPushPayload) => void
): Promise<string | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }

  const vapidKey = getFirebaseVapidKey();
  const app = getFirebaseApp();
  const options = getFirebaseOptions();
  if (!vapidKey || !app || !options) {
    return null;
  }

  try {
    const supported = await isSupported();
    if (!supported) {
      return null;
    }

    if (typeof window.Notification === 'undefined' || window.Notification.permission !== 'granted') {
      return null;
    }

    const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
    registration.active?.postMessage({
      type: 'ATTENDX_INIT_FCM',
      config: options,
    });

    const messaging = getMessaging(app);
    const token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: registration,
    });

    if (onForegroundMessage) {
      onMessage(messaging, (payload) => {
        onForegroundMessage({
          title: payload.notification?.title ?? 'AttendX Reminder',
          body: payload.notification?.body ?? 'Check your upcoming class.',
          tag: payload.data?.tag,
        });
      });
    }

    logger.info('messaging.web.token_acquired', { hasToken: Boolean(token) });
    return token || null;
  } catch (error) {
    logger.warn('messaging.web.registration_failed', { error });
    return null;
  }
}
