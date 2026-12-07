/**
 * TRIAL, not wired into the game: the bone dragon as a 20-picture wing beat instead of the atlas's 2 pictures.
 * Same shapes and colours as the dragon in unitAtlas.ts; wings, body, neck, tail and legs now move with a phase.
 * Preview page: docs/prototypes/dragon-flap.html. Wiring it into the battle waits for Boris's yes.
 *
 * Phase 0 = wings at the top. Downstroke 0-0.45 (wing spread), upstroke 0.45-1 (wing folded). The split comes
 * from a web-search summary of wing-beat studies (bats: downstroke about 0.4-0.5 of the beat; the wing-folding
 * figure there was for flycatchers); the papers themselves were not opened. Every pose coordinate and every
 * tail/neck/leg amount is a by-eye value.
 */

export const FLAP_FRAMES = 20;
/** The long wings do not fit a 128 px atlas tile: the dragon gets a bigger one with the same centre. */
export const FLAP_TILE = 320;
const PAD = (FLAP_TILE - 128) / 2;
/** Beats a second. Boris, 2026-12-07: "slower animation so they look like big creatures". The number is by eye. */
export const FLAP_BEATS = 0.5;

export interface FlapLook {
  /** 1 = the drawn poses; below 1 the wings swing less. */
  swing: number;
  /** How far the body rises and falls, in drawing units each way. */
  lift: number;
  /** Wing length against the atlas dragon (shoulder towards tip). Boris, 2026-12-07: 2x longer. */
  length: number;
  /** Wing width (across the length). */
  width: number;
}

export const FLAP_LOOK: FlapLook = { swing: 1, lift: 4, length: 2, width: 1 };

type Pt = readonly [number, number];

/** Wing joints of the near wing: elbow, tip, and three finger ends, at six moments of one beat. */
const KEY_T = [0, 0.15, 0.30, 0.45, 0.63, 0.82] as const;
const NEAR_KEYS: readonly (readonly [Pt, Pt, Pt, Pt, Pt])[] = [
  [[-10, -100], [-36, -108], [-48, -78], [-32, -72], [-16, -56]], // top
  [[-21, -92], [-60, -83], [-56, -49], [-38, -54], [-19, -43]],   // coming down, fully spread
  [[-25, -64], [-62, -45], [-52, -22], [-35, -29], [-18, -34]],   // level, pushing
  [[-26, -36], [-54, -7], [-31, 4], [-14, -4], [-5, -23]],        // bottom, fingers still fanned
  [[-28, -56], [-45, -26], [-33, -18], [-23, -30], [-12, -36]],   // coming up, folded
  [[-20, -86], [-48, -68], [-45, -48], [-31, -53], [-17, -45]],   // nearly up, tip trailing
];
/** The outer joints arrive a little after the elbow. */
const LAG = [0, 0.045, 0.055, 0.035, 0.015] as const;
const LEVEL_KEY = 2;

const NEAR_SHOULDER: Pt = [2, -47];
const FAR_SHOULDER: Pt = [10, -52];
/** The atlas dragon's own wing poses: the far wing mirrors the near wing's movement around these. */
const NEAR_REST: readonly Pt[] = [[-18, -92], [-58, -82], [-54, -48], [-36, -54], [-18, -42]];
const FAR_REST: readonly Pt[] = [[26, -88], [50, -84], [48, -56], [34, -52], [20, -46]];

const wrap = (v: number) => v - Math.floor(v);

/** Smooth loop through values given at KEY_T. */
function loop(values: readonly number[], phase: number): number {
  const n = values.length;
  const t = wrap(phase);
  let i = n - 1;
  while (i > 0 && KEY_T[i] > t) i--;
  const time = (k: number) => KEY_T[(k + n) % n] + Math.floor(k / n);
  const val = (k: number) => values[(k + n) % n];
  const t0 = time(i);
  const t1 = time(i + 1);
  const u = (t - t0) / (t1 - t0);
  const slope = (k: number) => (val(k + 1) - val(k - 1)) / (time(k + 1) - time(k - 1));
  const m0 = slope(i) * (t1 - t0);
  const m1 = slope(i + 1) * (t1 - t0);
  const u2 = u * u;
  const u3 = u2 * u;
  return (
    (2 * u3 - 3 * u2 + 1) * val(i) + (u3 - 2 * u2 + u) * m0 +
    (-2 * u3 + 3 * u2) * val(i + 1) + (u3 - u2) * m1
  );
}

/** Lengthens a wing from the shoulder towards its tip, and separately widens it across that line. */
function stretch(shoulder: Pt, joints: readonly Pt[], look: FlapLook): Pt[] {
  const [sx, sy] = shoulder;
  const reach = Math.hypot(joints[1][0] - sx, joints[1][1] - sy) || 1;
  const ux = (joints[1][0] - sx) / reach;
  const uy = (joints[1][1] - sy) / reach;
  return joints.map(([x, y]) => {
    const along = (x - sx) * ux + (y - sy) * uy;
    const acrossX = x - sx - along * ux;
    const acrossY = y - sy - along * uy;
    return [sx + along * ux * look.length + acrossX * look.width, sy + along * uy * look.length + acrossY * look.width];
  });
}

function wingPose(phase: number, look: FlapLook): { near: Pt[]; far: Pt[] } {
  const near: Pt[] = [];
  const far: Pt[] = [];
  for (let j = 0; j < 5; j++) {
    const at = (axis: 0 | 1) => {
      const level = NEAR_KEYS[LEVEL_KEY][j][axis];
      return level + (loop(NEAR_KEYS.map(k => k[j][axis]), phase - LAG[j]) - level) * look.swing;
    };
    const x = at(0);
    const y = at(1);
    near.push([x, y]);
    far.push([FAR_REST[j][0] - (x - NEAR_REST[j][0]) * 0.75, FAR_REST[j][1] + (y - NEAR_REST[j][1]) * 0.8]);
  }
  return { near: stretch(NEAR_SHOULDER, near, look), far: stretch(FAR_SHOULDER, far, look) };
}

const poly = (ctx: CanvasRenderingContext2D, pts: readonly Pt[]) => {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
};

const rgba = (hex: string, a: number): string => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

/** Paints one FLAP_TILE square picture of the dragon at `phase` of its wing beat. */
export function paintDragonFlap(
  ctx: CanvasRenderingContext2D,
  phase: number,
  isDraco = false,
  look: FlapLook = FLAP_LOOK,
): void {
  const obs = '#120e19';
  const coreGlow = isDraco ? '#9333ea' : '#991b1b';
  const eyeGlow = isDraco ? '#d8b4fe' : '#ef4444';
  const memShade = isDraco ? '#1c0d2b' : '#2e090d';
  const memLit = isDraco ? '#3b1c54' : '#5c141a';
  const boneLit = isDraco ? '#9f9082' : '#c7b89e';
  const boneMid = isDraco ? '#5d5248' : '#786b59';

  const turn = Math.PI * 2;
  // Down is positive: the body is lowest just as the wings start down, highest just after they finish.
  const bodyY = look.lift * Math.cos(turn * (phase - 0.04));
  const headY = -bodyY * 0.55; // the head holds steadier than the body
  const tailY = (x: number) => {
    const s = Math.min(1, Math.max(0, (-6 - x) / 57));
    return 7.5 * s * Math.sin(turn * (phase - 0.2 - 0.22 * s));
  };
  const tail = (x: number, y: number): Pt => [x, y + tailY(x)];
  const downstroke = wrap(phase) < 0.45;
  const { near, far } = wingPose(phase, look);

  const fillArmorGrad = (pts: readonly Pt[], shadeC: string, litC: string, rx1: number, rx2: number) => {
    const g = ctx.createLinearGradient(rx1, -78, rx2, -14);
    g.addColorStop(0, litC);
    g.addColorStop(0.55, shadeC);
    g.addColorStop(1, '#0b0811');
    ctx.fillStyle = g;
    poly(ctx, pts);
    ctx.fill();
    ctx.strokeStyle = 'rgba(226,194,194,0.22)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
  };

  const drawWing = (shoulder: Pt, joints: readonly Pt[], front: boolean) => {
    const [ox, oy] = shoulder;
    const [[elx, ely], [tipx, tipy], [f1x, f1y], [f2x, f2y], [f3x, f3y]] = joints;
    // Skin is taut on the way down and sags between the fingers on the way up.
    const sag = downstroke ? 0.10 : 0.20;
    const scallop = (ax: number, ay: number, bx: number, by: number) => {
      const mx = (ax + bx) / 2;
      const my = (ay + by) / 2;
      ctx.quadraticCurveTo(mx + (ox - mx) * sag, my + (oy - my) * sag, bx, by);
    };
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.quadraticCurveTo((ox + elx) * 0.5, (oy + ely) * 0.5 - 6, elx, ely);
    ctx.quadraticCurveTo((elx + tipx) * 0.52, (ely + tipy) * 0.5 - 5, tipx, tipy);
    scallop(tipx, tipy, f1x, f1y);
    scallop(f1x, f1y, f2x, f2y);
    scallop(f2x, f2y, f3x, f3y);
    scallop(f3x, f3y, ox - 4, oy + 7);
    ctx.closePath();
    const wg = ctx.createLinearGradient(elx, ely, f2x, f2y);
    wg.addColorStop(0, front ? memLit : '#170a14');
    wg.addColorStop(1, memShade);
    ctx.fillStyle = wg;
    ctx.fill();
    ctx.strokeStyle = front ? 'rgba(226,194,194,0.26)' : 'rgba(226,194,194,0.12)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    const bCol = front ? boneLit : boneMid;
    ctx.fillStyle = bCol;
    for (const [fx, fy] of [[tipx, tipy], [f1x, f1y], [f2x, f2y], [f3x, f3y]]) {
      poly(ctx, [[elx - 1.4, ely - 1.4], [elx + 1.4, ely + 1.4], [fx, fy]]);
      ctx.fill();
    }
    ctx.fillStyle = obs;
    poly(ctx, [[ox - 2, oy - 3], [elx - 3, ely - 3], [elx + 2, ely + 3], [ox + 2, oy + 3]]);
    ctx.fill();
    ctx.fillStyle = bCol;
    poly(ctx, [[ox - 1, oy - 1.6], [elx - 1.5, ely - 1.8], [elx + 1, ely + 1.2], [ox + 1, oy + 1.4]]);
    ctx.fill();
    // Thumb claw points on past the elbow, whichever way the arm is raised.
    const len = Math.hypot(elx - ox, ely - oy) || 1;
    poly(ctx, [[elx - 2, ely], [elx + ((elx - ox) / len) * 9, ely + ((ely - oy) / len) * 9], [elx + 3, ely + 1]]);
    ctx.fill();
  };

  ctx.save();
  ctx.translate(PAD, PAD);
  // The ground shadow stays put while the body moves (the game's shader currently cuts it away).
  ctx.fillStyle = 'rgba(0,0,0,0.34)';
  ctx.beginPath();
  ctx.ellipse(76, 114, 40, 10, 0.15, 0, turn);
  ctx.fill();

  ctx.translate(64, 101);
  ctx.scale(0.90, 0.90);
  ctx.translate(0, bodyY);

  drawWing(FAR_SHOULDER, far, false);

  fillArmorGrad(
    [
      [-6, -34], tail(-22, -27), tail(-38, -21), tail(-55, -26), tail(-48, -19),
      tail(-36, -15), tail(-20, -19), [-4, -26],
    ],
    boneMid, boneLit, -55, -4,
  );
  ctx.fillStyle = boneLit;
  poly(ctx, [tail(-53, -24), tail(-63, -31), tail(-55, -18)]);
  ctx.fill();
  for (const [sx, sy] of [[-44, -21], [-32, -23], [-21, -26], [-11, -31]]) {
    const dy = tailY(sx);
    poly(ctx, [[sx, sy + dy], [sx - 4, sy - 6.5 + dy], [sx + 3.5, sy - 1 + dy]]);
    ctx.fill();
  }

  // Legs trail, swinging a little behind the body.
  ctx.save();
  ctx.translate(-10, -28);
  ctx.rotate(0.22 * Math.sin(turn * (phase - 0.3)));
  ctx.translate(10, 28);
  fillArmorGrad([[-12, -32], [-20, -21], [-15, -17], [-6, -26]], boneMid, boneLit, -20, -6);
  fillArmorGrad([[-18, -20], [-9, -11], [-6, -13], [-14, -21]], boneMid, boneLit, -18, -6);
  ctx.fillStyle = boneLit;
  poly(ctx, [[-9, -12], [-15, -7], [-11, -8], [-7, -5], [-6, -10], [-2, -6], [-4, -12]]);
  ctx.fill();
  ctx.restore();

  const cg = ctx.createRadialGradient(5, -44, 1, 5, -44, 17);
  cg.addColorStop(0, rgba(coreGlow, 0.72));
  cg.addColorStop(0.6, rgba(coreGlow, 0.25));
  cg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = cg;
  ctx.beginPath();
  ctx.arc(5, -44, 17, 0, turn);
  ctx.fill();
  fillArmorGrad([[-12, -44], [6, -57], [19, -46], [9, -31], [-8, -32]], '#140c16', '#2b1b29', -12, 19);
  ctx.fillStyle = boneLit;
  for (let i = 0; i < 5; i++) {
    const rx = -7 + i * 5.2;
    const ry = -49 + i * 0.8;
    ctx.fillStyle = boneLit;
    poly(ctx, [[rx, ry], [rx + 4.5, ry + 8], [rx + 1, ry + 16], [rx - 1.8, ry + 14], [rx + 1.8, ry + 8], [rx - 2, ry + 1]]);
    ctx.fill();
  }
  ctx.fillStyle = boneLit;
  poly(ctx, [[2, -55], [-2, -68], [7, -56]]);
  ctx.fill();
  poly(ctx, [[8, -56], [7, -67], [13, -55]]);
  ctx.fill();

  // Neck bends from the shoulders up to the head.
  fillArmorGrad([[8, -50], [23, -72 + headY], [30, -68 + headY], [16, -47]], '#1a1218', boneMid, 8, 30);
  const neck: readonly Pt[] = [[11, -52], [15, -57], [19, -62], [23, -67], [27, -71]];
  neck.forEach(([nx, y0], i) => {
    const ny = y0 + headY * ((i + 1) / neck.length);
    ctx.fillStyle = boneLit;
    poly(ctx, [[nx - 4, ny - 2], [nx + 4, ny - 4], [nx + 3, ny + 2], [nx - 3, ny + 3]]);
    ctx.fill();
    poly(ctx, [[nx - 3, ny - 2], [nx - 9, ny - 6], [nx - 2, ny + 1]]);
    ctx.fill();
  });

  ctx.save();
  ctx.translate(29, -73 + headY);
  fillArmorGrad([[-3, -5], [-16, -18], [-27, -19], [-13, -12], [-4, -1]], boneMid, boneLit, -27, -3);
  fillArmorGrad([[-5, -1], [-19, -10], [-25, -9], [-12, -5]], '#1c1518', boneMid, -25, -5);
  if (isDraco) {
    fillArmorGrad([[-1, -7], [4, -16], [7, -6]], '#4c1d95', '#c084fc', -1, 7);
  } else {
    ctx.fillStyle = boneLit;
    poly(ctx, [[-1, -7], [4, -13], [6, -6]]);
    ctx.fill();
  }
  ctx.fillStyle = rgba(coreGlow, 0.72);
  poly(ctx, [[2, 0], [18, 2], [14, 7], [1, 5]]);
  ctx.fill();
  fillArmorGrad([[-6, -5], [6, -9], [21, -4], [25, 1], [19, 3], [5, 1], [-5, 3]], boneMid, boneLit, -6, 25);
  ctx.fillStyle = '#e5dccb';
  for (const fx of [9, 13, 17, 21]) {
    poly(ctx, [[fx, 1.5], [fx + 1.2, 5.2], [fx + 2.4, 1.8]]);
    ctx.fill();
  }
  const jaw = 3.4 + 1.8 * Math.max(0, Math.sin(turn * (phase - 0.05)));
  fillArmorGrad([[-2, 3], [19, 4 + jaw], [15, 8 + jaw], [-4, 6]], '#261d1c', boneMid, -4, 19);
  for (const fx of [7, 11, 15]) {
    poly(ctx, [[fx, 4 + jaw * 0.8], [fx + 1.2, 1.2 + jaw * 0.6], [fx + 2.2, 4 + jaw * 0.8]]);
    ctx.fill();
  }
  ctx.fillStyle = '#08050b';
  poly(ctx, [[1, -5.2], [8.5, -5.5], [6.5, -1.8], [1.5, -2.2]]);
  ctx.fill();
  ctx.fillStyle = eyeGlow;
  poly(ctx, [[3.2, -4.4], [6.8, -4.2], [5.4, -2.8]]);
  ctx.fill();
  ctx.restore();

  drawWing(NEAR_SHOULDER, near, true);
  ctx.restore();
}
