import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArmyStack, FACTION_COLORS, FactionId, GraphicsQuality, TerritoryTier } from '../../types';
import { useGameStore } from '../../store/gameStore';
import { MapBattleView } from '../battle/MapBattleView';
import { SpellBar, useSpellCasting } from '../battle/SpellBar';
import { FX_V2 } from '../../lib/battle/fxLook';
import { makeField, geometryOf, Battlefield, fitZoom, suggestFieldSize } from '../../lib/battle/battlefield';
import { autoHostDeploy, suggestHostField, toEngine } from '../../lib/battle/host';
import { autoDeploy } from '../../lib/battle/deploy';
import { LiveBattle } from '../../lib/battle/live';
import { RULES } from '../../lib/battle/rules';
import { depthOf } from '../../lib/battle/formations';
import { FieldMapping } from '../../lib/battle/mapBattleLayer';
import { MotionCheck, MotionLog, type FrameMetrics } from '../../lib/battle/motionCheck';
import { MOTION } from '../../lib/battle/motion';
import { SwarmCrowd } from '../../lib/battle/swarm';

/** The movement switches as the address set them (the bench changes MOTION per battle, below). */
const URL_MOTION = { ...MOTION };
/** Real-size battles with more men than this (both sides) run on the mass free walk on the bench. */
const SWARM_FROM = 20000;
import { buildArmies, CompositionId, EnemySpec, makeScenario } from '../../lib/battle/stress';
import type { GroundData } from '../../lib/battle/ground';
import type { BattleParticle, Engagement } from '../../lib/battle/types';
import type { BattleSim } from '../../lib/battle/battleSim';
import type * as maplibregl from 'maplibre-gl';
import { setWorkerUrl } from 'maplibre-gl';

// Every CPU core on the bench needs a cross-origin-isolated page (vite.config.ts isolateSwarmBench). An isolated page
// can only start workers whose script came with the isolation header, and a browser that opened the game before keeps
// MapLibre's tile worker cached for a year without it (the map stayed black, 2026-12-06). So the bench asks for the
// worker at its own address, which the dev server serves with the header. The game keeps the normal address.
if (typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated) {
  setWorkerUrl(`${location.origin}/node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs?iso=1`);
}

/**
 * Dev only: http://localhost:3021/?mapbattle=1
 * The game's own battle view and live engine (lib/battle/live.ts) on real Riga ground (buildings, water, roads read from
 * the map). No saved game is read or written.
 *
 * Two engines: `engine=blocks` (default) is what campaign battles run today (the old fixed-size blocks, the game's own
 * rows from lib/battle/deploy.ts, the field size the campaign suggests); `engine=real` is the real-size mode behind ?realhost.
 *
 * URL: preset=<n> spot=<n> engine=blocks|real q=LOW|MEDIUM|HIGH|ULTRA seed=<n> speed=<n> clock=manual
 * With clock=manual the page never advances by itself: window.__OHMYGAME_PLAYTEST__.step(ms) runs the battle in fixed
 * 1/60 s frames (100 ms rules ticks in between, as the campaign does at 1x) and snapshot() returns the per-frame movement
 * checks of lib/battle/motionCheck.ts. DevTools: __hostBattle.state(), __hostBattle.fight(), __hostBattle.advance(seconds).
 */

interface Spot { name: string; lng: number; lat: number; bearing: number }
const SPOTS: Spot[] = [
  { name: 'Esplanāde park', lng: 24.11388, lat: 56.95492, bearing: 120 },
  { name: 'Old Town streets', lng: 24.107, lat: 56.949, bearing: 120 },
  { name: 'Daugava bank', lng: 24.099, lat: 56.947, bearing: 90 },
  { name: 'Vērmanes dārzs', lng: 24.11882, lat: 56.95111, bearing: 165 },
  { name: 'Dome Square (Doma laukums)', lng: 24.1050, lat: 56.9491, bearing: 100 },
];

interface Preset { label: string; composition: CompositionId; size: number; enemy: EnemySpec }
const MIRROR: EnemySpec = { kind: 'mirror' };
const PRESETS: Preset[] = [
  { label: 'Mixed undead 1,000 vs human 1,000', composition: 'mixed', size: 1000, enemy: MIRROR },
  { label: 'Mixed undead 3,000 vs human 3,000', composition: 'mixed', size: 3000, enemy: MIRROR },
  { label: 'Mixed undead 5,000 vs human 5,000', composition: 'mixed', size: 5000, enemy: MIRROR },
  { label: 'Zombie horde 2,000 vs human 2,000', composition: 'zombies', size: 2000, enemy: MIRROR },
  { label: 'Mixed undead 25,000 vs human army', composition: 'mixed', size: 25000, enemy: MIRROR },
  { label: 'Mixed undead 194,000 vs human 194,000 (size of the saved game)', composition: 'mixed', size: 194000, enemy: MIRROR },
  { label: 'Mixed undead 100,000 vs Peasant Dominion', composition: 'mixed', size: 100000, enemy: { kind: 'garrison', faction: FactionId.PEASANT_VILLAGES, tier: TerritoryTier.DOMINION } },
  { label: 'Mixed undead 285,000 vs Vampire Hunters Dominion', composition: 'mixed', size: 285000, enemy: { kind: 'garrison', faction: FactionId.VAMPIRE_HUNTERS, tier: TerritoryTier.DOMINION } },
  { label: 'Mixed undead 285,000 vs human 285,000', composition: 'mixed', size: 285000, enemy: MIRROR },
  { label: 'Skeleton archers 300,000 (with a screen) vs Church Dominion', composition: 'archers+screen', size: 300000, enemy: { kind: 'garrison', faction: FactionId.CHURCH_INQUISITION, tier: TerritoryTier.DOMINION } },
  { label: 'Zombie horde 500,000 vs human 500,000', composition: 'zombies', size: 500000, enemy: MIRROR },
  { label: 'Vampire lord with his guard 3,000 vs human 3,000', composition: 'hero', size: 3000, enemy: MIRROR },
];
const QUALITIES: GraphicsQuality[] = ['LOW', 'MEDIUM', 'HIGH', 'ULTRA', 'BENCHMARK'];
const SPEEDS = [1, 2, 4, 8, 16, 32];
const PLAYER_COLOR = FACTION_COLORS[FactionId.PLAYER];
const ENEMY_COLOR = '#d4a017';
const NO_RUINS: number[] = [];
/** One display frame of the manual clock (60 fps). */
const FRAME_MS = 1000 / 60;
/** Frames of history kept per dot for the trails overlay (1 s). */
const TRAIL = 60;
type Engine = 'blocks' | 'real';

const men = (army: ArmyStack[]) => army.reduce((a, s) => a + Math.max(0, s.count), 0);
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

const params = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
const intParam = (k: string, d: number, max: number) => {
  const v = Number(params.get(k));
  return params.has(k) && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.round(v))) : d;
};
/** Run-length code of a ground grid, so the real ground read from the map can be saved as a test fixture (dump=1). */
const rle = (a: ArrayLike<number>) => {
  const out: number[] = [];
  for (let i = 0; i < a.length;) { let j = i; while (j < a.length && a[j] === a[i]) j++; out.push(a[i], j - i); i = j; }
  return out;
};
const START = {
  preset: intParam('preset', 1, PRESETS.length - 1),
  spot: intParam('spot', 0, SPOTS.length - 1),
  engine: (params.get('engine') === 'real' ? 'real' : 'blocks') as Engine,
  seed: intParam('seed', 1, 1e9),
  speed: Math.max(1, intParam('speed', 1, 32)),
  manual: params.get('clock') === 'manual',
  quality: QUALITIES.find(q => q === params.get('q')?.toUpperCase()),
  panel: params.get('panel') !== '0',
};

/** Recent positions of every dot, drawn as fading lines so each soldier's path can be read on a still frame. */
class Trails {
  x = new Float32Array(0);
  y = new Float32Array(0);
  n = 0;
  head = 0;
  filled = 0;
  record(sim: BattleSim) {
    const ps = sim.particles;
    if (ps.length !== this.n) { this.n = ps.length; this.x = new Float32Array(this.n * TRAIL); this.y = new Float32Array(this.n * TRAIL); this.head = 0; this.filled = 0; }
    const o = this.head * this.n;
    for (let i = 0; i < this.n; i++) { this.x[o + i] = ps[i].dead ? NaN : ps[i].x; this.y[o + i] = ps[i].dead ? NaN : ps[i].y; }
    this.head = (this.head + 1) % TRAIL;
    this.filled = Math.min(TRAIL, this.filled + 1);
  }
  clear() { this.filled = 0; }
}

export const MapBattlePage = () => {
  const [spot, setSpot] = useState(START.spot);
  const [preset, setPreset] = useState(START.preset);
  const [engineKind, setEngineKind] = useState<Engine>(START.engine);
  const quality = useGameStore(s => s.settings.graphics);
  const [speed, setSpeed] = useState(START.speed);
  const [paused, setPaused] = useState(false);
  const [manual, setManual] = useState(START.manual);
  const [panel, setPanel] = useState(START.panel);
  const [showTrails, setShowTrails] = useState(false);
  const [seed, setSeedState] = useState(START.seed);
  const [phase, setPhase] = useState<'DEPLOYMENT' | 'COMBAT' | 'RESULTS'>('DEPLOYMENT');
  const [editing, setEditing] = useState(true);
  const [live, setLive] = useState<LiveBattle | null>(null);
  const [ground, setGround] = useState<GroundData | null>(null);
  const [now, setNow] = useState<{ player: ArmyStack[]; enemy: ArmyStack[]; engagements: Engagement[]; ruins: number[] } | null>(null);
  const [stats, setStats] = useState({ tickMs: 0, maxTickMs: 0, frameMs: 0, maxFrameMs: 0, dots: 0 });
  const [lastCheck, setLastCheck] = useState<FrameMetrics | null>(null);
  const [disorder, setDisorder] = useState(0.06);
  const [preparing, setPreparing] = useState<string | null>(null);
  const prepSeq = useRef(0);
  const liveRef = useRef<LiveBattle | null>(null);
  const trailsCanvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => { if (START.quality) useGameStore.setState(st => ({ settings: { ...st.settings, graphics: START.quality! } })); }, []);

  const armies = useMemo(() => {
    const p = PRESETS[preset];
    return buildArmies(makeScenario(p.composition, p.size, p.enemy, 'hd', 'ULTRA'));
  }, [preset]);

  const field: Battlefield = useMemo(() => {
    const s = SPOTS[spot];
    // The campaign's own field size for the old blocks (lib/battle/battlefield.ts suggestFieldSize, the larger host);
    // the real-size host gets the field the real-size mode suggests.
    const size = engineKind === 'real' ? suggestHostField(armies.player, armies.enemy) : suggestFieldSize(Math.max(men(armies.player), men(armies.enemy)));
    return makeField(s.name, s.lng, s.lat, s.bearing, size.widthM, size.depthM);
  }, [spot, armies, engineKind]);

  const engine = useMemo(() => {
    const size = { widthM: field.place.widthM, depthM: field.place.depthM };
    if (engineKind === 'real') {
      const places = { ...autoHostDeploy(armies.player, 'PLAYER', size), ...autoHostDeploy(armies.enemy, 'ENEMY', size) };
      return toEngine(places, size);
    }
    // As lib/store/battleStore.ts initBattle: the game's two rows on the field, no shapes.
    return { positions: { ...autoDeploy(armies.player, 'PLAYER', size), ...autoDeploy(armies.enemy, 'ENEMY', size) }, shapes: undefined };
  }, [field, armies, engineKind]);

  // Movement checks and trails for the manual clock.
  const check = useRef<{ motion: MotionCheck; log: MotionLog; win: MotionLog; trails: Trails; tickAcc: number; simMs: number; flushed: boolean } | null>(null);

  // A new army, place or engine: back to the start.
  useEffect(() => {
    prepSeq.current++;
    if (liveRef.current?.sim.crowd.flow instanceof SwarmCrowd) liveRef.current.sim.crowd.flow.dispose();
    liveRef.current = null;
    check.current = null;
    setPreparing(null);
    setLive(null); setNow(null); setGround(null); setPhase('DEPLOYMENT'); setEditing(true); setPaused(false); setLastCheck(null);
  }, [field, engine, seed]);

  const setQuality = (q: GraphicsQuality) => useGameStore.setState(st => ({ settings: { ...st.settings, graphics: q } }));

  /** The ground has been read from the map (after FIGHT): the battle starts on it. */
  const onGround = useCallback((g: GroundData) => {
    setGround(g);
    // The bench draws every man (Boris, 2026-12-06: "draw 500k and 500k dots"): no graphics cap on real-size battles,
    // and a battle bigger than the free walk's own engine can carry (SWARM_FROM men) runs on the mass free walk
    // (lib/battle/swarm.ts), whatever the address says. The panel says which.
    const total = men(armies.player) + men(armies.enemy);
    const useSwarm = engineKind === 'real' && total > SWARM_FROM;
    MOTION.allDots = engineKind === 'real';
    MOTION.swarm = URL_MOTION.swarm || useSwarm;
    MOTION.flow = URL_MOTION.flow || MOTION.swarm;
    MOTION.ownCount = URL_MOTION.ownCount || MOTION.flow;

    const finishStart = (battle: LiveBattle) => {
      liveRef.current = battle;
      battle.sim.crowd.lines.disorder = disorder;
      const mPerPx = field.place.widthM / field.place.fieldWidth;
      check.current = { motion: new MotionCheck(mPerPx, battle.nav?.g ?? null), log: new MotionLog(), win: new MotionLog(), trails: new Trails(), tickAcc: 0, simMs: 0, flushed: false };
      setLive(battle);
      setNow({ player: battle.armies.PLAYER, enemy: battle.armies.ENEMY, engagements: [], ruins: [] });
      setPreparing(null);
      setPhase('COMBAT');
      // dump=1: save this real ground as a fixture for `npm run battle:motion` (dev server endpoint in vite.config.ts).
      if (params.has('dump')) {
        const s = SPOTS[spot];
        const name = `${s.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase()}-${field.place.widthM}x${field.place.depthM}`;
        const body = JSON.stringify({
          spot: s, widthM: field.place.widthM, depthM: field.place.depthM, cols: g.cols, rows: g.rows, cell: g.cell,
          kind: rle(g.kind), owner: rle(g.owner), buildings: g.buildings.map(x => [x.id, +x.h.toFixed(1), Math.round(x.area), +x.x.toFixed(1), +x.y.toFixed(1)]),
        });
        fetch(`/__nd/save-ground?name=${name}`, { method: 'POST', body }).then(r => r.text()).then(t => console.info('ground fixture', name, t));
      }
    };

    if (manual || !useSwarm) {
      finishStart(new LiveBattle({
        player: armies.player, enemy: armies.enemy, positions: engine.positions, shapes: engine.shapes, seed,
        quality: useGameStore.getState().settings.graphics, playerColor: PLAYER_COLOR, enemyColor: ENEMY_COLOR,
        field: geometryOf(field), ground: g,
      }));
      return;
    }

    const seq = ++prepSeq.current;
    setPreparing(`Deploying ${fmt(total)} soldiers…`);
    requestAnimationFrame(() => setTimeout(() => {
      if (prepSeq.current !== seq) return;
      const battle = new LiveBattle({
        player: armies.player, enemy: armies.enemy, positions: engine.positions, shapes: engine.shapes, seed,
        quality: useGameStore.getState().settings.graphics, playerColor: PLAYER_COLOR, enemyColor: ENEMY_COLOR,
        field: geometryOf(field), ground: g,
      });
      const flow = battle.sim.crowd.flow;
      if (flow instanceof SwarmCrowd) {
        const gl = view()?.layer.getGl?.() ?? null;
        if (gl) flow.attachGl(gl);
        flow.prepare(battle.sim.particles, battle.sim.formations, battle.nav);
        if (!flow.poolReady) {
          setPreparing(`Starting ${flow.threads} battle threads…`);
          const start = performance.now();
          const poll = () => {
            if (prepSeq.current !== seq) { flow.dispose(); return; }
            if (flow.poolReady || performance.now() - start >= 300) {
              finishStart(battle);
              return;
            }
            setTimeout(poll, 20);
          };
          setTimeout(poll, 20);
          return;
        }
      }
      if (prepSeq.current !== seq) {
        if (flow instanceof SwarmCrowd) flow.dispose();
        return;
      }
      finishStart(battle);
    }, 0));
  }, [armies, engine, engineKind, field, manual, seed, spot, disorder]);

  const fight = useCallback(() => {
    if (!manual) setPreparing('Reading Riga ground…');
    setEditing(false);
  }, [manual]);

  // Battle clock: one tick per 100 ms at 1x, more at higher speeds (as the game's battle store does).
  const timing = useRef({ sum: 0, n: 0, max: 0 });
  const stepTicks = useCallback((ticks: number) => {
    const battle = liveRef.current;
    if (!battle || battle.ended) return;
    let frame = null;
    const fell: number[] = [];
    const sw = battle.sim.crowd.flow instanceof SwarmCrowd ? battle.sim.crowd.flow : null;
    try {
      for (let k = 0; k < ticks && !battle.ended; k++) {
        sw?.setDeferReadback(k + 1 < ticks && (ticks <= 32 || (k & 7) !== 7));
        const t0 = performance.now();
        frame = battle.step(true);
        const ms = performance.now() - t0;
        timing.current.sum += ms; timing.current.n++; timing.current.max = Math.max(timing.current.max, ms);
        if (frame) fell.push(...frame.collapsed);
      }
    } finally {
      sw?.setDeferReadback(false);
    }
    if (frame) setNow(prev => ({ player: frame!.player, enemy: frame!.enemy, engagements: frame!.engagements, ruins: fell.length ? [...(prev?.ruins ?? []), ...fell] : (prev?.ruins ?? []) }));
    if (battle.ended) setPhase('RESULTS');
  }, []);
  useEffect(() => {
    if (phase !== 'COMBAT' || paused || manual) return;
    const id = setInterval(() => stepTicks(speed), RULES.tickMs);
    return () => clearInterval(id);
  }, [phase, paused, speed, stepTicks, manual]);

  const view = () => (window as unknown as { __mapBattleView?: { map: maplibregl.Map; sim: () => BattleSim | null; layer: { lastDrawn: () => number; advanceEffects: (t: number, m: number) => void; advanceDebris: (ms: number) => void; getGl?: () => WebGL2RenderingContext | null } } }).__mapBattleView;

  /** Draw the trails (each dot's last second) over the map, in screen px. */
  const drawTrails = useCallback(() => {
    const cv = trailsCanvas.current;
    const v = view();
    const c = check.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!showTrails || !v || !c || c.trails.filled < 2) return;
    const sim = v.sim();
    if (!sim) return;
    // Field px -> screen px is affine in a top-down view: three projected corners give it.
    const mapping = new FieldMapping(field.place);
    const W = field.place.fieldWidth, H = field.place.fieldHeight;
    const p0 = v.map.project(mapping.toLngLat(0, 0) as [number, number]);
    const px = v.map.project(mapping.toLngLat(W, 0) as [number, number]);
    const py = v.map.project(mapping.toLngLat(0, H) as [number, number]);
    const ax = (px.x - p0.x) / W, bx = (px.y - p0.y) / W, ay = (py.x - p0.x) / H, by = (py.y - p0.y) / H;
    const T = c.trails;
    ctx.lineWidth = 1;
    for (let i = 0; i < T.n; i++) {
      const p = sim.particles[i];
      if (!p || p.dead) continue;
      const sx = p0.x + ax * p.x + ay * p.y, sy = p0.y + bx * p.x + by * p.y;
      if (sx < -20 || sy < -20 || sx > w + 20 || sy > h + 20) continue;
      ctx.strokeStyle = p.team === 'PLAYER' ? 'rgba(255,120,120,0.85)' : 'rgba(255,230,120,0.85)';
      ctx.beginPath();
      let started = false;
      for (let k = T.filled - 1; k >= 0; k--) {
        const slot = ((T.head - 1 - k) % TRAIL + TRAIL) % TRAIL;
        const fx = T.x[slot * T.n + i], fy = T.y[slot * T.n + i];
        if (Number.isNaN(fx)) { started = false; continue; }
        const qx = p0.x + ax * fx + ay * fy, qy = p0.y + bx * fx + by * fy;
        if (!started) { ctx.moveTo(qx, qy); started = true; } else ctx.lineTo(qx, qy);
      }
      ctx.stroke();
    }
  }, [showTrails, field]);
  useEffect(() => { drawTrails(); }, [drawTrails]);

  /** Manual clock: `ms` of battle in fixed 60 fps frames, rules ticks every 100 ms, checks every frame. */
  const stepManual = useCallback((ms: number) => {
    const battle = liveRef.current;
    const v = view();
    const c = check.current;
    if (!battle || !v || !c) return null;
    setManual(true);
    const sim = battle.sim;
    const qc = { maxEffects: 2000 };
    const onDeath = (victim: BattleParticle) => sim.fx.gore.add(victim.x, victim.y, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, victim.color32);
    const frames = Math.max(1, Math.round(ms / FRAME_MS));
    let frame = null;
    const fell: number[] = [];
    let m: FrameMetrics | null = null;
    for (let k = 0; k < frames; k++) {
      c.tickAcc += FRAME_MS * speed;
      while (c.tickAcc >= RULES.tickMs - 1e-6 && !battle.ended) {
        frame = battle.step(true);
        if (frame) fell.push(...frame.collapsed);
        c.tickAcc -= RULES.tickMs;
      }
      // After a rout the beaten side runs (components/modals/BattleModal.tsx routingTeam); no dot outlives the result.
      const routing = battle.ended && battle.reason === 'ROUTED' ? (battle.winner === 'PLAYER' ? 'ENEMY' : 'PLAYER') : null;
      if (battle.ended && !c.flushed) { sim.flushKills(onDeath); c.flushed = true; }
      // As components/battle/MapBattleView.tsx's frame loop does: the soldiers step every display frame (x playback speed).
      sim.step(FRAME_MS * speed, Math.min(1, FRAME_MS / (RULES.tickMs * 0.8)), routing, onDeath);
      v.layer.advanceEffects(0.3 * speed, qc.maxEffects);
      v.layer.advanceDebris(FRAME_MS * speed);
      c.simMs += FRAME_MS * speed;
      m = c.motion.sample(sim, c.simMs / 1000, FRAME_MS * speed);
      c.log.add(m);
      c.win.add(m);
      c.trails.record(sim);
    }
    if (frame) setNow(prev => ({ player: frame!.player, enemy: frame!.enemy, engagements: frame!.engagements, ruins: fell.length ? [...(prev?.ruins ?? []), ...fell] : (prev?.ruins ?? []) }));
    if (battle.ended) setPhase('RESULTS');
    setLastCheck(m);
    v.map.triggerRepaint();
    requestAnimationFrame(drawTrails);
    return m;
  }, [speed, drawTrails]);

  // ---- cameras: whole field from straight above, or a close-up ----
  const camIndex = useRef(0);
  const camera = useCallback((kind: 'top' | 'front' | 'block' | 'worst' | 'in' | 'out') => {
    const v = view();
    if (!v) return;
    const map = v.map;
    map.setMaxZoom(22.5);
    const mapping = new FieldMapping(field.place);
    const w = map.getContainer().clientWidth || 1280;
    const sim = v.sim();
    const close = 21;
    if (kind === 'in' || kind === 'out') { map.jumpTo({ zoom: map.getZoom() + (kind === 'in' ? 0.5 : -0.5) }); return; }
    if (kind === 'top' || !sim) {
      map.jumpTo({ center: mapping.toLngLat(field.place.fieldWidth / 2, field.place.fieldHeight / 2), zoom: fitZoom(field.place, w) + 0.1, pitch: 0, bearing: field.place.bearing });
      return;
    }
    const alive = sim.formations.filter(f => f.live > 0);
    if (kind === 'block') {
      if (!alive.length) return;
      const f = alive[camIndex.current++ % alive.length];
      const back = depthOf(f) / 2;
      map.jumpTo({ center: mapping.toLngLat(f.x - f.fx * back, f.y - f.fy * back), zoom: close, pitch: 0, bearing: field.place.bearing });
      return;
    }
    if (kind === 'worst') {
      const fl = check.current?.log.flagged;
      const at = lastCheck?.worstAt ?? (fl && fl.length ? fl[fl.length - 1] : null);
      if (at) map.jumpTo({ center: mapping.toLngLat(at.x, at.y), zoom: close + 0.5, pitch: 0, bearing: field.place.bearing });
      return;
    }
    // The front: the closest pair of ground melee blocks of the two sides, between their front edges.
    let best = Infinity, cx = field.place.fieldWidth / 2, cy = field.place.fieldHeight / 2;
    for (const a of alive) for (const b of alive) {
      if (a.team !== 'PLAYER' || b.team !== 'ENEMY' || a.isFlying || b.isFlying || a.role !== 'MELEE' || b.role !== 'MELEE') continue;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d < best) { best = d; cx = (a.x + b.x) / 2; cy = (a.y + b.y) / 2; }
    }
    map.jumpTo({ center: mapping.toLngLat(cx, cy), zoom: close, pitch: 0, bearing: field.place.bearing });
  }, [field, lastCheck]);
  useEffect(() => {
    const v = view();
    if (!v) return;
    const redraw = () => drawTrails();
    v.map.on('move', redraw);
    return () => { v.map.off('move', redraw); };
  }, [drawTrails, live]);

  /** Bring down the buildings round the middle of the view (through the siege rule), to look at destruction at once. */
  const topple = useCallback(() => {
    const battle = liveRef.current;
    const v = view();
    if (!battle?.ruins || !v) return;
    const mapping = new FieldMapping(field.place);
    const c = v.map.getCenter();
    const p = mapping.fromLngLat(c.lng, c.lat);
    const r = 30 / mapping.metresPerPx;
    battle.ruins.siege({ l: p.x - r, r: p.x + r, t: p.y - r, b: p.y + r }, 1e9, 1);
  }, [field]);

  // Frame time and dots drawn, a few times a second.
  useEffect(() => {
    let raf = 0, last = 0, sum = 0, n = 0, max = 0, ui = 0;
    const loop = (t: number) => {
      if (last) { const dt = t - last; sum += dt; n++; max = Math.max(max, dt); ui += dt; }
      last = t;
      if (ui > 500) {
        const tm = timing.current;
        setStats({ frameMs: n ? sum / n : 0, maxFrameMs: max, tickMs: tm.n ? tm.sum / tm.n : 0, maxTickMs: tm.max, dots: view()?.layer.lastDrawn() ?? 0 });
        sum = 0; n = 0; max = 0; ui = 0; timing.current = { sum: 0, n: 0, max: 0 };
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const snapshot = useCallback(() => {
    const b = liveRef.current;
    const c = check.current;
    const win = c?.win.summary() ?? null;
    if (c) c.win = new MotionLog();
    return {
      engine: engineKind, motion: MOTION, disorder, preset: PRESETS[preset].label, spot: SPOTS[spot].name, seed, phase, manual,
      field: `${field.place.widthM} x ${field.place.depthM} m`, quality: useGameStore.getState().settings.graphics,
      ground: ground ? { cells: ground.cols * ground.rows, cellM: +(ground.cell * geometryOf(field).mPerPx).toFixed(2), buildings: ground.buildings.length } : null,
      seconds: b ? +(b.elapsedMs / 1000).toFixed(1) : 0, ended: b?.ended ?? false, winner: b?.winner, reason: b?.reason,
      men: b ? { player: men(b.armies.PLAYER), enemy: men(b.armies.ENEMY) } : { player: men(armies.player), enemy: men(armies.enemy) },
      blocks: b ? b.sim.formations.filter(f => f.live > 0).map(f => `${f.team[0]}:${f.defId}:${f.state}:${f.live}`) : [],
      frame: lastCheck, sinceLastSnapshot: win, wholeRun: c?.log.summary() ?? null,
    };
  }, [engineKind, preset, spot, seed, phase, manual, field, ground, armies, lastCheck, disorder]);

  useEffect(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__OHMYGAME_PLAYTEST__ = {
      snapshot,
      step: (ms: number) => stepManual(ms),
      setSeed: (s: number) => setSeedState(Math.round(s)),
      reset: () => setSeedState(s => s), // the battle restarts from deployment when the seed, place or army change
    };
    w.__hostBattle = {
      presets: PRESETS.map(p => p.label), spots: SPOTS.map(s => s.name),
      setPreset, setSpot, setQuality, fight, setSpeed, setPaused, setEngineKind, camera, stepManual, snapshot,
      advance: (seconds: number) => stepTicks(Math.round((seconds * 1000) / RULES.tickMs)),
      state: snapshot,
    };
  }, [snapshot, stepManual, fight, stepTicks, camera]);

  // Hero spells (switched on with ?fx=v2), as in the game's battle screen.
  const casting = FX_V2 && phase === 'COMBAT' && live && !live.ended ? live : null;
  const spells = useSpellCasting(casting);

  const player = now?.player ?? armies.player;
  const enemy = now?.enemy ?? armies.enemy;
  const b = live;
  const status = b ? `${Math.floor(b.elapsedMs / 60000)}:${String(Math.floor((b.elapsedMs / 1000) % 60)).padStart(2, '0')} of battle` : editing ? 'Press Fight: the ground is read from the map, then the battle starts.' : 'Reading the ground…';
  const btn = 'px-2 py-1 rounded border border-gray-600 hover:border-yellow-500';

  return (
    <div className="fixed inset-0 bg-black text-gray-200">
      <MapBattleView
        playerArmy={player} enemyArmy={enemy} isPaused={paused || manual} playerColor={PLAYER_COLOR} enemyColor={ENEMY_COLOR}
        phase={phase} deploymentPositions={engine.positions} onUpdatePosition={() => {}} engagements={now?.engagements ?? []}
        playbackSpeed={speed} routingTeam={null} selectedUid={null} onSelectStack={() => {}} field={field}
        editingField={editing} onGround={onGround} ruins={NO_RUINS} battleRuins={now?.ruins ?? NO_RUINS} ground={ground}
        liveSim={live?.sim ?? null} shapes={engine.shapes} aim={spells.aim}
      />
      <canvas ref={trailsCanvas} className="absolute inset-0 w-full h-full pointer-events-none z-10" />
      {casting && (
        <div className="absolute bottom-14 left-0 right-0 z-20 flex justify-center px-2 pointer-events-none">
          <div className="pointer-events-auto max-w-full"><SpellBar battle={casting} armed={spells.armed} onArm={spells.setArmed} /></div>
        </div>
      )}
      {preparing && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/65 pointer-events-none">
          <div className="flex items-center gap-3 px-4 py-3 rounded-lg bg-black/90 border border-gray-700 text-sm text-yellow-400 shadow-xl">
            <span className="inline-block w-4 h-4 rounded-full border-2 border-yellow-500 border-t-transparent animate-spin" />
            <span>{preparing}</span>
          </div>
        </div>
      )}
      <div className="absolute right-3 top-3 z-20 flex flex-col gap-1 text-xs">
        <button data-testid="panel" className={`${btn} bg-black/80`} onClick={() => setPanel(p => !p)}>{panel ? 'Hide panel' : 'Panel'}</button>
        <button data-testid="cam-top" className={`${btn} bg-black/80`} onClick={() => camera('top')}>Top view</button>
        <button data-testid="cam-front" className={`${btn} bg-black/80`} onClick={() => camera('front')}>Close-up: front</button>
        <button data-testid="cam-block" className={`${btn} bg-black/80`} onClick={() => camera('block')}>Close-up: next block</button>
        <button data-testid="cam-worst" className={`${btn} bg-black/80`} onClick={() => camera('worst')}>Close-up: worst dot</button>
        <div className="flex gap-1">
          <button data-testid="cam-in" className={`${btn} bg-black/80 flex-1`} onClick={() => camera('in')}>+</button>
          <button data-testid="cam-out" className={`${btn} bg-black/80 flex-1`} onClick={() => camera('out')}>−</button>
        </div>
        <button data-testid="trails" className={`${btn} bg-black/80 ${showTrails ? 'text-yellow-400 border-yellow-500' : ''}`} onClick={() => setShowTrails(t => !t)}>Trails (last 1 s)</button>
        {live && <button data-testid="topple" className={`${btn} bg-black/80`} onClick={topple}>Collapse buildings here</button>}
        {manual && <button data-testid="step" className={`${btn} bg-black/80`} onClick={() => stepManual(FRAME_MS)}>Step 1 frame</button>}
      </div>
      {panel && (
      <div className="absolute left-3 top-3 z-20 w-[min(440px,calc(100vw-24px))] bg-black/80 border border-gray-700 rounded-lg p-3 text-xs space-y-2">
        <div className="font-bold text-red-400">Battle test bench · live engine, real Riga ground</div>
        <div className="flex gap-2">
          <select data-testid="engine" className="flex-1 bg-black border border-gray-700 rounded p-1" value={engineKind} onChange={e => setEngineKind(e.target.value as Engine)}>
            <option value="blocks">Campaign battles (fixed-size blocks)</option>
            <option value="real">Real size (?realhost)</option>
          </select>
        </div>
        <select data-testid="preset" className="w-full bg-black border border-gray-700 rounded p-1" value={preset} onChange={e => setPreset(+e.target.value)}>
          {PRESETS.map((p, i) => <option key={p.label} value={i}>{p.label}</option>)}
        </select>
        <div className="flex gap-2">
          <select data-testid="spot" className="flex-1 bg-black border border-gray-700 rounded p-1" value={spot} onChange={e => setSpot(+e.target.value)}>
            {SPOTS.map((s, i) => <option key={s.name} value={i}>{s.name}</option>)}
          </select>
          <select className="bg-black border border-gray-700 rounded p-1" value={quality} onChange={e => setQuality(e.target.value as GraphicsQuality)} title="Soldiers drawn (graphics setting)">
            {QUALITIES.map(q => <option key={q} value={q}>{q}</option>)}
          </select>
        </div>
        <div className="flex gap-1 flex-wrap items-center">
          <button data-testid="fight" className="px-3 py-1 rounded bg-red-900 border border-red-700 disabled:opacity-40" disabled={!editing} onClick={fight}>Fight</button>
          <button className="px-3 py-1 rounded border border-gray-600" onClick={() => setPaused(p => !p)}>{paused ? 'Resume' : 'Pause'}</button>
          {SPEEDS.map(s => <button key={s} className={`px-2 py-1 rounded border ${s === speed ? 'border-yellow-500 text-yellow-400' : 'border-gray-700'}`} onClick={() => setSpeed(s)}>{s}×</button>)}
        </div>
        <div className="text-gray-400">
          Field {fmt(field.place.widthM)} × {fmt(field.place.depthM)} m · undead {fmt(men(player))} vs {fmt(men(enemy))} · seed {seed}{manual ? ' · manual clock' : ''}
        </div>
        <div className="text-gray-400">
          {fmt(stats.dots)} dots drawn{!MOTION.swarm && stats.dots > 0 && stats.dots < men(player) + men(enemy) ? ` (1 per ${Math.round((men(player) + men(enemy)) / stats.dots)} men; every man drawn only with ?motion=swarm)` : ''} · frame {stats.frameMs.toFixed(1)} ms (worst {stats.maxFrameMs.toFixed(0)}) · battle tick {stats.tickMs.toFixed(1)} ms (worst {stats.maxTickMs.toFixed(0)})
        </div>
        {ground && <div className="text-gray-400">Ground: {fmt(ground.buildings.length)} buildings, {fmt(ground.cols * ground.rows)} cells of {(ground.cell * geometryOf(field).mPerPx).toFixed(1)} m · fallen {b?.ruins?.fallen.length ?? 0}</div>}
        <div className="text-gray-400">
          Soldier movement: <span className={MOTION.lines || MOTION.flow ? 'text-green-400' : 'text-gray-300'}>{MOTION.swarm ? (URL_MOTION.swarm ? 'mass free walk, every man one dot (trial, ?motion=swarm)' : `mass free walk, every man one dot (over ${fmt(SWARM_FROM)} men the bench always uses it)`) : MOTION.flow ? (MOTION.formed ? 'formed in the open, free walk in tight places (trial, ?motion=flow; &form=off for free walk only)' : 'free walk (trial, ?motion=flow&form=off)') : MOTION.lines ? 'keep their place (trial, ?motion=lines)' : 'current crowd'}</span>
          {MOTION.ownCount ? ' · own count' : ''}{MOTION.streetFix ? ' · street fix' : ''}
        </div>
        {MOTION.swarm && (() => {
          // Mass free walk (lib/battle/swarm.ts): how many threads walk the men and what one rules step costs.
          const sw = b?.sim.crowd.flow;
          const iso = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
          const t = sw instanceof SwarmCrowd && sw.timing.ticks > 0 ? sw.timing : null;
          return (
            <div data-testid="swarm-info" className="text-gray-400">
              Mass free walk (?motion=swarm{MOTION.far4 ? '&far=4' : ''}): shared memory <span className={iso ? 'text-green-400' : 'text-red-400'}>{iso ? 'on' : 'off'}</span>
              {sw instanceof SwarmCrowd ? (sw.gpuActive ? <> · <span className="text-cyan-400">GPU 1:1 (WebGL2)</span></> : ` · ${sw.threads} thread${sw.threads > 1 ? 's' : ''} (${sw.workersReady} workers ready)`) : ''}
              {t ? ` · walk ${(t.walk / t.ticks).toFixed(1)} ms, grids ${(t.book / t.ticks).toFixed(1)} ms, route maps ${(t.fields / t.ticks).toFixed(1)} ms per step · per frame: dots ${(t.present / Math.max(1, t.frames)).toFixed(1)} ms, layer fill ${(((view()?.layer as unknown as { lastFillMs?: () => number } | undefined)?.lastFillMs?.() ?? 0)).toFixed(1)} ms` : ''}
            </div>
          );
        })()}
        {MOTION.lines && (
          <label className="flex items-center gap-2 text-gray-400">
            Disorder {disorder.toFixed(2)}
            <input data-testid="disorder" type="range" min={0} max={0.5} step={0.01} value={disorder} className="flex-1"
              onChange={e => { const v = +e.target.value; setDisorder(v); if (live) live.sim.crowd.lines.disorder = v; }} />
          </label>
        )}
        {lastCheck && (
          <div className="text-gray-300 font-mono leading-tight">
            jumps {lastCheck.teleports} (fastest {lastCheck.maxMps} m/s) · zig-zag {lastCheck.jitterPct}% · overlap {lastCheck.overlapPct}% · in buildings {lastCheck.inWall}
            <br />ranks ±{lastCheck.rankRmsP95} · speed spread {lastCheck.speedCvMax} · block step {lastCheck.anchorStepMaxM} m
          </div>
        )}
        <div className="text-yellow-500">{status}{b?.ended ? ` · ${b.winner === 'PLAYER' ? 'undead win' : b.winner === 'ENEMY' ? 'the living win' : 'no winner'} (${(b.reason ?? '').toLowerCase()})` : ''}</div>
      </div>
      )}
    </div>
  );
};
