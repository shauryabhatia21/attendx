import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.shauryabhatia.attendx',
  appName: 'AttendX',
  webDir: 'dist',
  backgroundColor: '#F7F3EB',
  android: {
    backgroundColor: '#F7F3EB',
    adjustMarginsForEdgeToEdge: 'auto',
  },
  plugins: {
    LocalNotifications: {
      iconColor: '#D7193F',
    },
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
};

export default config;
