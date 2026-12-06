// Per-frame movement checks of a campaign battle on real Riga ground, headless (lib/battle/motionRun.ts).
//   npm run battle:motion                                  -> every ground in docs/perf/ground/, 3,000 vs 3,000, 60 s
//   npm run battle:motion -- --size 1000 --seconds 40 --seed 2 --ground esplanade --label before
// The ground files are read from the real map by the test bench: http://localhost:3021/?mapbattle=1&dump=1 (snapshot().groundDump).
import { build } from 'esbuild';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import os from 'node:os';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const size = Number(arg('size', 3000));
const seconds = Number(arg('seconds', 240));
const speed = Number(arg('speed', 1));
const enemyScale = Number(arg('enemy', 1));
const lines = args.includes('--lines');
const streetFix = args.includes('--streetfix');
const ownCount = args.includes('--owncount');
const disorder = args.includes('--disorder') ? Number(arg('disorder', 0.06)) : undefined;
const seed = Number(arg('seed', 1));
const quality = arg('quality', 'MEDIUM');
const composition = arg('composition', 'mixed');
const only = arg('ground', '');
const label = arg('label', 'run');

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
// The picture code draws its scatter from Math.random: seed it, so two runs of the same code give the same numbers.
let s = seed >>> 0 || 1;
Math.random = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const out = path.join(os.tmpdir(), 'nd-battle-motion.cjs');
await build({
  stdin: { contents: `export * from './lib/battle/motionRun';`, resolveDir: root, sourcefile: 'entry.ts', loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', outfile: out,
  define: { 'import.meta.env': JSON.stringify({ BASE_URL: '/', DEV: false, PROD: true, MODE: 'production' }) },
  logLevel: 'warning',
});
const { runMotion } = createRequire(import.meta.url)(out);

const dir = path.join(root, 'docs', 'perf', 'ground');
const files = readdirSync(dir).filter(f => f.endsWith('.json') && (!only || f.includes(only)));
const results = [];
for (const f of files) {
  const ground = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
  const t0 = Date.now();
  const r = runMotion({ composition, size, ground, seed, quality, seconds, speed, enemyScale, lines, streetFix, disorder, ownCount });
  results.push({ file: f, ms: Date.now() - t0, ...r });
  const row = w => ({ frames: w.frames, jumps: w.teleports, fastest: w.maxMps, zigzag: w.jitterAvgPct, overlap: w.overlapAvgPct, inWall: w.inWallMax, ranks: w.rankRmsMax, spread: w.speedCvMax, slot: JSON.stringify(w.slotP95Max) });
  console.log(`\n${r.ground} · ${r.field} · ${r.dots} dots · contact at ${r.contactAt}s · ${r.ended ? `ended at ${r.endedAt}s, ${r.winner} (${r.reason}), men left ${r.men.player} vs ${r.men.enemy}` : 'still fighting'} · speed ${speed}x${lines ? ' · LINES' : ''}${ownCount || lines ? ' · OWNCOUNT' : ''}${streetFix ? ' · STREETFIX' : ''} · ${Date.now() - t0} ms`);
  console.table({ march: row(r.march), contact: row(r.contact), fight: row(r.fight), after: row(r.after), whole: row(r.whole) });
  console.log('worst jumps:', r.whole.worstJumps.map(j => `${j.t}s ${j.what}`).join(' | '));
}
mkdirSync(path.join(root, 'docs', 'perf'), { recursive: true });
const file = path.join(root, 'docs', 'perf', `motion-${label}.json`);
writeFileSync(file, JSON.stringify({ size, seconds, seed, quality, composition, speed, enemyScale, lines, streetFix, disorder, results }, null, 2));
console.log('\nsaved', path.relative(root, file));
