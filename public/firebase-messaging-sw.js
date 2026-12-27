/* AttendX Web Push Background Service Worker (Firebase Cloud Messaging) */
importScripts('https://www.gstatic.com/firebasejs/11.0.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/11.0.0/firebase-messaging-compat.js');

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'ATTENDX_INIT_FCM' && event.data.config) {
    try {
      if (!firebase.apps.length) {
        firebase.initializeApp(event.data.config);
      }
      const messaging = firebase.messaging();
      messaging.onBackgroundMessage((payload) => {
        const title = payload.notification?.title || 'AttendX Class Reminder';
        const options = {
          body: payload.notification?.body || 'Track. Plan. Stay Safe.',
          icon: '/assets/attendx-emblem.svg',
          badge: '/assets/attendx-emblem.svg',
          tag: payload.data?.tag || 'attendx-push',
          data: payload.data || {},
        };
        self.registration.showNotification(title, options);
      });
    } catch {
      // Ignore initialization errors when messaging config is incomplete
    }
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow('/');
      }
      return undefined;
    })
  );
});
