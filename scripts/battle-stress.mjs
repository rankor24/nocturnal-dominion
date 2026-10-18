// Headless battle stress run: real resolver, regiments and kill queue, no screen.
//   npm run battle:stress                 -> every scenario in lib/battle/stress.ts
//   npm run battle:stress -- archers      -> only scenarios whose id contains "archers"
//   npm run battle:stress -- --label after-raster  -> label for the saved JSON
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import os from 'node:os';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const args = process.argv.slice(2);
const labelAt = args.indexOf('--label');
const label = labelAt >= 0 ? args[labelAt + 1] : 'run';
const filters = args.filter((a, i) => !a.startsWith('--') && i !== labelAt + 1);

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const out = path.join(os.tmpdir(), 'nd-battle-stress.cjs');
await build({
  stdin: {
    contents: `export * from './lib/battle/stress';`,
    resolveDir: root,
    sourcefile: 'entry.ts',
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: out,
  // Vite provides import.meta.env in the app; give the headless bundle the same shape.
  define: { 'import.meta.env': JSON.stringify({ BASE_URL: '/', DEV: false, PROD: true, MODE: 'production' }) },
  logLevel: 'warning',
});
const { STRESS_SCENARIOS, runHeadless } = createRequire(import.meta.url)(out);

const scenarios = STRESS_SCENARIOS.filter(s => filters.length === 0 || filters.some(f => s.id.includes(f)));
const rows = [];
for (const s of scenarios) {
  const r = runHeadless(s);
  rows.push(r);
  const f = n => n.toFixed(2);
  console.log(
    `${s.id.padEnd(52)} dots ${String(r.visibleDots).padStart(7)} | resolve ${r.resolverMs.toFixed(0).padStart(4)}ms | fight ${String(r.fightSeconds).padStart(5)}s ${r.winner.padEnd(6)} ${r.reason.padEnd(10)} loss ${r.playerLossPct}%/${r.enemyLossPct}% | step ${f(r.stepMs.total)}ms (max ${f(r.maxStepMs)}) | off ${r.offscreenPx}px overlap ${r.overlappingBlocks} | arrows ${r.projectilePeak} | drift ${r.dotDrift}`,
  );
}
mkdirSync(path.join(root, 'docs/perf'), { recursive: true });
const date = new Date().toISOString().slice(0, 10);
const file = path.join(root, `docs/perf/stress-${date}-${label}.json`);
writeFileSync(file, JSON.stringify({ date, label, node: process.version, cpus: os.cpus()[0]?.model, rows }, null, 2));
console.log(`\nsaved ${path.relative(root, file)}`);
