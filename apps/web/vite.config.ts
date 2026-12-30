import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import { runtimePorts } from '../server/src/runtime.js';
const { api: apiPort, web: webPort } = runtimePorts();
const shared = process.env.VTT_MODE === 'shared';
const target =
  process.env.HOST === '::1'
    ? '[::1]'
    : process.env.HOST === 'localhost'
      ? 'localhost'
      : '127.0.0.1';
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: shared ? (process.env.WEB_HOST ?? '127.0.0.1') : '127.0.0.1',
    strictPort: true,
    port: webPort,
    proxy: {
      '/api': `http://${target}:${apiPort}`,
      '/ws': {
        target: `ws://${target}:${apiPort}`,
        ws: true,
      },
    },
  },
});
