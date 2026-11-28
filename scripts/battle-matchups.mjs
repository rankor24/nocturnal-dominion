// Fight a fixed set of matchups over many seeds and print how the rules play out.
//   npm run battle:matchups                          -> live engine (lib/battle/live.ts), table + docs/perf/matchups-<label>.json
//   npm run battle:matchups -- --calculator          -> the pre-computed resolver instead
//   npm run battle:matchups -- --label x --samples 10
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import os from 'node:os';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const args = process.argv.slice(2);
const labelAt = args.indexOf('--label');
const label = labelAt >= 0 ? args[labelAt + 1] : 'run';
const samplesAt = args.indexOf('--samples');
const samples = samplesAt >= 0 ? Number(args[samplesAt + 1]) : 20;
const engine = args.includes('--calculator') ? 'calculator' : 'live';
const real = args.includes("--real");

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const out = path.join(os.tmpdir(), 'nd-battle-matchups.cjs');
await build({
  stdin: { contents: `export * from './lib/battle/matchups';`, resolveDir: root, sourcefile: 'entry.ts', loader: 'ts' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: out,
  define: { 'import.meta.env': JSON.stringify({ BASE_URL: '/', DEV: false, PROD: true, MODE: 'production' }) },
  logLevel: 'warning',
});
const { runMatchups } = createRequire(import.meta.url)(out);
const t0 = Date.now();
const rows = runMatchups(samples, engine, real);
console.log(engine, real ? 'REAL SIZE' : 'old fixed-size blocks', samples, 'seeds each,', Math.round((Date.now() - t0) / 1000), 's');
console.table(rows);
const dir = path.join(root, 'docs', 'perf');
mkdirSync(dir, { recursive: true });
const file = path.join(dir, `matchups-${label}.json`);
writeFileSync(file, JSON.stringify(rows, null, 2));
console.log('saved', path.relative(root, file));
