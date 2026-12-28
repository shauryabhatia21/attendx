import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { handleAdminDeleteUserRequest } from './api/admin/delete-user.ts';
import { handleAdminLoginRequest } from './api/admin/login.ts';
import { handleAdminOverviewRequest } from './api/admin/overview.ts';
import { handleAdminSessionRequest } from './api/admin/session.ts';
import { handleAiScanTimetableRequest } from './api/ai/scan-timetable.ts';
import { handlePasswordResetOtpRequest } from './api/otp/reset-password.ts';
import { handleOtpSendRequest } from './api/otp/send.ts';
import { handleOtpVerifyRequest } from './api/otp/verify.ts';

function attendxLocalApiPlugin(env: Record<string, string>): Plugin {
  return {
    name: 'attendx-local-api',
    configureServer(server) {
      server.middlewares.use('/api/otp/send', (req, res) => {
        void handleOtpSendRequest(req, res, env);
      });
      server.middlewares.use('/api/otp/verify', (req, res) => {
        void handleOtpVerifyRequest(req, res, env);
      });
      server.middlewares.use('/api/otp/reset-password', (req, res) => {
        void handlePasswordResetOtpRequest(req, res, env);
      });
      server.middlewares.use('/api/admin/login', (req, res) => {
        void handleAdminLoginRequest(req, res, env);
      });
      server.middlewares.use('/api/admin/session', (req, res) => {
        void handleAdminSessionRequest(req, res, env);
      });
      server.middlewares.use('/api/admin/overview', (req, res) => {
        void handleAdminOverviewRequest(req, res, env);
      });
      server.middlewares.use('/api/admin/delete-user', (req, res) => {
        void handleAdminDeleteUserRequest(req, res, env);
      });
      server.middlewares.use('/api/ai/scan-timetable', (req, res) => {
        void handleAiScanTimetableRequest(req, res, env);
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const serverEnv = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), tailwindcss(), attendxLocalApiPlugin(serverEnv)],
    build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('firebase/firestore') || id.includes('@firebase/firestore')) {
              return 'firebase-firestore';
            }
            if (
              id.includes('firebase/app') ||
              id.includes('@firebase/app') ||
              id.includes('firebase/auth') ||
              id.includes('@firebase/auth') ||
              id.includes('firebase/app-check') ||
              id.includes('@firebase/app-check') ||
              id.includes('firebase/messaging') ||
              id.includes('@firebase/messaging')
            ) {
              return 'firebase-core';
            }
            if (id.includes('lucide-react')) {
              return 'icons';
            }
            if (id.includes('/react/') || id.includes('\\react\\') || id.includes('react-dom')) {
              return 'vendor';
            }
          }
          return undefined;
        },
      },
    },
  },
  };
});
