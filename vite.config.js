import { defineConfig } from 'vite';
import { hullLighting } from './tools/hull-lighting.js';

export default defineConfig({
  base: './',
  define: { __RIFT_HULL_AO__: JSON.stringify(hullLighting()) },
  server: { host: '0.0.0.0' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
