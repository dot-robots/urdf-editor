import { defineConfig } from 'vite';

// During development, API calls go to the editor server
// (python3 server/urdf_editor_server.py, port 8081 by default).
const server = process.env.DOT_EDITOR_SERVER || 'http://localhost:8081';

export default defineConfig({
  // Relative base so the built editor can be served from any sub-path.
  base: './',
  build: { chunkSizeWarningLimit: 2000 },
  server: {
    port: 5174, // the viewer's dev server has 5173
    proxy: {
      '/api': { target: server, changeOrigin: true },
    },
  },
});
