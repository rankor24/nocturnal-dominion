/**
 * Interactive Urban Battle v2 Sandbox Controller.
 * Connects Tier 0 (main thread, deterministic 100 ms ticks) -> Tier 1 (Web Worker SoA crowd)
 * -> WebGL2 instanced cluster renderer + §6.4 micro-benchmark.
 *
 * Completely isolated from the campaign save (`localStorage` is never touched).
 */

import { buildingAt, buildRigaScenario, UrbanGrid } from './grid';
import { BattleConfig, TICK_DT, Tier0Engine } from './tier0';
import { UrbanWebGLRenderer } from './webglRenderer';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const glCanvas = $<HTMLCanvasElement>('gl_cv');
const ovCanvas = $<HTMLCanvasElement>('ov_cv');
const renderer = new UrbanWebGLRenderer(glCanvas, ovCanvas);

const worker = new Worker(new URL('./crowdWorker.ts', import.meta.url), { type: 'module' });

let grid: UrbanGrid;
let engine: Tier0Engine;
let snapBuf = new Float32Array(0);
let workerBusy = false;
let workerStepMs = 0;
let simAgents = 0;
let clusterK = 1;
let lastFrameT = performance.now();
let fpsSmooth = 60;
let paused = false;
let speed = 2.0;
let accum = 0;
let benchRunning = false;
let lastBenchResults: unknown[] = [];

const config: BattleConfig = {
  scenario: 'old_town',
  totalMenPerSide: 100000, // 200,000 total soldiers by default!
  seed: 20261205,
  enablePushPull: true,
  enableMoraleCascade: true,
  enableOverrun: true,
  enableAutoCollapse: true,
};

function maxAgentsForScale(menPerSide: number): number {
  if (menPerSide <= 25000) return 45000;   // 1:1
  if (menPerSide <= 120000) return 52000;  // k=4 -> 200k drawn
  return 64000;                            // k=8 -> 500k drawn!
}

function resizeCanvases(): void {
  const wrap = $<HTMLDivElement>('stage_wrap');
  const rect = wrap.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(640, Math.round(rect.width * dpr));
  const h = Math.round(w * (560 / 920));
  if (glCanvas.width !== w || glCanvas.height !== h) {
    glCanvas.width = w;
    glCanvas.height = h;
    ovCanvas.width = w;
    ovCanvas.height = h;
  }
}

function initBattle(): void {
  grid = buildRigaScenario(config.scenario);
  engine = new Tier0Engine(grid, config);
  snapBuf = new Float32Array(engine.squads.length * 48);
  engine.packSnapshot(snapBuf);

  renderer.resetCorpsesAndFx();
  renderer.uploadTerrain(grid);
  renderer.zoom = 1.0;
  renderer.panX = 0;
  renderer.panY = 0;
  accum = 0;
  workerBusy = false;

  const initSquads = engine.squads.map((sq) => ({
    team: sq.team,
    men: sq.men,
    cx: sq.cx,
    cy: sq.cy,
    hx: sq.hx,
    hy: sq.hy,
    width: sq.width,
    depth: sq.depth,
    role: sq.spec.role === 'CAVALRY' ? 1 : sq.spec.role === 'RANGED' ? 2 : 0,
    color: sq.spec.color,
  }));

  worker.postMessage({
    type: 'init',
    widthM: grid.widthM,
    depthM: grid.depthM,
    cellM: grid.cellM,
    cols: grid.cols,
    rows: grid.rows,
    sdf: grid.sdf.slice(),
    gradX: grid.gradX.slice(),
    gradY: grid.gradY.slice(),
    routFx0: engine.flowRout[0].fx.slice(),
    routFy0: engine.flowRout[0].fy.slice(),
    routFx1: engine.flowRout[1].fx.slice(),
    routFy1: engine.flowRout[1].fy.slice(),
    squads: initSquads,
    maxSimAgents: maxAgentsForScale(config.totalMenPerSide),
  });

  updateHud();
}

function syncWorkerGrid(): void {
  worker.postMessage({
    type: 'updateGrid',
    sdf: grid.sdf.slice(),
    gradX: grid.gradX.slice(),
    gradY: grid.gradY.slice(),
    routFx0: engine.flowRout[0].fx.slice(),
    routFy0: engine.flowRout[0].fy.slice(),
    routFx1: engine.flowRout[1].fx.slice(),
    routFy1: engine.flowRout[1].fy.slice(),
  });
}

function stepWorker(dt: number): void {
  if (workerBusy) return;
  workerBusy = true;
  engine.packSnapshot(snapBuf);
  worker.postMessage({ type: 'step', snap: snapBuf.slice(), dt });
}

worker.onmessage = (ev: MessageEvent) => {
  const msg = ev.data;
  if (msg.type === 'inited') {
    simAgents = msg.simAgents;
    clusterK = msg.clusterK;
    stepWorker(0.016);
    updateHud();
  } else if (msg.type === 'frame') {
    workerBusy = false;
    workerStepMs = msg.stepMs;
    simAgents = msg.simAgents;
    clusterK = msg.clusterK;
    const dw = Math.ceil(grid.cols / 2);
    const dh = Math.ceil(grid.rows / 2);
    renderer.uploadCrowdFrame(
      msg.liveBuf,
      msg.liveCount,
      msg.deadBuf,
      msg.deadCount,
      msg.densityTex,
      dw,
      dh,
      msg.clusterK,
    );
  } else if (msg.type === 'benchResult') {
    benchRunning = false;
    lastBenchResults = msg.results;
    renderBenchTable(msg.results);
  }
};

function fmtNum(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n));
}

function updateHud(): void {
  const st = engine.getStats();
  const drawnDots = simAgents * clusterK;
  $('stat_undead').textContent = `${fmtNum(st.men[0])} / ${fmtNum(st.startMen[0])}`;
  $('stat_living').textContent = `${fmtNum(st.men[1])} / ${fmtNum(st.startMen[1])}`;
  $('stat_scale').textContent = `${fmtNum(drawnDots)} dots (${fmtNum(simAgents)} sim × k=${clusterK})`;
  $('stat_perf').textContent = `${Math.round(fpsSmooth)} FPS · Tier0 ${st.tickMs.toFixed(2)} ms · Worker ${workerStepMs.toFixed(2)} ms`;
  $('stat_tactics').textContent = `Time ${st.timeSec.toFixed(1)}s · Breaks ${st.brokenSegments[0] + st.brokenSegments[1]} · Overruns ${st.overruns} · Ruins ${st.collapses}`;

  const feed = $('event_feed');
  feed.innerHTML = engine.events
    .slice(0, 6)
    .map((e) => `<div class="ev ev-${e.kind}"><span>${e.time.toFixed(1)}s</span> ${e.text}</div>`)
    .join('') || '<div class="ev">Click any Riga building to collapse it mid-battle.</div>';
}

function renderBenchTable(
  rows: { n: number; hashMs: number; pressureMs: number; stepMs: number; totalMs: number; fpsHeadroom: number }[],
): void {
  const el = $('bench_out');
  const lines = rows
    .map(
      (r) =>
        `<tr><td>${(r.n / 1000).toFixed(0)}k</td><td><b>${r.stepMs} ms</b></td><td>${r.fpsHeadroom} Hz</td><td style="color:#ff9090">${r.totalMs} ms</td></tr>`,
    )
    .join('');
  el.innerHTML = `
    <table class="bench-tbl">
      <thead><tr><th>Agents</th><th>Pressure-Grid + SDF (Tier 1)</th><th>Worker cap</th><th>Pairwise 8-Nbr (rejected)</th></tr></thead>
      <tbody>${lines}</tbody>
    </table>`;
}

function loop(now: number): void {
  const realDt = Math.min(0.05, (now - lastFrameT) / 1000);
  lastFrameT = now;
  fpsSmooth = fpsSmooth * 0.92 + (1 / Math.max(0.001, realDt)) * 0.08;

  if (!paused && !benchRunning) {
    accum += realDt * speed;
    let steps = 0;
    while (accum >= TICK_DT && steps < 6) {
      engine.step();
      accum -= TICK_DT;
      steps++;
      if (engine.recentCollapses.length > 0) {
        renderer.uploadTerrain(grid);
        syncWorkerGrid();
        for (const c of engine.recentCollapses) renderer.addCollapseBurst(c.cx, c.cy, c.radiusM);
      }
      if (engine.recentClashes.length > 0) {
        renderer.addClashSparks(engine.recentClashes);
      }
    }
    stepWorker(Math.min(0.05, realDt * Math.min(speed, 4)));
  }

  renderer.render(
    realDt,
    grid,
    engine.squads,
    engine.projectiles,
    engine.timeSec,
    engine.flowAdvance[0].fx,
    engine.flowAdvance[0].fy,
  );

  if (engine.tick % 2 === 0 || paused) updateHud();
  requestAnimationFrame(loop);
}

// --- UI wiring ---
$<HTMLSelectElement>('sel_scenario').onchange = (e) => {
  config.scenario = (e.target as HTMLSelectElement).value as BattleConfig['scenario'];
  initBattle();
};
$<HTMLSelectElement>('sel_scale').onchange = (e) => {
  config.totalMenPerSide = Number((e.target as HTMLSelectElement).value);
  initBattle();
};
$('btn_restart').onclick = () => initBattle();
$('btn_pause').onclick = () => {
  paused = !paused;
  $('btn_pause').textContent = paused ? 'Resume' : 'Pause';
};
document.querySelectorAll<HTMLButtonElement>('[data-sp]').forEach((btn) => {
  btn.onclick = () => {
    speed = Number(btn.dataset.sp);
    document.querySelectorAll('[data-sp]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
  };
});

const bindToggle = (id: string, cb: (v: boolean) => void) => {
  const el = $<HTMLInputElement>(id);
  el.onchange = () => cb(el.checked);
};
bindToggle('t_push', (v) => { config.enablePushPull = v; engine.config.enablePushPull = v; });
bindToggle('t_morale', (v) => { config.enableMoraleCascade = v; engine.config.enableMoraleCascade = v; });
bindToggle('t_overrun', (v) => { config.enableOverrun = v; engine.config.enableOverrun = v; });
bindToggle('t_collapse', (v) => { config.enableAutoCollapse = v; engine.config.enableAutoCollapse = v; });
bindToggle('t_fronts', (v) => { renderer.showFronts = v; });
bindToggle('t_flow', (v) => { renderer.showFlow = v; });

$('btn_bench').onclick = () => {
  if (benchRunning) return;
  benchRunning = true;
  $('bench_out').innerHTML = '<div style="color:#d4b483">Running 100k / 250k / 500k SoA benchmark in Worker…</div>';
  worker.postMessage({ type: 'bench', counts: [100000, 250000, 500000] });
};

// Click any Riga building to demolish it live! + wheel zoom & drag pan
let dragging = false;
let dragMoved = false;
let lastMX = 0;
let lastMY = 0;

ovCanvas.addEventListener('mousedown', (e) => {
  dragging = true;
  dragMoved = false;
  lastMX = e.clientX;
  lastMY = e.clientY;
});
window.addEventListener('mousemove', (e) => {
  if (!dragging) return;
  const dx = e.clientX - lastMX;
  const dy = e.clientY - lastMY;
  if (Math.hypot(dx, dy) > 3) dragMoved = true;
  lastMX = e.clientX;
  lastMY = e.clientY;
  const rect = glCanvas.getBoundingClientRect();
  renderer.panX = Math.max(-0.45, Math.min(0.45, renderer.panX - dx / (rect.width * renderer.zoom)));
  renderer.panY = Math.max(-0.45, Math.min(0.45, renderer.panY + dy / (rect.height * renderer.zoom)));
});
window.addEventListener('mouseup', (e) => {
  if (!dragging) return;
  dragging = false;
  if (!dragMoved) {
    const pt = renderer.screenToWorld(e.clientX, e.clientY);
    const b = buildingAt(grid, pt.x, pt.y);
    if (b && !b.collapsed) {
      if (engine.triggerBuildingCollapse(b.id, 'demolished by commander')) {
        renderer.uploadTerrain(grid);
        syncWorkerGrid();
        renderer.addCollapseBurst(b.cx, b.cy, b.radiusM);
        updateHud();
      }
    }
  }
});
ovCanvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
  renderer.zoom = Math.max(1.0, Math.min(5.0, renderer.zoom * factor));
}, { passive: false });

window.addEventListener('resize', resizeCanvases);
resizeCanvases();
initBattle();
requestAnimationFrame(loop);

// Deterministic test hooks for automated visual checks & benchmarking
(window as unknown as Record<string, unknown>).__ndV2 = {
  stepTicks: (n: number) => {
    paused = true;
    $('btn_pause').textContent = 'Resume';
    // Step Tier 0 + Tier 1 Worker in true lockstep so every soldier flows organically around buildings!
    return new Promise<void>((resolve) => {
      let left = n;
      const pump = () => {
        if (left <= 0) {
          if (workerBusy) {
            setTimeout(pump, 10);
            return;
          }
          updateHud();
          renderer.render(0.016, grid, engine.squads, engine.projectiles, engine.timeSec, engine.flowAdvance[0].fx, engine.flowAdvance[0].fy);
          resolve();
          return;
        }
        if (!workerBusy) {
          // Run 2 Tier 0 ticks (0.2s) per Worker frame for crisp lockstep catchup
          const chunk = Math.min(2, left);
          for (let c = 0; c < chunk; c++) {
            engine.step();
            if (engine.recentCollapses.length > 0) {
              renderer.uploadTerrain(grid);
              syncWorkerGrid();
              for (const col of engine.recentCollapses) renderer.addCollapseBurst(col.cx, col.cy, col.radiusM);
            }
            if (engine.recentClashes.length > 0) renderer.addClashSparks(engine.recentClashes);
          }
          left -= chunk;
          stepWorker(chunk * TICK_DT);
        }
        setTimeout(pump, 6);
      };
      pump();
    });
  },
  collapse: (id: number) => {
    const ok = engine.triggerBuildingCollapse(id, 'demolished');
    if (ok) {
      const b = grid.buildings[id - 1];
      renderer.uploadTerrain(grid);
      syncWorkerGrid();
      renderer.addCollapseBurst(b.cx, b.cy, b.radiusM);
      updateHud();
    }
    return ok;
  },
  setScale: (menPerSide: number) => {
    config.totalMenPerSide = menPerSide;
    $<HTMLSelectElement>('sel_scale').value = String(menPerSide);
    initBattle();
  },
  setScenario: (sc: BattleConfig['scenario']) => {
    config.scenario = sc;
    $<HTMLSelectElement>('sel_scenario').value = sc;
    initBattle();
  },
  setView: (zoom: number, panX = 0, panY = 0) => {
    renderer.zoom = zoom;
    renderer.panX = panX;
    renderer.panY = panY;
  },
  setFronts: (v: boolean) => {
    renderer.showFronts = v;
    $<HTMLInputElement>('t_fronts').checked = v;
  },
  runBench: () => {
    return new Promise((resolve) => {
      const prev = worker.onmessage;
      benchRunning = true;
      worker.onmessage = (ev: MessageEvent) => {
        if (prev) prev.call(worker, ev);
        if (ev.data.type === 'benchResult') {
          worker.onmessage = prev;
          resolve(ev.data.results);
        }
      };
      worker.postMessage({ type: 'bench', counts: [100000, 250000, 500000] });
    });
  },
  stats: () => ({
    ...engine.getStats(),
    simAgents,
    clusterK,
    drawnDots: simAgents * clusterK,
    workerStepMs: +workerStepMs.toFixed(2),
    fps: Math.round(fpsSmooth),
    bench: lastBenchResults,
  }),
};
