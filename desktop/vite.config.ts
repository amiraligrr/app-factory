import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function devToken(): string {
  try {
    const runtime = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.config', 'appfactory', 'runtime.json'), 'utf8')) as { token?: string };
    return runtime.token || '';
  } catch { return ''; }
}

export default defineConfig(({ command }) => ({
  base: './',
  plugins: [react()],
  clearScreen: false,
  define: {
    // Only embed the local token in the dev server bundle. Production Tauri reads it at runtime.
    __APPFACTORY_DEV_TOKEN__: JSON.stringify(command === 'serve' ? devToken() : ''),
  },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  envPrefix: ['VITE_', 'TAURI_'],
  build: {
    target: 'chrome120',
    sourcemap: false,
    cssCodeSplit: true,
    chunkSizeWarningLimit: 700,
  },
}));
