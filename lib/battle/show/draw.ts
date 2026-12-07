/**
 * Draws the show layer (unit strokes and hero spells) on a 2D canvas. Picture only, no state, no Math.random().
 *
 * The same code serves the flat canvas and the map view: a `View` turns field px into screen px. Spells are laid on the
 * ground (circles squashed by the camera tilt) and anything with height rises straight up the screen.
 */
import type { ProjectilePool } from '../effects';
import { CHARGE_S, spellDef } from '../spells';
import { THEMES, type Theme } from './defs';
import type { Act, Cast, Pt, ShowState } from './state';

export interface View {
  /** Field px -> screen px (on the ground). */
  p: (x: number, y: number) => [number, number];
  /** Screen px per metre across the view. */
  ppm: number;
  /** How much a ground circle is squashed up the screen (1 = looking straight down). */
  squash: number;
  /** Screen px per metre of height. */
  lift: number;
}

type Ctx = CanvasRenderingContext2D;
type Path = (u: number) => [number, number];
const TAU = Math.PI * 2;

const h1 = (n: number) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const h2 = (a: number, b: number) => h1(a * 57.31 + b * 131.73 + 0.5);
const cl = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const seg = (t: number, a: number, b: number) => cl((t - a) / (b - a));
const eo = (x: number) => 1 - (1 - x) ** 3;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const fr1 = (x: number) => ((x % 1) + 1) % 1;
const rgba = (hex: string, a: number) => { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${cl(a)})`; };

const puffs = new Map<string, HTMLCanvasElement>();
const puff = (col: string) => {
  let c = puffs.get(col);
  if (!c) {
    c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d')!, r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, rgba(col, 1)); r.addColorStop(0.35, rgba(col, 0.6)); r.addColorStop(1, rgba(col, 0));
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    puffs.set(col, c);
  }
  return c;
};
const glow = (ctx: Ctx, x: number, y: number, r: number, col: string, a: number, add = true) => {
  if (a <= 0.01 || r <= 0.3) return;
  const pa = ctx.globalAlpha;
  ctx.globalAlpha = pa * Math.min(1, a);
  if (add) ctx.globalCompositeOperation = 'lighter';
  ctx.drawImage(puff(col), x - r, y - r, r * 2, r * 2);
  ctx.globalAlpha = pa;
  ctx.globalCompositeOperation = 'source-over';
};
const ring = (ctx: Ctx, x: number, y: number, rx: number, ry: number, col: string, a: number, lw: number) => {
  if (a <= 0.01 || rx <= 0.3) return;
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = rgba(col, a); ctx.lineWidth = lw;
  ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, TAU); ctx.stroke();
  ctx.globalCompositeOperation = 'source-over';
};
const line = (ctx: Ctx, x1: number, y1: number, x2: number, y2: number, col: string, a: number, lw: number, add = false) => {
  if (a <= 0.01) return;
  if (add) ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = rgba(col, a); ctx.lineWidth = lw; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  ctx.globalCompositeOperation = 'source-over';
};

/** One small piece of the theme's stuff, `s` px across, pointing along `ang`. */
const mote = (ctx: Ctx, th: Theme, x: number, y: number, s: number, ang: number, a: number, sd: number, T: number) => {
  if (a <= 0.03) return;
  a = Math.min(1, a);
  const m = th.mote;
  if (m === 'smoke') {
    if (th.rim! > 1) glow(ctx, x, y, s * 3.2, th.hot, a * 0.4);
    glow(ctx, x, y, s * 2.6, th.puffc!, a * th.puffa!, false);
    glow(ctx, x, y, s, th.rim! > 1 ? th.core : th.hot, a * 0.55);
    return;
  }
  if (m === 'flame') { glow(ctx, x, y, s * 2.4, th.mid, a * 0.6); glow(ctx, x, y, s * 1.35, th.hot, a * 0.9); glow(ctx, x, y, s * 0.6, th.core, a); return; }
  if (m === 'wisp') {
    for (let j = 3; j >= 1; j--) glow(ctx, x - Math.cos(ang) * j * s * 0.9, y - Math.sin(ang) * j * s * 0.9, s * (1.5 - j * 0.25), th.mid, a * (0.6 - j * 0.14));
    glow(ctx, x, y, s * 1.7, th.hot, a); glow(ctx, x, y, s * 0.85, th.core, a);
    return;
  }
  ctx.save(); ctx.translate(x, y); ctx.globalAlpha *= a;
  if (m === 'drop') {
    ctx.rotate(ang); ctx.fillStyle = th.mid;
    ctx.beginPath(); ctx.moveTo(s * 1.1, 0); ctx.quadraticCurveTo(s * 0.7, s * 0.85, -s * 1.8, 0); ctx.quadraticCurveTo(s * 0.7, -s * 0.85, s * 1.1, 0); ctx.fill();
    ctx.fillStyle = th.core; ctx.fillRect(s * 0.2, -s * 0.35, s * 0.35, s * 0.35);
  } else if (m === 'shard') {
    ctx.rotate(ang); ctx.fillStyle = th.mid;
    ctx.beginPath(); ctx.moveTo(s * 1.9, 0); ctx.lineTo(s * 0.2, s * 0.6); ctx.lineTo(-s * 1.3, 0); ctx.lineTo(s * 0.2, -s * 0.6); ctx.closePath(); ctx.fill();
    ctx.fillStyle = th.hot; ctx.beginPath(); ctx.moveTo(s * 1.9, 0); ctx.lineTo(s * 0.2, -s * 0.6); ctx.lineTo(-s * 1.3, 0); ctx.closePath(); ctx.fill();
  } else if (m === 'blade') {
    ctx.rotate(ang); ctx.fillStyle = th.hot;
    ctx.beginPath(); ctx.moveTo(-s * 0.3, -s * 1.5); ctx.quadraticCurveTo(s * 1.9, 0, -s * 0.3, s * 1.5); ctx.quadraticCurveTo(s * 0.9, 0, -s * 0.3, -s * 1.5); ctx.fill();
  } else if (m === 'bat') {
    s *= 1.5; // at battle-camera distance a smaller bat reads as a tick mark
    const up = s * (0.25 + 0.95 * Math.sin(T * 26 + sd * 13));
    ctx.fillStyle = '#b3203f'; ctx.strokeStyle = 'rgba(18,6,10,0.9)'; ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.35); ctx.quadraticCurveTo(-s * 1.2, -s * 0.5 - up, -s * 2.1, -up * 0.6);
    ctx.lineTo(-s * 1.15, -s * 0.05); ctx.lineTo(-s * 0.7, s * 0.45); ctx.lineTo(0, s * 0.65);
    ctx.lineTo(s * 0.7, s * 0.45); ctx.lineTo(s * 1.15, -s * 0.05); ctx.lineTo(s * 2.1, -up * 0.6);
    ctx.quadraticCurveTo(s * 1.2, -s * 0.5 - up, 0, -s * 0.35); ctx.fill(); ctx.stroke();
  } else if (m === 'bone') {
    ctx.rotate(ang + T * 7 * (h1(sd) - 0.5)); ctx.lineCap = 'round';
    ctx.strokeStyle = th.hot; ctx.lineWidth = s * 0.55; ctx.beginPath(); ctx.moveTo(-s * 1.4, 0); ctx.lineTo(s * 1.4, 0); ctx.stroke();
    ctx.fillStyle = th.hot;
    for (const bx of [-1.5, 1.5]) for (const by of [-0.32, 0.32]) { ctx.beginPath(); ctx.arc(bx * s, by * s, s * 0.36, 0, TAU); ctx.fill(); }
  } else {
    ctx.fillStyle = rgba(th.mid, 0.55); ctx.strokeStyle = rgba(th.hot, 0.95); ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.arc(0, 0, s * 1.05, 0, TAU); ctx.fill(); ctx.stroke();
  }
  ctx.restore();
};

/** A ball of the theme's stuff: the charge over the hero, the head of a missile. */
const blob = (ctx: Ctx, th: Theme, x: number, y: number, r: number, a: number, T: number, sd = 1) => {
  if (a <= 0.01 || r <= 0.3) return;
  const b = th.body;
  if (b === 'light') { glow(ctx, x, y, r * 2.7, th.mid, a * 0.55); glow(ctx, x, y, r * 1.55, th.hot, a * 0.9); glow(ctx, x, y, r * 0.8, th.core, a); return; }
  if (b === 'liquid') {
    glow(ctx, x, y, r * 2.3, th.hot, a * 0.35);
    ctx.save(); ctx.globalAlpha *= a;
    ctx.fillStyle = th.deep; ctx.beginPath(); ctx.arc(x, y, r * 1.1, 0, TAU); ctx.fill();
    ctx.fillStyle = th.mid; ctx.beginPath(); ctx.arc(x, y, r * 0.85, 0, TAU); ctx.fill();
    ctx.restore();
    return;
  }
  if (b === 'smoke') {
    glow(ctx, x, y, r * 2.9, th.hot, a * 0.3 * (th.rim! + 0.5));
    for (let i = 0; i < 5; i++) { const an = T * 2 + i * 1.26 + sd; glow(ctx, x + Math.cos(an) * r * 0.45, y + Math.sin(an) * r * 0.45, r * 1.15, th.puffc!, a * th.puffa!, false); }
    return;
  }
  glow(ctx, x, y, r * 2.3, th.hot, a * 0.35);
  for (let i = 0; i < 7; i++) { const an = i * TAU / 7 + T * (b === 'swarm' ? 5 : 1.6) + sd; mote(ctx, th, x + Math.cos(an) * r * 0.65, y + Math.sin(an) * r * 0.55, Math.max(1.6, r * 0.46), an, a, i + sd, T); }
};

/** A stream along a path (missile tail, beam, ring, drain line, rising column). `len` is its rough length in px. */
const stream = (ctx: Ctx, th: Theme, path: Path, u0: number, u1: number, w: number, a: number, T: number, sd: number, len: number, flow = 1.5) => {
  if (a <= 0.01 || u1 - u0 <= 0.004 || w <= 0.2) return;
  const b = th.body, n = Math.max(3, Math.min(60, Math.ceil(((u1 - u0) * len) / 7)));
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) pts.push(path(lerp(u0, u1, i / n)));
  const stroke = (col: string, lw: number, al: number, add = false) => {
    ctx.globalCompositeOperation = add ? 'lighter' : 'source-over';
    ctx.strokeStyle = rgba(col, al * a); ctx.lineWidth = lw;
    ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.stroke();
  };
  ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (b === 'liquid') { stroke(th.hot, w * 1.9, 0.16, true); stroke(th.deep, w, 1); stroke(th.mid, w * 0.66, 1); stroke(th.core, w * 0.16, 0.7); }
  else if (b === 'light') { stroke(th.mid, w * 2.3, 0.22, true); stroke(th.mid, w * 1.3, 0.45, true); stroke(th.hot, w * 0.75, 0.9, true); stroke(th.core, w * 0.3, 1, true); }
  else if (b === 'smoke') { stroke(th.hot, w * 2.4, 0.2 * th.rim!, true); pts.forEach((p, i) => glow(ctx, p[0], p[1], w * (0.75 + 0.35 * h2(i, sd)), th.puffc!, a * th.puffa!, false)); stroke(th.core, w * 0.16, 0.6, true); }
  else { stroke(th.hot, w * (b === 'solid' ? 1.5 : 2.2), b === 'solid' ? 0.2 : 0.12, true); if (b === 'solid') stroke(th.core, w * 0.18, 0.7, true); }
  ctx.restore();
  const dens = { liquid: 0.5, light: 0.6, smoke: 0.4, solid: 1.3, swarm: 1.0 }[b];
  const m = Math.min(70, Math.ceil((((u1 - u0) * len) / 10) * dens));
  const spread = { liquid: 1.3, light: 1.5, smoke: 1.9, solid: 1.6, swarm: 3.2 }[b];
  const size = { liquid: 0.34, light: 0.3, smoke: 0.4, solid: 0.46, swarm: 0.6 }[b];
  for (let j = 0; j < m; j++) {
    const fr = fr1(h2(j, sd + 1) + T * flow * (0.7 + 0.6 * h2(j, sd + 2))), u = lerp(u0, u1, fr);
    const p = path(u), q = path(u + 0.01), ang = Math.atan2(q[1] - p[1], q[0] - p[0]), off = (h2(j, sd + 3) - 0.5) * w * spread;
    mote(ctx, th, p[0] - Math.sin(ang) * off, p[1] + Math.cos(ang) * off, Math.max(1.5, w * size * (0.75 + 0.5 * h2(j, sd + 4))), ang, a * Math.min(1, 5 * fr, 5 * (1 - fr)), j + sd * 31, T);
  }
};

/** Where a spell lands: a flash, a glow and thrown pieces. `r` is its size in px. */
const impact = (ctx: Ctx, th: Theme, x: number, y: number, dt: number, r: number, sd: number, n: number) => {
  if (dt < 0 || dt > 0.9) return;
  const e = eo(seg(dt, 0, 0.35));
  glow(ctx, x, y, r * (0.7 + 1.8 * eo(seg(dt, 0, 0.16))), th.core, 0.95 * (1 - seg(dt, 0.02, 0.2)));
  glow(ctx, x, y, r * 2 * e, th.hot, 0.75 * (1 - seg(dt, 0.05, 0.55)));
  if (th.body === 'smoke' || th.body === 'liquid') for (let i = 0; i < 5; i++) { const an = h2(i, sd) * TAU, d = r * 1.3 * e; glow(ctx, x + Math.cos(an) * d, y + Math.sin(an) * d * 0.6, r * (0.6 + 0.4 * e), th.body === 'smoke' ? th.puffc! : th.mid, 0.65 * (1 - seg(dt, 0.15, 0.9)), false); }
  ring(ctx, x, y, r * 2.4 * e, r * 1.5 * e, th.hot, 0.7 * (1 - seg(dt, 0.03, 0.35)), Math.max(1, r * 0.12));
  for (let i = 0; i < n; i++) {
    const an = h2(i, sd + 2) * TAU, v = r * (2.2 + 3.6 * h2(i, sd + 3)), vx = Math.cos(an) * v, vy = Math.sin(an) * v * 0.7 - r * 2;
    mote(ctx, th, x + vx * dt, y + vy * dt + 0.5 * r * 9 * th.grav * dt * dt, Math.max(1.5, r * (0.16 + 0.12 * h2(i, sd + 4))), Math.atan2(vy, vx), 1 - dt / 0.9, i + sd, dt);
  }
};

/** The ground a spell scars. */
const stain = (ctx: Ctx, th: Theme, x: number, y: number, rx: number, ry: number, a: number, sd: number) => {
  if (a <= 0.01) return;
  ctx.fillStyle = rgba(th.resid ?? th.deep, 0.45 * a);
  for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.ellipse(x + (h2(i, sd) - 0.5) * rx, y + (h2(i + 4, sd) - 0.5) * ry, rx * (0.35 + 0.3 * h2(i + 8, sd)), ry * (0.3 + 0.3 * h2(i + 2, sd)), 0, 0, TAU); ctx.fill(); }
};

/** What the theme leaves of one man it killed. */
const fallen = (ctx: Ctx, th: Theme, x: number, y: number, dt: number, u: number, sd: number) => {
  if (dt < 0 || dt > 1.6) return;
  const a = 1 - seg(dt, 1.0, 1.6);
  glow(ctx, x, y, u * (2.5 + 5 * seg(dt, 0, 0.15)), th.core, 0.9 * (1 - seg(dt, 0, 0.25)));
  if (th.kill === 'freeze') {
    glow(ctx, x, y - u, u * 3.5, th.hot, 0.5 * a);
    for (let i = 0; i < 4; i++) mote(ctx, th, x + (i - 1.5) * u * 0.8, y - u * (1 + h2(i, sd)), u * (1 + 0.5 * h2(i, 3)), -Math.PI / 2 + (h2(i, sd) - 0.5) * 0.7, a, i, 0);
  } else if (th.kill === 'ash') {
    for (let i = 0; i < 4; i++) glow(ctx, x + (h2(i, sd) - 0.5) * u * 4, y - dt * u * (4 + 5 * h2(i, 5)), u * (1.4 + dt), i % 2 ? th.smoke : th.mid, 0.6 * a, false);
  } else {
    for (let i = 0; i < 5; i++) { const an = -Math.PI * h2(i, sd), v = u * (6 + 8 * h2(i, 7)), t = Math.min(dt, 0.5); mote(ctx, th, x + Math.cos(an) * v * t, y + Math.sin(an) * v * t + u * 22 * t * t, u * 0.8, an, a, i + sd, t); }
    stain(ctx, th, x, y + u * 0.5, u * 2, u, a, sd);
  }
};

const castCircle = (ctx: Ctx, th: Theme, x: number, y: number, rx: number, ry: number, a: number, T: number) => {
  if (a <= 0.01) return;
  ctx.save(); ctx.globalAlpha *= a;
  ctx.save(); ctx.translate(x, y); ctx.scale(1, ry / rx); glow(ctx, 0, 0, rx * 1.4, th.mid, 0.6); ctx.restore();
  ring(ctx, x, y, rx, ry, th.hot, 0.95, 1.6); ring(ctx, x, y, rx * 0.72, ry * 0.72, th.hot, 0.55, 1);
  for (let i = 0; i < 8; i++) { const an = T * 1.3 + (i * TAU) / 8, c = Math.cos(an), s = Math.sin(an); line(ctx, x + c * rx * 0.76, y + s * ry * 0.76, x + c * rx * 0.97, y + s * ry * 0.97, th.core, 0.85, 1.2, true); }
  ctx.restore();
};

const drawCast = (ctx: Ctx, view: View, c: Cast, arrows: ProjectilePool | null) => {
  const th = THEMES[c.theme];
  const T = c.t, def = spellDef(c.spell), end = def.seconds, out = 1 - seg(T, end - 0.45, end);
  const ppm = view.ppm * c.scale;
  /** Base size of one piece, px. */
  const u = Math.max(1.8, Math.min(9, ppm * 0.55));
  const from = view.p(c.from.x, c.from.y), to = view.p(c.to.x, c.to.y);
  const up = (m: number) => m * view.lift * c.scale;
  const hand: [number, number] = [from[0], from[1] - up(4)];
  const w = seg(T, 0.1, CHARGE_S);
  const dx = c.to.x - c.from.x, dy = c.to.y - c.from.y, dl = Math.hypot(dx, dy) || 1;
  const alongField = (metres: number): Pt => ({ x: c.from.x + (dx / dl) * metres * c.metre * c.scale, y: c.from.y + (dy / dl) * metres * c.metre * c.scale });
  const distM = dl / (c.metre * c.scale);

  ctx.save();
  // Zoomed in, a spell would hide the soldiers under it: fade it in step with how big it gets on screen.
  ctx.globalAlpha *= cl(260 / (12 * ppm), 0.3, 1);
  castCircle(ctx, th, from[0], from[1], 6 * ppm, 6 * ppm * view.squash, (T < CHARGE_S ? w : 1 - seg(T, CHARGE_S, CHARGE_S + 1)) * out, T);
  if (T < CHARGE_S && c.spell !== 'ward') {
    blob(ctx, th, hand[0], hand[1], u * (1 + 1.8 * eo(w)), seg(T, 0.1, 0.4), T);
    for (let i = 0; i < 10; i++) { const ph = fr1(h2(i, c.seed) + T * 1.4), an = h2(i, c.seed + 2) * TAU, d = u * 12 * (1 - ph); mote(ctx, th, hand[0] + Math.cos(an) * d, hand[1] + Math.sin(an) * d * 0.8, u * 0.8, an + Math.PI, w * Math.min(1, ph * 3), i, T); }
  }
  const dt = T - CHARGE_S;

  if (c.spell === 'bolt') {
    const fly = 0.35, k = dt / fly;
    const arc = (v: number): [number, number] => { const s = cl(v); return [lerp(hand[0], to[0], s), lerp(hand[1], to[1], s) - Math.sin(Math.PI * s) * up(5)]; };
    if (k >= 0 && k <= 1) { stream(ctx, th, arc, Math.max(0, k - 0.45), k, u * 2.2, 1, T, 3, Math.hypot(to[0] - hand[0], to[1] - hand[1]), 0.6); const p = arc(k); blob(ctx, th, p[0], p[1], u * 2.4, 1, T); }
    stain(ctx, th, to[0], to[1], 6 * ppm, 6 * ppm * view.squash * 0.7, seg(dt, fly, fly + 0.2) * out, c.seed);
    impact(ctx, th, to[0], to[1], dt - fly, 5.5 * ppm, c.seed, 26);
  } else if (c.spell === 'lance') {
    const endF = alongField(distM + 16), e = view.p(endF.x, endF.y);
    const beam = (v: number): [number, number] => [lerp(hand[0], e[0], v), lerp(hand[1], e[1] - up(1.5), v) + Math.sin(v * 22 - T * 16) * u * 0.5];
    const head = seg(dt, 0, 0.25), a = (1 - seg(dt, 1.4, 1.75));
    if (dt >= 0 && a > 0) {
      stream(ctx, th, beam, 0, head, u * 2.4 * (1 + 0.12 * Math.sin(T * 31)), a, T, 5, Math.hypot(e[0] - hand[0], e[1] - hand[1]), 2.4);
      blob(ctx, th, hand[0], hand[1], u * 2.2, a, T);
      for (let i = 0; i < 4; i++) { const m = alongField(lerp(8, distM + 14, (i + 0.5) / 4)), p = view.p(m.x, m.y); impact(ctx, th, p[0], p[1], fr1(dt * 1.6 + i * 0.27) * 0.6, 2.6 * ppm * a * seg(head, i / 4, (i + 1) / 4), c.seed + i, 6); }
    }
  } else if (c.spell === 'nova') {
    const k = seg(dt, 0, 0.85), r = def.reachM * eo(k) * ppm, a = (1 - seg(dt, 0.75, 1.5));
    const toSpot = (v: number): [number, number] => [lerp(hand[0], to[0], v), lerp(hand[1], to[1], v) - Math.sin(Math.PI * v) * up(7)];
    if (dt >= -0.25 && dt < 0.1) { const s = cl((dt + 0.25) / 0.3); blob(ctx, th, toSpot(s)[0], toSpot(s)[1], u * 2, 1, T); }
    if (dt >= 0 && a > 0) {
      const circle = (v: number): [number, number] => [to[0] + Math.cos(v * TAU) * r, to[1] + Math.sin(v * TAU) * r * view.squash];
      stain(ctx, th, to[0], to[1], r * 0.8, r * 0.8 * view.squash, 0.5 * out, c.seed);
      ring(ctx, to[0], to[1], r * 0.86, r * 0.86 * view.squash, th.mid, 0.6 * a, u * 1.4);
      stream(ctx, th, circle, 0, 1, u * 1.8, a, T, 7, TAU * r, 0.35);
      const n = Math.min(80, Math.ceil((TAU * r) / (u * 3.2)));
      for (let i = 0; i < n; i++) {
        const p = circle((i + h2(i, c.seed) * 0.6) / n), h = up(2.5 + 2.5 * h2(i, 9)) * a;
        line(ctx, p[0], p[1], p[0], p[1] - h, th.hot, 0.6 * a, u * 0.5, true);
        mote(ctx, th, p[0], p[1] - h, u * (0.8 + 0.5 * h2(i, 4)), -Math.PI / 2 + (h2(i, 5) - 0.5), a, i, T);
      }
    }
    impact(ctx, th, to[0], to[1], dt, 4 * ppm, c.seed, 14);
  } else if (c.spell === 'storm') {
    const grow = seg(T, 1.0, 1.5), a = grow * (1 - seg(T, 3.3, 3.8)), R = def.reachM * ppm, top = up(18);
    const k = T - CHARGE_S;
    const rise = (v: number): [number, number] => [lerp(hand[0], to[0], v), lerp(hand[1], to[1] - top, v) - Math.sin(Math.PI * v) * up(8)];
    if (k >= 0 && k < 0.7) stream(ctx, th, rise, Math.max(0, k / 0.4 - 0.7), Math.min(1, k / 0.4), u * 1.2, 1 - seg(k, 0.4, 0.7), T, 9, Math.hypot(to[0] - hand[0], to[1] - hand[1]) + top, 1);
    stain(ctx, th, to[0], to[1], R * 0.9, R * 0.9 * view.squash, seg(T, 1.7, 2.6) * out, c.seed);
    ring(ctx, to[0], to[1], R, R * view.squash, th.hot, 0.45 * a, 1.2);
    if (a > 0) {
      for (let i = 0; i < 18; i++) {
        const an = h2(i, c.seed) * TAU + T * 0.35, d = Math.sqrt(h2(i, c.seed + 1)) * R * 0.95;
        const x = to[0] + Math.cos(an) * d, y = to[1] - top + Math.sin(an) * d * view.squash * 0.5;
        glow(ctx, x, y, R * 0.34, th.body === 'light' || th.body === 'liquid' ? th.mid : th.smoke, 0.75 * a, th.body === 'light');
        if (i % 4 === 0) glow(ctx, x, y, R * 0.16, th.hot, a * (0.3 + 0.3 * Math.sin(T * 11 + i)));
      }
      const rain = seg(T, 1.5, 1.8) * (1 - seg(T, 3.2, 3.5));
      for (let i = 0; i < 64; i++) {
        const ph = fr1(h2(i, c.seed + 3) + T * 2.1), an = h2(i, c.seed + 4) * TAU, d = Math.sqrt(h2(i, c.seed + 5)) * R;
        const x = to[0] + Math.cos(an) * d, gy = to[1] + Math.sin(an) * d * view.squash, y = gy - top * (1 - ph);
        if (th.mote !== 'bat') line(ctx, x, y - top * 0.09, x, y, th.hot, 0.55 * rain, u * 0.35, true);
        mote(ctx, th, x, y, u * (0.75 + 0.4 * h2(i, 6)), Math.PI / 2, rain, i, T);
        if (ph > 0.86) ring(ctx, x, gy, u * 3 * seg(ph, 0.86, 1), u * 1.8 * seg(ph, 0.86, 1), th.core, 0.8 * rain * (1 - seg(ph, 0.86, 1)), 1);
      }
    }
  } else if (c.spell === 'erupt') {
    const N = 12, step = (distM + 12) / N;
    for (let i = 0; i < N; i++) {
      const at = 1.0 + i * 0.065, age = T - at;
      if (age < 0) continue;
      const m = alongField(step * (i + 0.7)), p = view.p(m.x, m.y);
      const side = (h2(i, c.seed) - 0.5) * 3 * ppm;
      const x = p[0] + side, y = p[1] + side * 0.3;
      const rise = eo(seg(age, 0, 0.16)), fade = 1 - seg(age, 0.8, 1.4);
      stain(ctx, th, x, y, 3.2 * ppm, 3.2 * ppm * view.squash * 0.7, seg(age, 0, 0.2) * out, c.seed + i);
      if (fade <= 0) continue;
      const h = up(5 + 4 * h2(i, 8) + i * 0.2) * rise * fade, wid = 1.5 * ppm * (0.8 + 0.4 * h2(i, 9));
      glow(ctx, x, y, wid * 2.4, th.hot, 0.55 * fade);
      if (th.body === 'solid') {
        const lean = (h2(i, 12) - 0.5) * wid;
        ctx.save(); ctx.globalAlpha *= fade;
        ctx.fillStyle = th.mid; ctx.beginPath(); ctx.moveTo(x - wid, y); ctx.lineTo(x + lean, y - h); ctx.lineTo(x + wid, y); ctx.closePath(); ctx.fill();
        ctx.fillStyle = th.hot; ctx.beginPath(); ctx.moveTo(x - wid, y); ctx.lineTo(x + lean, y - h); ctx.lineTo(x - wid * 0.1, y); ctx.closePath(); ctx.fill();
        ctx.restore();
      } else if (th.body === 'swarm') {
        for (let j = 0; j < 7; j++) { const ph = fr1(h2(j, i) + T * 1.8); mote(ctx, th, x + Math.sin(ph * 9 + j) * wid, y - ph * h, u * 0.9, 0, fade, j + i, T); }
      } else {
        const col = (v: number): [number, number] => [x + Math.sin(v * 7 - T * 14 + i) * wid * 0.25, y - v * h];
        stream(ctx, th, col, 0, 1, wid * 1.2 * fade, fade, T, 11 + i, h, 2);
        blob(ctx, th, x, y - h, wid * 0.7, fade, T, i);
      }
      impact(ctx, th, x, y, age, 2 * ppm, c.seed + i, 5);
    }
  } else if (c.spell === 'drain') {
    const a = seg(dt, 0, 0.3) * (1 - seg(T, 3.0, 3.4));
    const sources = c.sources.length ? c.sources : [c.to];
    sources.forEach((s, i) => {
      const p = view.p(s.x, s.y);
      const curve = (v: number): [number, number] => [lerp(p[0], hand[0], v) + Math.sin(v * 9 + i * 2 - T * 6) * u * 1.4 * Math.sin(Math.PI * v), lerp(p[1], hand[1], v) - Math.sin(Math.PI * v) * up(4 + 5 * h2(i, c.seed))];
      if (a > 0) {
        stream(ctx, th, curve, 0, seg(dt, 0, 0.4), u * 1.1, a, T, 13 + i, Math.hypot(hand[0] - p[0], hand[1] - p[1]), 1.1);
        glow(ctx, p[0], p[1], u * 4, th.hot, 0.55 * a);
      }
    });
    const fed = seg(T, 1.6, 2.4) * out;
    glow(ctx, from[0], from[1] - up(1), 7 * ppm * (1 + 0.1 * Math.sin(T * 12)), th.hot, 0.6 * fed);
    for (let i = 0; i < 8; i++) { const ph = fr1(h2(i, c.seed) + T * 1.1); mote(ctx, th, from[0] + (h2(i, 3) - 0.5) * 8 * ppm, from[1] - ph * up(7), u * 0.8, -Math.PI / 2, fed * (1 - ph), i, T); }
  } else {
    const a = seg(T, 0.5, CHARGE_S) * (1 - seg(T, end - 0.5, end - 0.05)), R = def.reachM * ppm * (0.85 + 0.15 * eo(seg(T, 0.5, 1.1))), H = R * 0.6, cy = to[1], wx = to[0];
    if (a > 0) {
      ctx.save(); ctx.globalAlpha *= a;
      const g = ctx.createRadialGradient(wx, cy - H * 0.4, R * 0.3, wx, cy - H * 0.3, R * 1.05);
      g.addColorStop(0, rgba(th.mid, 0.05)); g.addColorStop(0.8, rgba(th.mid, 0.28)); g.addColorStop(1, rgba(th.hot, 0.5));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.ellipse(wx, cy, R, H, 0, Math.PI, TAU); ctx.ellipse(wx, cy, R, R * view.squash * 0.7, 0, 0, Math.PI); ctx.fill();
      ctx.restore();
      ring(ctx, wx, cy, R, R * view.squash * 0.7, th.hot, 0.95 * a, 2);
      ctx.globalCompositeOperation = 'lighter'; ctx.strokeStyle = rgba(th.core, 0.8 * a); ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.ellipse(wx, cy, R, H, 0, Math.PI, TAU); ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
      for (let i = 0; i < 22; i++) { const an = (i / 22) * TAU + T * 1.5, high = h2(i, c.seed) * 0.8; mote(ctx, th, wx + Math.cos(an) * R * Math.sqrt(1 - high * high), cy + Math.sin(an) * R * view.squash * 0.6 - high * H, u * 0.9, an + Math.PI / 2, a * (Math.sin(an) > 0 ? 1 : 0.5), i, T); }
      // Enemy missiles reaching the shield spark on it (they still fall as the rules decide).
      if (arrows) for (let i = 0, shown = 0; i < arrows.n && shown < 10; i++) {
        if (arrows.team[i] !== 1) continue;
        const k = arrows.t[i], x = lerp(arrows.sx[i], arrows.ex[i], k), y = lerp(arrows.sy[i], arrows.ey[i], k);
        const p = view.p(x, y), dd = Math.hypot(p[0] - wx, (p[1] - cy) / Math.max(0.4, view.squash));
        if (dd > R * 0.8 && dd < R * 1.2) { impact(ctx, th, p[0], p[1] - H * 0.4, 0.1, u * 2, i, 5); shown++; }
      }
    }
  }

  for (let i = 0; i < c.hits.length; i++) {
    const h = c.hits[i], p = view.p(h.x, h.y);
    fallen(ctx, th, p[0], p[1], T - h.at, u * 0.8, i + c.seed);
  }
  ctx.restore();
};

const crescent = (ctx: Ctx, x: number, y: number, r: number, dir: number, sweep: number, col: string, a: number, flip = 1) => {
  if (a <= 0.02) return;
  const a0 = dir - 1.5 * flip, a1 = a0 + 3 * flip * sweep;
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.strokeStyle = rgba(col, a * 0.45); ctx.lineWidth = Math.min(r * 0.42, 6);
  ctx.beginPath(); ctx.arc(x, y, r * 0.8, a0, a1, flip < 0); ctx.stroke();
  ctx.strokeStyle = rgba('#ffffff', a); ctx.lineWidth = Math.max(0.8, Math.min(r * 0.13, 2.2));
  ctx.beginPath(); ctx.arc(x, y, r, lerp(a0, a1, 0.35), a1, flip < 0); ctx.stroke();
  ctx.globalCompositeOperation = 'source-over';
};

const drawAct = (ctx: Ctx, view: View, a: Act, scale: number) => {
  const k = a.t / a.life;
  const p = view.p(a.x, a.y), q = view.p(a.tx, a.ty);
  const dir = Math.atan2(q[1] - p[1], q[0] - p[0]);
  // `scale` makes strokes readable from far away; zoomed in they stay under their true reach.
  const reach = a.m * view.ppm;
  const r = Math.max(4, Math.min(reach * scale, Math.max(reach * 0.6, 22)));
  const y = p[1] - view.lift * (a.fly ? 6 : 0.9) * scale;
  const fade = 1 - seg(k, 0.55, 1);
  const mx = p[0] + Math.cos(dir) * r * 0.45, my = y + Math.sin(dir) * r * 0.45;
  switch (a.kind) {
    case 'slash': crescent(ctx, mx, my, r * 0.8, dir, eo(seg(k, 0, 0.5)), a.col, fade, a.seed % 2 ? 1 : -1); break;
    case 'double': crescent(ctx, mx, my, r * 0.8, dir, eo(seg(k, 0, 0.45)), a.col, fade, 1); crescent(ctx, mx, my, r * 0.65, dir, eo(seg(k, 0.25, 0.7)), a.col, fade, -1); break;
    case 'claw': for (let i = -1; i <= 1; i++) crescent(ctx, mx - Math.sin(dir) * i * r * 0.28, my + Math.cos(dir) * i * r * 0.28, r * 0.55, dir, eo(seg(k, 0.35, 0.65)), a.col, 1 - seg(k, 0.65, 1)); break;
    case 'thrust': {
      const reach = eo(seg(k, 0, 0.35)) - 0.5 * seg(k, 0.5, 1);
      const ex = p[0] + Math.cos(dir) * r * 1.3 * reach, ey = y + Math.sin(dir) * r * 1.3 * reach;
      line(ctx, p[0], y, ex, ey, a.col, fade, Math.max(1, r * 0.14), true);
      glow(ctx, ex, ey, r * 0.4, '#ffffff', fade * seg(k, 0.25, 0.35));
      break;
    }
    case 'smash': {
      const e = eo(seg(k, 0.3, 0.75));
      if (k < 0.3) { line(ctx, mx, my - r * (1 - k / 0.3), mx, my, a.col, 0.8, r * 0.18); break; }
      glow(ctx, q[0], q[1], r * 0.6, '#ffffff', 0.8 * (1 - seg(k, 0.3, 0.45)));
      ring(ctx, q[0], q[1], r * e, r * e * view.squash, a.col, 0.9 * (1 - seg(k, 0.45, 1)), Math.max(1, r * 0.12));
      for (let i = 0; i < 6; i++) { const an = h2(i, a.seed) * TAU; glow(ctx, q[0] + Math.cos(an) * r * e * 0.7, q[1] + Math.sin(an) * r * e * 0.45 - r * 0.5 * Math.sin(Math.PI * e), r * 0.28, '#6b5b45', 0.8 * (1 - seg(k, 0.5, 1)), false); }
      break;
    }
    case 'swoop': {
      const dive = (v: number): [number, number] => [lerp(p[0] - Math.cos(dir) * r * 0.5, q[0], v), lerp(y, q[1], v) - Math.sin(Math.PI * v) * r * 0.35];
      const head = eo(seg(k, 0, 0.6));
      for (let i = 0; i < 7; i++) { const s = dive(Math.max(0, head - i * 0.07)); glow(ctx, s[0], s[1], r * 0.26 * (1 - i * 0.1), a.col, (0.7 - i * 0.09) * fade); }
      crescent(ctx, q[0], q[1], r * 0.45, dir, eo(seg(k, 0.45, 0.8)), a.col, fade);
      break;
    }
    case 'wail': for (let i = 0; i < 3; i++) {
      const e = seg(k, i * 0.18, i * 0.18 + 0.55);
      if (e <= 0 || e >= 1) continue;
      ctx.globalCompositeOperation = 'lighter'; ctx.strokeStyle = rgba(a.col, 0.8 * (1 - e)); ctx.lineWidth = Math.max(1, r * 0.07);
      ctx.beginPath(); ctx.arc(p[0], y, r * (0.15 + e), dir - 0.85, dir + 0.85); ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    } break;
    case 'smite': {
      const fall = seg(k, 0, 0.25), a2 = 1 - seg(k, 0.4, 1), h = view.lift * 16 * scale, w = Math.max(2, Math.min(9, view.ppm * scale * 1.1));
      line(ctx, q[0], q[1] - h, q[0], q[1] - h * (1 - eo(fall)), '#fbbf24', 0.45 * a2, w * 2, true);
      line(ctx, q[0], q[1] - h, q[0], q[1] - h * (1 - eo(fall)), '#fff7d6', 0.95 * a2, w * 0.6, true);
      if (k > 0.25) { glow(ctx, q[0], q[1], w * 4, '#fde68a', a2); ring(ctx, q[0], q[1], w * 4 * eo(seg(k, 0.25, 0.7)), w * 4 * view.squash * eo(seg(k, 0.25, 0.7)), '#fde68a', a2, 1.4); }
      break;
    }
    case 'orb': case 'blades': {
      const fly = seg(k, 0, 0.7), n = a.kind === 'blades' ? 3 : 1;
      for (let i = 0; i < n; i++) {
        const v = cl(fly - i * 0.08), x = lerp(p[0], q[0], v), yy = lerp(y, q[1] - view.lift, v) - Math.sin(Math.PI * v) * view.lift * 2 + (i - (n - 1) / 2) * r * 0.2;
        if (k >= 0.7) break;
        if (a.kind === 'orb') { glow(ctx, x, yy, r * 0.9, '#c026d3', 0.9); glow(ctx, x, yy, r * 0.35, '#fbcfe8', 1); for (let j = 1; j < 5; j++) glow(ctx, x - Math.cos(dir) * j * r * 0.28, yy - Math.sin(dir) * j * r * 0.28, r * 0.4 * (1 - j * 0.18), j % 2 ? '#ef4444' : '#c026d3', 0.6); }
        else { const s = Math.max(2.5, r * 0.3), an = dir + k * 22; line(ctx, x - Math.cos(an) * s, yy - Math.sin(an) * s, x + Math.cos(an) * s, yy + Math.sin(an) * s, '#e2e8f0', 1, Math.max(1, s * 0.4), true); glow(ctx, x, yy, s * 1.4, '#ffffff', 0.5); }
      }
      if (k >= 0.7) glow(ctx, q[0], q[1] - view.lift, r * 1.4 * seg(k, 0.7, 0.8), a.kind === 'orb' ? '#e879f9' : '#ffffff', 1 - seg(k, 0.75, 1));
      break;
    }
  }
};

export const drawShow = (ctx: Ctx, view: View, show: ShowState, arrows: ProjectilePool | null) => {
  if (!show.acts.length && !show.casts.length) return;
  const scale = Math.max(1, Math.min(3, (show.fieldW * show.mpp) / 260));
  ctx.save();
  for (const a of show.acts) drawAct(ctx, view, a, scale);
  for (const c of show.casts) drawCast(ctx, view, c, arrows);
  ctx.restore();
};
