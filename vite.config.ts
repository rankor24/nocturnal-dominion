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

/**
 * Dev server only: shared memory (every CPU core) for the mass free walk trial, and ONLY on its page. A page whose
 * address has `motion=swarm` gets cross-origin isolation; `credentialless` still lets it load the map tiles, fonts and
 * styles from other sites (the 2026-12-06 attempt with the headers on every page blacked out the game's map). The
 * worker scripts it starts (ours and MapLibre's tile worker) get the embedder policy too, as workers of an isolated page
 * must; they are told apart by the page that asks for them (Referer). Every other page and file is
 * served exactly as before. Not part of the build.
 */
const isolateSwarmBench = (): Plugin => ({
  name: 'nd-isolate-swarm-bench',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const url = req.url ?? '';
      // The test bench (`mapbattle=1`: big battles run on the mass free walk there) and `motion=swarm`.
      const swarm = /[?&](motion=swarm|mapbattle=1)(&|$)/;
      if (swarm.test(url)) {
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
        res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
      } else if (url.includes('swarmWorker') || url.includes('navWorker') || (url.includes('maplibre-gl-worker') && url.includes('iso=1')) || swarm.test(req.headers.referer ?? '')) {
        // Files the bench page asks for (its workers: ours and MapLibre's tile worker, which an isolated page cannot
        // start without this header).
        res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
      }
      next();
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
      plugins: [react(), saveGroundFixture(), isolateSwarmBench()],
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
