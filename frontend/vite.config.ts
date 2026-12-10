import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // The packaged Electron app loads index.html through file://.
  // Relative URLs keep JS, CSS and PDF.js worker assets local/offline.
  base: './',
  server: { port: 5173 }
});
