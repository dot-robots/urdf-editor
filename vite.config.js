import { defineConfig } from 'vite';

// During development, API calls and the MQTT bridge go to the viewer server
// (python3 server/dot_viewer_server.py, port 8080 by default).
const server = process.env.DOT_VIEWER_SERVER || 'http://localhost:8080';

export default defineConfig({
  // Relative base so the built viewer can be served from any sub-path.
  base: './',
  build: { chunkSizeWarningLimit: 2000 },
  server: {
    proxy: {
      '/api': { target: server, changeOrigin: true },
      '/mqtt': { target: server.replace(/^http/, 'ws'), ws: true, changeOrigin: true },
    },
  },
});
