import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
});
