import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { mkdirSync, writeFileSync } from 'fs';
import type { Plugin } from 'vite';

/**
 * Dev server only: the battle test bench (?mapbattle=1&dump=1) posts the ground it read from the real map here, and it is
 * saved as docs/perf/ground/<name>.json for `npm run battle:motion`. Not part of the build.
 */
const saveGroundFixture = (): Plugin => ({
  name: 'nd-save-ground-fixture',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use('/__nd/save-ground', (req, res) => {
      const name = new URL(req.url ?? '', 'http://x').searchParams.get('name') ?? '';
      if (req.method !== 'POST' || !/^[a-z0-9-]{1,60}$/.test(name)) { res.statusCode = 400; res.end('bad request'); return; }
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 20_000_000) req.destroy(); });
      req.on('end', () => {
        try {
          JSON.parse(body);
          const dir = path.resolve(__dirname, 'docs/perf/ground');
          mkdirSync(dir, { recursive: true });
          writeFileSync(path.join(dir, `${name}.json`), body);
          res.end('saved');
        } catch { res.statusCode = 400; res.end('not json'); }
      });
    });
  },
});

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    return {
      server: {
        port: 3000,
        host: '0.0.0.0',
      },
      plugins: [react(), saveGroundFixture()],
      // MapLibre starts its tile worker from a path relative to its own file; pre-bundling moves the file and breaks it.
      optimizeDeps: { exclude: ['maplibre-gl'] },
      define: {
        'process.env.API_KEY': JSON.stringify(env.GEMINI_API_KEY),
        'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY),
        'process.env.CARTO_API_KEY': JSON.stringify(env.CARTO_API_KEY)
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      }
    };
});
