import { defineConfig } from 'vite';

export default defineConfig({
  root: '.',
  publicDir: 'public',
  base: './',
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.endsWith('/three.core.js')) return 'three-core';
          if (id.endsWith('/three.module.js')) return 'three-webgl';
        },
      },
    },
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2020',
    assetsInlineLimit: 0,
  },
  server: {
    port: 5173,
    open: true,
  },
});
