import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { filehubWeb } from './scripts/filehub-web';

export default defineConfig({
  root: 'apps/web',
  plugins: [react(),filehubWeb()],
  define: { __MEDITECH_FILEHUB__: 'true' },
  resolve: { dedupe: ['react','react-dom'], alias: { '@filehub/client': resolve('filehub/app/portal-app.tsx'), '@portal/contracts': resolve('packages/contracts/src/index.ts') } },
  css: { postcss: resolve('.') },
  build: {
    outDir: resolve('dist/web'),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          'react-runtime': ['react', 'react-dom/client', 'react-router-dom'],
          validation: ['zod'],
          forms: ['react-hook-form', '@hookform/resolvers/zod'],
        },
      },
    },
  },
});
