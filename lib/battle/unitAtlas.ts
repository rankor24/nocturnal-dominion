/**
 * Shared 2048x1024 (16x8 grid of 128x128 tiles) Moonlit Rim Phalanx sprite atlas
 * for all 28 Nocturnal Dominion units across 3 states (0 = march A, 1 = march B, 2 = corpse).
 *
 * Baked once lazily on an offscreen 2D canvas, then uploaded as a mipmapped WebGL2 texture
 * for 1-draw-call GPU instanced battles (swarmDraw.ts & mapBattleLayer.ts) and 2D fallback rendering.
 */

export const ATLAS_COLS = 16;
export const ATLAS_ROWS = 8;
export const ATLAS_TILE = 128;

interface UnitAtlasSpec {
  id: string;
  arch: string;
  flying: boolean;
  scale: number;
}

export const UNIT_ATLAS_SPECS: readonly UnitAtlasSpec[] = [
  // UNDEAD (15)
  { id: 'zombie', arch: 'shambler', flying: false, scale: 0.96 },
  { id: 'rotting_hulk', arch: 'hulk', flying: false, scale: 1.48 },
  { id: 'skeleton_warrior', arch: 'skeleton', flying: false, scale: 0.96 },
  { id: 'skeleton_archer', arch: 'sk_archer', flying: false, scale: 0.96 },
  { id: 'skeleton_champion', arch: 'sk_champ', flying: false, scale: 1.15 },
  { id: 'spectre', arch: 'spectre', flying: true, scale: 1.18 },
  { id: 'banshee', arch: 'banshee', flying: true, scale: 1.25 },
  { id: 'blood_knight', arch: 'knight_dark', flying: false, scale: 1.25 },
  { id: 'vampire_marksman', arch: 'vamp_bow', flying: false, scale: 1.10 },
  { id: 'sanguine_lord', arch: 'sanguine', flying: false, scale: 1.38 },
  { id: 'lich', arch: 'lich', flying: false, scale: 1.20 },
  { id: 'ancient_lich', arch: 'ancient_lich', flying: false, scale: 1.30 },
  { id: 'bone_dragon', arch: 'bone_dragon', flying: true, scale: 2.35 },
  { id: 'dracolich', arch: 'dracolich', flying: true, scale: 2.50 },
  { id: 'vampire_lord_hero', arch: 'vamp_hero', flying: false, scale: 1.52 },
  // MERCENARIES (3)
  { id: 'sellsword', arch: 'sellsword', flying: false, scale: 1.04 },
  { id: 'heavy_arbalest', arch: 'arbalest', flying: false, scale: 1.10 },
  { id: 'cultist_warlock', arch: 'warlock', flying: false, scale: 1.14 },
  // HUMAN / INQUISITION (10)
  { id: 'peasant_militia', arch: 'peasant', flying: false, scale: 0.92 },
  { id: 'town_guard', arch: 'guard', flying: false, scale: 1.05 },
  { id: 'crossbowman', arch: 'crossbow', flying: false, scale: 0.98 },
  { id: 'battle_priest', arch: 'priest', flying: false, scale: 1.14 },
  { id: 'crusader', arch: 'crusader', flying: false, scale: 1.26 },
  { id: 'inquisitor', arch: 'inquisitor', flying: false, scale: 1.20 },
  { id: 'witch_hunter', arch: 'witch_hunter', flying: false, scale: 1.18 },
  { id: 'bombard_cannon', arch: 'cannon', flying: false, scale: 1.55 },
  { id: 'vampire_hunter', arch: 'vamp_hunter', flying: false, scale: 1.38 },
  { id: 'seraphim', arch: 'seraphim', flying: true, scale: 2.35 },
];

const INDEX_BY_ID = new Map<string, number>();
const SCALE_BY_ID = new Map<string, number>();
UNIT_ATLAS_SPECS.forEach((spec, idx) => {
  INDEX_BY_ID.set(spec.id, idx);
  SCALE_BY_ID.set(spec.id, spec.scale);
});

export const unitAtlasIndex = (defId: string): number => INDEX_BY_ID.get(defId) ?? 0;
export const unitAtlasScale = (defId: string): number => SCALE_BY_ID.get(defId) ?? 1.0;

const hexRgb = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h[0] + h[0] + h[1] + h[1] + h[2] + h[2] : h;
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const rgba = (hex: string, a: number): string => {
  const [r, g, b] = hexRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
};

const poly = (ctx: CanvasRenderingContext2D, pts: readonly (readonly [number, number])[]) => {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
};

const isSkeletonArch = (a: string) =>
  a === 'skeleton' || a === 'sk_archer' || a === 'sk_champ' || a === 'lich' || a === 'ancient_lich';

function paintMoonlitPhalanxTile(ctx: CanvasRenderingContext2D, u: UnitAtlasSpec, state: 0 | 1 | 2) {
  const a = u.arch;
  const cx = 64;
  const gy = 104;
  const rim = 'rgba(226, 194, 194, 0.34)';
  const bone = '#b0a38e';
  const boneDark = '#6b6052';
  const obs = '#120e19';
  const lit = '#342c40';
  const ironDark = '#1c1926';
  const ironMid = '#464d5e';
  const ironRim = '#7a8396';
  const crimson = '#6e171d';
  const crimsonBright = '#9b222a';
  const gilt = '#9e7f42';
  const giltBright = '#c7a45a';

  if (state === 2) {
    ctx.save();
    ctx.translate(cx, gy - 4);
    ctx.fillStyle = 'rgba(78, 12, 16, 0.62)';
    poly(ctx, [[-26, 2], [-10, -7], [14, -4], [27, 4], [10, 9], [-18, 7]]);
    ctx.fill();
    ctx.fillStyle = obs;
    if (a === 'bone_dragon' || a === 'dracolich') {
      poly(ctx, [[-38, 4], [-22, -13], [-4, -5], [16, -11], [36, 2], [18, 9], [-24, 8]]);
      ctx.fill();
      ctx.strokeStyle = boneDark;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(-26, -3);
      ctx.lineTo(-4, -9);
      ctx.lineTo(14, -2);
      ctx.stroke();
    } else if (a === 'seraphim') {
      ctx.strokeStyle = '#3f3524';
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.ellipse(0, 1, 20, 6, 0.15, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = gilt;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    } else if (a === 'cannon') {
      poly(ctx, [[-24, 4], [-14, -10], [16, -6], [22, 4]]);
      ctx.fill();
      ctx.strokeStyle = ironMid;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(-4, -2, 8, 0.2, Math.PI * 1.4);
      ctx.stroke();
    } else {
      poly(ctx, [[-20, 2], [-11, -7], [4, -4], [20, 1], [11, 7], [-14, 6]]);
      ctx.fill();
      ctx.strokeStyle = ironMid;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(-6, 4);
      ctx.lineTo(19, -8);
      ctx.stroke();
      ctx.fillStyle = isSkeletonArch(a) ? boneDark : '#322b3b';
      poly(ctx, [[-12, -5], [-4, -3], [-6, 2], [-14, 1]]);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  const bob = u.flying ? (state === 1 ? 4 : 1) : (state === 1 ? 2.5 : 0);
  const step = u.flying ? 0 : (state === 1 ? 5 : -4);

  ctx.fillStyle = 'rgba(0,0,0,0.34)';
  if (a === 'bone_dragon' || a === 'dracolich' || a === 'seraphim') {
    ctx.beginPath();
    ctx.ellipse(cx + 12, gy + 10, 40, 10, 0.15, 0, Math.PI * 2);
    ctx.fill();
  } else if (u.flying) {
    ctx.beginPath();
    ctx.ellipse(cx + 14, gy + 8, 21, 7, 0.2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.ellipse(cx + 17, gy + 3, 21, 7, 0.22, 0, Math.PI * 2);
    ctx.fill();
  }

  const strokeRim = (pts: readonly (readonly [number, number])[], lw = 1.6, col = rim) => {
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();
  };

  const fillArmorGrad = (
    pts: readonly (readonly [number, number])[],
    shadeC = obs,
    litC = lit,
    rx1 = -16,
    rx2 = 16,
  ) => {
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

  const drawSkull = (x: number, y: number, s = 1.0, cBone = bone, cGlow = '#b91c1c') => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    fillArmorGrad([[-5.5, -2], [-6.5, -7.5], [-3, -10.5], [4, -10], [6.5, -6], [5, -1], [4, 2.5], [-3.5, 2.5]], boneDark, cBone, -6, 6);
    ctx.fillStyle = '#09060d';
    poly(ctx, [[-1.5, -5.5], [4.5, -6], [4, -3], [-1, -3]]);
    ctx.fill();
    ctx.fillStyle = cGlow;
    ctx.fillRect(1.5, -5.2, 2.2, 1.5);
    ctx.fillStyle = '#1c1512';
    ctx.fillRect(-2, 0.5, 5, 1.2);
    ctx.restore();
  };

  const drawArmorHelm = (x: number, y: number, styleH: string, litC = ironRim, darkC = ironDark) => {
    ctx.save();
    ctx.translate(x, y);
    if (styleH === 'greathelm') {
      fillArmorGrad([[-6.5, 2], [-7, -11], [0, -13], [7, -11], [6.5, 2]], darkC, litC, -7, 7);
      ctx.fillStyle = '#07050a';
      ctx.fillRect(-5, -6.5, 11, 2.2);
      ctx.fillStyle = gilt;
      ctx.fillRect(-0.8, -11, 1.6, 11);
      ctx.fillRect(-5, -7.2, 10, 1.2);
    } else if (styleH === 'sallet') {
      fillArmorGrad([[-11, -3], [-7, -10.5], [1, -12.5], [8, -9], [7, 1], [-6, 1]], darkC, litC, -8, 8);
      ctx.fillStyle = '#07050a';
      ctx.fillRect(-1, -5.5, 8, 2.2);
    } else if (styleH === 'barbute_horned') {
      fillArmorGrad([[-6, 2], [-7.5, -10], [0, -13], [7.5, -10], [6, 2]], darkC, litC, -7, 7);
      ctx.fillStyle = ironDark;
      poly(ctx, [[-6, -8], [-13, -21], [-3, -11]]);
      ctx.fill();
      poly(ctx, [[6, -8], [13, -21], [3, -11]]);
      ctx.fill();
      ctx.fillStyle = '#07050a';
      poly(ctx, [[-2, -6], [5, -6], [3.5, 1], [0, 1]]);
      ctx.fill();
      ctx.fillStyle = crimsonBright;
      ctx.fillRect(1.5, -5.2, 2.2, 1.4);
    } else if (styleH === 'hood') {
      fillArmorGrad([[-8, 2], [-9, -8], [-1, -14.5], [7.5, -8.5], [6, 2]], '#120e18', litC, -8, 7);
      ctx.fillStyle = '#060409';
      poly(ctx, [[-1, -8], [5.5, -8], [5, -0.5], [-1, -0.5]]);
      ctx.fill();
    } else {
      fillArmorGrad([[-5.5, 2], [-6, -9], [0, -11.5], [6, -9], [5, 2]], '#2c242b', litC, -6, 6);
      ctx.fillStyle = '#09060c';
      ctx.fillRect(0, -6, 4.5, 1.8);
      ctx.fillStyle = crimsonBright;
      ctx.fillRect(1.8, -5.8, 1.8, 1.3);
    }
    ctx.restore();
  };

  ctx.save();
  ctx.translate(cx, gy - bob);

  if (a === 'bone_dragon' || a === 'dracolich') {
    const isDraco = a === 'dracolich';
    const coreGlow = isDraco ? '#9333ea' : '#991b1b';
    const eyeGlow = isDraco ? '#d8b4fe' : '#ef4444';
    const memShade = isDraco ? '#1c0d2b' : '#2e090d';
    const memLit = isDraco ? '#3b1c54' : '#5c141a';
    const boneLit = isDraco ? '#9f9082' : '#c7b89e';
    const boneMid = isDraco ? '#5d5248' : '#786b59';
    const wy = state === 1 ? -3.0 : 2.2;

    const drawSweptWing = (
      ox: number, oy: number, elx: number, ely: number, tipx: number, tipy: number,
      f1x: number, f1y: number, f2x: number, f2y: number, f3x: number, f3y: number, front: boolean,
    ) => {
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.quadraticCurveTo((ox + elx) * 0.5, ely - 3, elx, ely);
      ctx.quadraticCurveTo((elx + tipx) * 0.52, tipy - 4, tipx, tipy);
      ctx.quadraticCurveTo((tipx + f1x) * 0.44, (tipy + f1y) * 0.52, f1x, f1y);
      ctx.quadraticCurveTo((f1x + f2x) * 0.44, (f1y + f2y) * 0.46, f2x, f2y);
      ctx.quadraticCurveTo((f2x + f3x) * 0.44, (f2y + f3y) * 0.46, f3x, f3y);
      ctx.quadraticCurveTo((f3x + ox) * 0.46, (f3y + oy) * 0.46, ox - 4, oy + 7);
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
      for (const [fx, fy] of [[tipx, tipy], [f1x, f1y], [f2x, f2y], [f3x, f3y]] as const) {
        ctx.fillStyle = bCol;
        poly(ctx, [[elx - 1.4, ely - 1.4], [elx + 1.4, ely + 1.4], [fx, fy]]);
        ctx.fill();
      }
      ctx.fillStyle = obs;
      poly(ctx, [[ox - 2, oy - 3], [elx - 3, ely - 3], [elx + 2, ely + 3], [ox + 2, oy + 3]]);
      ctx.fill();
      ctx.fillStyle = bCol;
      poly(ctx, [[ox - 1, oy - 1.6], [elx - 1.5, ely - 1.8], [elx + 1, ely + 1.2], [ox + 1, oy + 1.4]]);
      ctx.fill();
      poly(ctx, [[elx - 2, ely], [elx + (front ? 3 : -3), ely - 9], [elx + 3, ely + 1]]);
      ctx.fill();
    };

    ctx.save();
    ctx.scale(0.90, 0.90);
    drawSweptWing(10, -52, 26, -88 + wy, 50, -84 + wy, 48, -56 + wy * 0.5, 34, -52 + wy * 0.3, 20, -46, false);

    fillArmorGrad(
      [
        [-6, -34], [-22, -27], [-38, -21], [-55, -26 - wy * 0.4], [-48, -19 - wy * 0.4],
        [-36, -15], [-20, -19], [-4, -26],
      ],
      boneMid, boneLit, -55, -4,
    );
    ctx.fillStyle = boneLit;
    poly(ctx, [[-53, -24 - wy * 0.4], [-63, -31 - wy * 0.4], [-55, -18 - wy * 0.4]]);
    ctx.fill();
    for (const [sx, sy] of [[-44, -21], [-32, -23], [-21, -26], [-11, -31]] as const) {
      poly(ctx, [[sx, sy], [sx - 4, sy - 6.5], [sx + 3.5, sy - 1]]);
      ctx.fill();
    }

    fillArmorGrad([[-12, -32], [-20, -21], [-15, -17], [-6, -26]], boneMid, boneLit, -20, -6);
    fillArmorGrad([[-18, -20], [-9, -11], [-6, -13], [-14, -21]], boneMid, boneLit, -18, -6);
    ctx.fillStyle = boneLit;
    poly(ctx, [[-9, -12], [-15, -7], [-11, -8], [-7, -5], [-6, -10], [-2, -6], [-4, -12]]);
    ctx.fill();

    const cg = ctx.createRadialGradient(5, -44, 1, 5, -44, 17);
    cg.addColorStop(0, rgba(coreGlow, 0.72));
    cg.addColorStop(0.6, rgba(coreGlow, 0.25));
    cg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(5, -44, 17, 0, Math.PI * 2);
    ctx.fill();
    fillArmorGrad([[-12, -44], [6, -57], [19, -46], [9, -31], [-8, -32]], '#140c16', '#2b1b29', -12, 19);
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

    const neckPts = [[11, -52], [15, -57], [19, -62], [23, -67], [27, -71]] as const;
    fillArmorGrad([[8, -50], [23, -72], [30, -68], [16, -47]], '#1a1218', boneMid, 8, 30);
    for (const [nx, ny] of neckPts) {
      ctx.fillStyle = boneLit;
      poly(ctx, [[nx - 4, ny - 2], [nx + 4, ny - 4], [nx + 3, ny + 2], [nx - 3, ny + 3]]);
      ctx.fill();
      poly(ctx, [[nx - 3, ny - 2], [nx - 9, ny - 6], [nx - 2, ny + 1]]);
      ctx.fill();
    }

    ctx.save();
    ctx.translate(29, -73);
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
    const jDrop = state === 1 ? 5.2 : 3.4;
    fillArmorGrad([[-2, 3], [19, 4 + jDrop], [15, 8 + jDrop], [-4, 6]], '#261d1c', boneMid, -4, 19);
    for (const fx of [7, 11, 15]) {
      poly(ctx, [[fx, 4 + jDrop * 0.8], [fx + 1.2, 1.2 + jDrop * 0.6], [fx + 2.2, 4 + jDrop * 0.8]]);
      ctx.fill();
    }
    ctx.fillStyle = '#08050b';
    poly(ctx, [[1, -5.2], [8.5, -5.5], [6.5, -1.8], [1.5, -2.2]]);
    ctx.fill();
    ctx.fillStyle = eyeGlow;
    poly(ctx, [[3.2, -4.4], [6.8, -4.2], [5.4, -2.8]]);
    ctx.fill();
    ctx.restore();

    drawSweptWing(2, -47, -18, -92 - wy, -58, -82 - wy, -54, -48 - wy * 0.5, -36, -54 - wy * 0.3, -18, -42, true);
    ctx.restore();
    ctx.restore();
    return;
  }

  if (a === 'seraphim') {
    ctx.save();
    ctx.translate(0, -46);
    ctx.scale(0.88, 0.88);
    for (let k = 0; k < 6; k++) {
      const side = k % 2 === 0 ? -1 : 1;
      const tier = Math.floor(k / 2);
      const ang = [-0.62, 0.02, 0.66][tier] + (state === 1 ? -0.10 : 0.07) * (tier - 1);
      ctx.save();
      if (side === -1) ctx.scale(-1, 1);
      ctx.rotate(ang);
      const wg = ctx.createLinearGradient(8, -12, 48, 12);
      wg.addColorStop(0, '#3a2815');
      wg.addColorStop(0.55, tier === 1 ? '#5c421d' : '#291e14');
      wg.addColorStop(1, '#120d14');
      ctx.fillStyle = wg;
      poly(ctx, [[8, 0], [34 + tier * 4, -14], [46 + tier * 4, 0], [30 + tier * 3, 10]]);
      ctx.fill();
      ctx.strokeStyle = tier === 1 ? giltBright : gilt;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      strokeRim([[14, -2], [38, -6]], 1.2, 'rgba(199,164,90,0.65)');
      strokeRim([[14, 2], [35, 4]], 1.2, 'rgba(158,127,66,0.50)');
      ctx.restore();
    }
    for (let i = 0; i < 3; i++) {
      ctx.save();
      ctx.rotate(i * 1.05 + (state === 1 ? 0.20 : 0));
      ctx.strokeStyle = '#09070c';
      ctx.lineWidth = 5.5;
      ctx.beginPath();
      ctx.ellipse(0, 0, 22, 10.5, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = i === 1 ? giltBright : gilt;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.ellipse(0, 0, 22, 10.5, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#c2410c';
      ctx.fillRect(21, -1.2, 2.5, 2.5);
      ctx.fillRect(-23.5, -1.2, 2.5, 2.5);
      ctx.restore();
    }
    const fg = ctx.createRadialGradient(0, 0, 1, 0, 0, 14);
    fg.addColorStop(0, '#fde68a');
    fg.addColorStop(0.5, '#b45309');
    fg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#450a0a';
    ctx.beginPath();
    ctx.ellipse(0, 0, 2.2, 6.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.restore();
    return;
  }

  if (a === 'cannon') {
    strokeRim([[-24, 0], [-26, -68]], 3.0, obs);
    strokeRim([[-24, 0], [-26, -68]], 1.4, ironMid);
    fillArmorGrad([[-25, -66], [-4, -60], [-12, -52], [-6, -42], [-25, -40]], '#3b0a0e', crimsonBright, -25, -4);
    fillArmorGrad([[-28, -4], [-20, -18], [16, -18], [20, -4]], '#18141c', '#3b3342', -28, 20);
    fillArmorGrad([[-18, -22], [32, -38], [35, -18], [-15, -10]], ironDark, ironRim, -18, 35);
    for (const bx of [-4, 10, 22]) strokeRim([[bx, -26 - bx * 0.3], [bx + 3, -12 - bx * 0.25]], 2.2, gilt);
    ctx.fillStyle = '#c2410c';
    ctx.beginPath();
    ctx.ellipse(33, -28, 2.8, 7.2, -0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#141019';
    ctx.strokeStyle = ironMid;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(-2, -14, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    for (let sp = 0; sp < 6; sp++) {
      const ang = (sp / 6) * Math.PI * 2 + (state === 1 ? 0.15 : 0);
      strokeRim([[-2, -14], [-2 + Math.cos(ang) * 14, -14 + Math.sin(ang) * 14]], 1.6, ironRim);
    }
    ctx.fillStyle = '#27272a';
    ctx.strokeStyle = rim;
    ctx.lineWidth = 1.0;
    for (const cb of [[20, -2], [27, -2], [23.5, -7]] as const) {
      ctx.beginPath();
      ctx.arc(cb[0], cb[1], 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (a === 'spectre' || a === 'banshee') {
    const wisp = state === 1 ? 4 : -3;
    const eCol = a === 'spectre' ? '#7dd3fc' : '#bae6fd';
    const sg = ctx.createLinearGradient(0, -76, 0, -2);
    sg.addColorStop(0, a === 'spectre' ? '#3b4a62' : '#4f607a');
    sg.addColorStop(0.55, '#1b2434');
    sg.addColorStop(1, 'rgba(13, 18, 28, 0.15)');
    ctx.fillStyle = sg;
    if (a === 'spectre') {
      poly(ctx, [[0, -74], [-15, -52], [-22, -14 + wisp], [-12, -26], [-5, -4 - wisp], [3, -24], [11, -10 + wisp], [14, -46]]);
      ctx.fill();
      ctx.strokeStyle = 'rgba(148,163,184,0.45)';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      drawSkull(1, -59, 0.88, '#94a3b8', eCol);
      strokeRim([[4, -14], [22, -80]], 2.6, '#334155');
      ctx.beginPath();
      ctx.moveTo(22, -80);
      ctx.quadraticCurveTo(38, -76, 44, -56);
      ctx.quadraticCurveTo(34, -67, 20, -71);
      ctx.closePath();
      const bg = ctx.createLinearGradient(20, -80, 44, -56);
      bg.addColorStop(0, '#cbd5e1');
      bg.addColorStop(1, '#334155');
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.strokeStyle = 'rgba(186,230,253,0.55)';
      ctx.lineWidth = 1.1;
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(3, -74);
      ctx.quadraticCurveTo(-18, -72 + wisp * 0.4, -29, -46 + wisp);
      ctx.quadraticCurveTo(-22, -26, -18, -8 - wisp);
      ctx.lineTo(-7, -23);
      ctx.lineTo(1, -5);
      ctx.lineTo(10, -24);
      ctx.quadraticCurveTo(16, -42, 13, -60);
      ctx.quadraticCurveTo(10, -72, 3, -74);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(186,230,253,0.42)';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      strokeRim([[-11, -64], [-22, -32]], 1.4, 'rgba(186,230,253,0.34)');
      strokeRim([[-2, -56], [-6, -22]], 1.2, 'rgba(186,230,253,0.28)');
      drawSkull(3, -61, 0.90, '#cbd5e1', eCol);
      fillArmorGrad([[6, -48], [24, -52 - wisp * 0.3], [28, -48 - wisp * 0.3], [7, -43]], '#1e293b', '#94a3b8', 6, 28);
      fillArmorGrad([[5, -39], [22, -34 + wisp * 0.3], [26, -30 + wisp * 0.3], [6, -35]], '#1e293b', '#94a3b8', 5, 26);
    }
    ctx.restore();
    return;
  }

  const drawLegs = (spreadX: number, hHip: number) => {
    fillArmorGrad([[-spreadX - 3, hHip], [-spreadX + 2.5, hHip], [-spreadX + 1.5 - step * 0.5, 0], [-spreadX - 3.5 - step * 0.5, 0]], '#0c0912', '#2d2638', -12, 12);
    fillArmorGrad([[spreadX - 2.5, hHip], [spreadX + 3, hHip], [spreadX + 3.5 + step * 0.5, 0], [spreadX - 1.5 + step * 0.5, 0]], '#0c0912', '#251f2e', -12, 12);
  };

  const drawRaggedCloak = (xTop: number, yTop: number, wBot: number, colShade: string, colLit: string) => {
    fillArmorGrad([[xTop, yTop], [-wBot - 6, -12], [-wBot + 2, -2], [-wBot + 9, -9], [wBot * 0.2, -3], [6, yTop + 12]], colShade, colLit, -wBot - 6, 6);
  };

  if (a === 'shambler') {
    drawLegs(5, -22);
    drawRaggedCloak(-8, -50, 13, '#171513', '#383830');
    fillArmorGrad([[-10, -20], [-14, -48], [2, -55], [14, -46], [9, -20]], '#1a1714', '#4a4d3f', -14, 14);
    ctx.fillStyle = '#4a0e12';
    poly(ctx, [[-4, -44], [8, -46], [5, -28], [-3, -30]]);
    ctx.fill();
    for (const ry of [-42, -37]) strokeRim([[-3, ry], [6, ry]], 1.4, boneDark);
    drawSkull(7, -56, 0.96, '#878a78', crimsonBright);
    fillArmorGrad([[8, -46], [22, -41 + step * 0.3], [26, -37 + step * 0.3], [20, -35 + step * 0.3], [8, -39]], '#21201a', '#525645', 8, 26);
  } else if (a === 'hulk') {
    drawLegs(11, -24);
    drawRaggedCloak(-16, -58, 18, '#171211', '#3b332c');
    fillArmorGrad([[-20, -18], [-25, -54], [-11, -76], [13, -70], [23, -48], [16, -18]], '#1a1514', '#574e44', -25, 23);
    ctx.fillStyle = '#38090c';
    poly(ctx, [[-8, -58], [9, -60], [7, -33], [-6, -31]]);
    ctx.fill();
    for (const ry of [-53, -47, -41]) strokeRim([[-7, ry], [8, ry]], 1.8, bone);
    strokeRim([[-17, -64], [14, -59]], 3.0, ironMid);
    strokeRim([[-14, -63], [-18, -38]], 2.2, ironRim);
    drawSkull(3, -68, 1.06, '#7a7064', crimsonBright);
    fillArmorGrad([[12, -52], [23, -38], [19, -32], [8, -45]], '#1d1816', '#524940', 8, 23);
    strokeRim([[16, -28], [29, -56]], 4.0, '#4f3322');
    fillArmorGrad([[23, -46], [35, -78], [49, -68], [44, -52], [38, -51], [35, -41]], '#212530', ironRim, 23, 49);
    ctx.fillStyle = crimson;
    poly(ctx, [[34, -74], [47, -66], [42, -52], [35, -58]]);
    ctx.fill();
    ctx.fillStyle = '#120e19';
    ctx.beginPath();
    ctx.arc(38, -69, 2.2, 0, Math.PI * 2);
    ctx.fill();
  } else if (a === 'skeleton' || a === 'sk_archer') {
    drawLegs(6, -24);
    drawRaggedCloak(-7, -54, 13, '#210e12', crimson);
    fillArmorGrad([[-10, -22], [-13, -52], [12, -52], [10, -22]], '#17131a', '#48444f', -13, 12);
    for (const ry of [-46, -40, -34]) strokeRim([[-6, ry], [6, ry]], 1.8, bone);
    drawSkull(0, -57, 0.96, bone, crimsonBright);
    if (a === 'skeleton') {
      drawArmorHelm(0, -61, 'sallet', '#616775', '#1c1926');
      fillArmorGrad([[-16, -50], [-4, -50], [-4, -29], [-10, -22], [-16, -29]], '#2b1014', '#5c1e24', -16, -4);
      ctx.strokeStyle = ironMid;
      ctx.lineWidth = 1.3;
      ctx.stroke();
      strokeRim([[8, -40], [26, -68]], 2.8, ironRim);
      strokeRim([[4, -44], [13, -38]], 2.0, gilt);
    } else {
      drawArmorHelm(0, -58, 'hood', '#3f384a', obs);
      ctx.strokeStyle = '#6b5440';
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(9, -44, 21, -1.15, 1.15);
      ctx.stroke();
      strokeRim([[-3, -44], [30, -44]], 1.8, bone);
    }
  } else if (a === 'sk_champ') {
    drawLegs(7, -26);
    drawRaggedCloak(-9, -60, 16, '#210d13', '#521720');
    fillArmorGrad([[-12, -24], [-18, -58], [-6, -64], [12, -62], [16, -50], [10, -24]], obs, ironMid, -18, 16);
    drawArmorHelm(0, -64, 'barbute_horned', ironRim, ironDark);
    fillArmorGrad([[-18, -54], [-5, -54], [-5, -27], [-11.5, -18], [-18, -27]], '#1a1622', ironMid, -18, -5);
    strokeRim([[10, -40], [31, -90]], 3.6, ironRim);
    strokeRim([[4, -46], [16, -36]], 2.5, gilt);
  } else if (a === 'knight_dark' || a === 'sanguine' || a === 'vamp_hero') {
    const isLord = a === 'sanguine';
    const isHero = a === 'vamp_hero';
    drawLegs(6, -26);
    drawRaggedCloak(-6, -64, 20, '#300b10', crimson);
    fillArmorGrad(
      [[-9, -24], [-14 - (isLord ? 4 : 0), -58], [-12, -76], [-4, -64], [4, -64], [12, -76], [14 + (isLord ? 4 : 0), -58], [9, -24]],
      '#160d17', '#54242d', -16, 16,
    );
    if (isLord) {
      drawArmorHelm(0, -67, 'barbute_horned', giltBright, '#21141c');
      strokeRim([[-12, -46], [-18, -32]], 2.0, gilt);
      fillArmorGrad([[-21, -36], [-14, -36], [-16, -28], [-19, -28]], crimson, giltBright, -21, -14);
      strokeRim([[11, -34], [15, -96]], 3.6, ironRim);
      strokeRim([[11, -34], [15, -96]], 1.6, crimson);
    } else if (isHero) {
      drawArmorHelm(0, -67, 'pale', '#8a7a78', '#21151d');
      strokeRim([[-18, -34], [26, -94]], 4.4, obs);
      strokeRim([[-18, -34], [26, -94]], 2.2, ironRim);
      strokeRim([[-11, -50], [-4, -40]], 2.8, giltBright);
    } else {
      drawArmorHelm(0, -67, 'sallet', '#646c7d', '#1d141c');
      fillArmorGrad([[-17, -56], [-4, -56], [-4, -30], [-10.5, -21], [-17, -30]], '#2e0d12', '#6b1d25', -17, -4);
      strokeRim([[10, -40], [14, -92]], 2.8, ironRim);
    }
  } else if (a === 'vamp_bow') {
    drawLegs(6, -24);
    drawRaggedCloak(-8, -60, 17, '#290b10', '#541821');
    fillArmorGrad([[-12, -22], [-14, -58], [11, -58], [10, -22]], obs, '#4a1b24', -14, 11);
    drawArmorHelm(0, -62, 'hood', '#59212b', obs);
    ctx.strokeStyle = crimsonBright;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.arc(11, -50, 19, -1.1, 1.1);
    ctx.stroke();
    strokeRim([[4, -50], [33, -50]], 1.8, bone);
  } else if (a === 'lich' || a === 'ancient_lich') {
    const isAnc = a === 'ancient_lich';
    drawRaggedCloak(-10, -60, 19, '#120b1c', '#2e1d47');
    fillArmorGrad([[-16, 0], [-18, -54], [-22, -62], [-8, -66], [8, -66], [22, -62], [18, -54], [14, 0]], '#130e1f', '#382752', -22, 22);
    ctx.fillStyle = '#4c1d95';
    poly(ctx, [[-5, -60], [0, -10], [5, -60]]);
    ctx.fill();
    drawSkull(0, -69, 0.98, bone, '#a855f7');
    strokeRim([[-6, -74], [-7, -86], [-2, -79], [0, -90 - (isAnc ? 5 : 0)], [3, -79], [7, -86], [6, -74]], 2.0, gilt);
    if (!isAnc) {
      strokeRim([[16, -2], [18, -86]], 2.4, gilt);
      ctx.fillStyle = '#581c87';
      poly(ctx, [[18, -96], [23, -88], [18, -80], [13, -88]]);
      ctx.fill();
      ctx.strokeStyle = '#c084fc';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    } else {
      strokeRim([[4, -52], [20, -48]], 2.2, bone);
      strokeRim([[4, -40], [20, -44]], 2.2, bone);
      fillArmorGrad([[23, -57], [29, -46], [23, -35], [17, -46]], '#3b0764', '#a855f7', 17, 29);
      ctx.strokeStyle = gilt;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(23, -46, 11, 5, 0.5, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (a === 'sellsword' || a === 'guard') {
    drawLegs(6, -25);
    drawRaggedCloak(-8, -56, 14, a === 'sellsword' ? '#261a0e' : '#181e2c', a === 'sellsword' ? '#5c3f1e' : '#32415c');
    fillArmorGrad([[-11, -22], [-14, -56], [14, -56], [11, -22]], obs, a === 'sellsword' ? '#6b4d2b' : ironMid, -14, 14);
    drawArmorHelm(0, -60, 'sallet', ironRim, ironDark);
    fillArmorGrad([[-16, -52], [-4, -52], [-4, -30], [-10, -22], [-16, -30]], a === 'sellsword' ? '#57300e' : '#1f2c42', gilt, -16, -4);
    ctx.strokeStyle = gilt;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    if (a === 'guard') {
      strokeRim([[14, -2], [14, -92]], 2.6, ironMid);
      fillArmorGrad([[14, -86], [25, -81], [23, -68], [14, -72]], ironDark, ironRim, 14, 25);
    } else {
      strokeRim([[12, -38], [26, -72]], 3.0, ironRim);
      strokeRim([[8, -42], [17, -36]], 2.0, gilt);
    }
  } else if (a === 'arbalest' || a === 'crossbow' || a === 'vamp_hunter') {
    drawLegs(6, -24);
    drawRaggedCloak(-9, -54, a === 'vamp_hunter' ? 17 : 12, '#181620', a === 'vamp_hunter' ? '#4d3a42' : '#353c4a');
    fillArmorGrad([[-11, -20], [-13, -54], [12, -54], [10, -20]], obs, '#434b5c', -13, 12);
    if (a === 'vamp_hunter') strokeRim([[-7, -50], [7, -28]], 2.4, gilt);
    drawArmorHelm(0, -58, a === 'vamp_hunter' ? 'hood' : 'sallet', ironRim, ironDark);
    strokeRim([[2, -46], [29, -46]], 2.8, ironMid);
    strokeRim([[22, -58], [26, -46], [22, -34]], 2.6, gilt);
    if (a === 'arbalest') {
      fillArmorGrad([[10, -44], [23, -44], [23, 0], [10, 0]], '#291e16', '#594131', 10, 23);
      ctx.strokeStyle = gilt;
      ctx.lineWidth = 1.6;
      ctx.strokeRect(10, -44, 13, 44);
    }
  } else if (a === 'warlock') {
    drawRaggedCloak(-10, -56, 17, '#140c18', '#421924');
    fillArmorGrad([[-14, 0], [-14, -54], [0, -68], [14, -54], [14, 0]], obs, '#4a1c26', -14, 14);
    drawArmorHelm(0, -64, 'barbute_horned', '#6e2835', obs);
    strokeRim([[-12, -38], [-23, -48]], 2.4, ironRim);
    strokeRim([[16, 0], [18, -80]], 2.4, ironMid);
    ctx.fillStyle = '#581c87';
    poly(ctx, [[18, -87], [22, -80], [18, -74], [14, -80]]);
    ctx.fill();
  } else if (a === 'peasant') {
    drawLegs(5, -22);
    drawRaggedCloak(-8, -50, 14, '#1c1714', '#4d4137');
    fillArmorGrad([[-9, -18], [-11, -50], [9, -50], [10, -18]], '#241d18', '#5e5044', -11, 10);
    drawArmorHelm(0, -54, 'hood', '#615246', '#211a15');
    strokeRim([[4, -36], [25, -66]], 2.2, '#6e645b');
    fillArmorGrad([[22, -62], [31, -72], [26, -80], [20, -68]], '#36322f', ironRim, 20, 31);
    strokeRim([[-9, -36], [-17, -64]], 2.2, '#4f311b');
    ctx.fillStyle = '#431407';
    ctx.fillRect(-20, -68, 6, 6);
    ctx.fillStyle = '#b45309';
    poly(ctx, [[-20, -68], [-17, -77], [-14, -68]]);
    ctx.fill();
  } else if (a === 'crusader') {
    drawLegs(7, -26);
    drawRaggedCloak(-8, -58, 13, '#3b0c11', '#6b1820');
    fillArmorGrad([[-11, -24], [-15, -58], [14, -58], [11, -24]], '#242029', '#7d7570', -15, 14);
    drawArmorHelm(0, -61, 'greathelm', '#9c9288', '#2e2930');
    fillArmorGrad([[-18, -54], [2, -54], [2, -26], [-8, -14], [-18, -26]], '#544e4a', '#9c9288', -18, 2);
    ctx.strokeStyle = gilt;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.fillStyle = crimsonBright;
    ctx.fillRect(-10, -48, 4, 24);
    ctx.fillRect(-15, -40, 14, 4);
    strokeRim([[14, -36], [17, -92]], 2.8, ironRim);
    strokeRim([[9, -42], [21, -42]], 2.2, gilt);
  } else if (a === 'priest' || a === 'inquisitor') {
    fillArmorGrad([[-14, 0], [-15, -56], [-10, -68], [10, -68], [15, -56], [14, 0]], obs, a === 'inquisitor' ? '#5c1a20' : '#69625c', -15, 15);
    ctx.fillStyle = a === 'inquisitor' ? crimson : '#80786e';
    poly(ctx, [[-5, -58], [0, -12], [5, -58]]);
    ctx.fill();
    if (a === 'priest') {
      drawArmorHelm(0, -64, 'hood', '#8a8278', '#2c2724');
      strokeRim([[-14, -34], [-21, -72]], 2.6, gilt);
      fillArmorGrad([[-26, -80], [-16, -80], [-21, -66]], gilt, giltBright, -26, -16);
      fillArmorGrad([[8, -50], [19, -52], [19, -36], [8, -34]], '#362d26', gilt, 8, 19);
    } else {
      drawArmorHelm(0, -64, 'greathelm', '#69625c', '#262022');
      fillArmorGrad([[-18, -42], [-5, -42], [-5, -24], [-18, -24]], '#2e2620', gilt, -18, -5);
      strokeRim([[15, -10], [18, -72]], 2.4, ironMid);
      ctx.fillStyle = '#7c2d12';
      poly(ctx, [[14, -76], [22, -76], [20, -68], [16, -68]]);
      ctx.fill();
      ctx.fillStyle = '#c2410c';
      poly(ctx, [[15, -76], [18, -86], [21, -76]]);
      ctx.fill();
    }
  } else if (a === 'witch_hunter') {
    drawLegs(6, -24);
    drawRaggedCloak(-10, -56, 17, '#14111a', '#302a38');
    fillArmorGrad([[-12, -20], [-14, -56], [13, -56], [11, -20]], obs, '#383242', -14, 13);
    drawArmorHelm(0, -60, 'pale', '#6b6062', obs);
    fillArmorGrad([[-22, -64], [22, -64], [8, -68], [2, -86], [-6, -68]], obs, '#4a4252', -22, 22);
    ctx.fillStyle = gilt;
    ctx.fillRect(-5, -69, 10, 2.5);
    ctx.fillStyle = bone;
    ctx.fillRect(-14, -63, 3, 14);
    ctx.fillStyle = crimsonBright;
    ctx.fillRect(-14, -59, 4, 4);
    fillArmorGrad([[-18, -42], [-7, -42], [-7, -27], [-18, -27]], '#241f29', '#4a4252', -18, -7);
    strokeRim([[8, -36], [28, -58]], 2.6, ironRim);
  }

  ctx.restore();
}

let cachedAtlasCanvas: HTMLCanvasElement | null = null;

/** Lazily bakes and caches the 2048x1024 Moonlit Rim Phalanx sprite atlas. */
export function getMoonlitAtlas(): HTMLCanvasElement {
  if (cachedAtlasCanvas) return cachedAtlasCanvas;
  const c = document.createElement('canvas');
  c.width = ATLAS_COLS * ATLAS_TILE;
  c.height = ATLAS_ROWS * ATLAS_TILE;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;

  for (let uIdx = 0; uIdx < UNIT_ATLAS_SPECS.length; uIdx++) {
    const spec = UNIT_ATLAS_SPECS[uIdx];
    for (let st = 0 as 0 | 1 | 2; st < 3; st = (st + 1) as 0 | 1 | 2) {
      const tileIdx = uIdx * 3 + st;
      const col = tileIdx % ATLAS_COLS;
      const row = Math.floor(tileIdx / ATLAS_COLS);
      ctx.save();
      ctx.translate(col * ATLAS_TILE, row * ATLAS_TILE);
      ctx.beginPath();
      ctx.rect(0, 0, ATLAS_TILE, ATLAS_TILE);
      ctx.clip();
      paintMoonlitPhalanxTile(ctx, spec, st);
      ctx.restore();
    }
  }
  cachedAtlasCanvas = c;
  return c;
}

/** Uploads the cached Moonlit Rim Phalanx sprite atlas as a mipmapped WebGL2 texture. */
export function uploadMoonlitAtlasTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const atlas = getMoonlitAtlas();
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
  gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
  gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
  gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 4);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

/**
 * Shared WebGL2 fragment shader for Moonlit Rim Phalanx sprites with smooth Dot -> Sprite LOD.
 * Keeps opaque alpha-tested depth writes compatible with MapLibre's shared 3D building Z-buffer.
 */
export const MOONLIT_UNIT_FS = `#version 300 es
precision highp float;
uniform sampler2D u_atlas;
uniform float u_dpr;
flat in float v_tile;
flat in float v_facing;
flat in float v_ptSize;
in vec4 v_color;
out vec4 outColor;

void main() {
  float cssPt = v_ptSize / max(1.0, u_dpr);
  vec2 d = gl_PointCoord - 0.5;
  float r2 = dot(d, d);

  if (cssPt < 5.5) {
    if (r2 > 0.25) discard;
    outColor = v_color;
    return;
  }

  float col = mod(v_tile, 16.0);
  float row = floor(v_tile / 16.0);
  vec2 pc = gl_PointCoord;
  if (v_facing < 0.0) pc.x = 1.0 - pc.x;
  vec2 uv = (vec2(col, row) + clamp(pc, 0.02, 0.98)) / vec2(16.0, 8.0);
  vec4 tex = texture(u_atlas, uv);
  vec3 sprRgb = tex.a > 0.04 ? min(vec3(1.0), tex.rgb / max(tex.a, 0.04)) : v_color.rgb;

  float sMix = smoothstep(5.5, 11.5, cssPt);
  if (sMix >= 0.995) {
    if (tex.a < 0.42) discard;
    float damp = clamp((15.0 - cssPt) / 5.0, 0.0, 0.22);
    outColor = vec4(mix(sprRgb, v_color.rgb * 0.78, damp), 1.0);
    return;
  }

  float dotMask = smoothstep(0.25, 0.06, r2);
  float sprA = smoothstep(0.30, 0.54, tex.a) * sMix;
  float dotA = dotMask * v_color.a * (1.0 - sMix * 0.92);
  float outA = sprA + dotA * (1.0 - sprA);
  if (outA < 0.32) discard;
  vec3 outRgb = (sprRgb * sprA + v_color.rgb * dotA * (1.0 - sprA)) / max(outA, 0.001);
  outColor = vec4(outRgb, 1.0);
}`;
