/** '#rrggbb' → packed 0xAABBGGRR, the byte order a little-endian Uint32Array view of ImageData expects. */
export const packColor = (hex: string, alpha = 255): number => {
  const h = hex.startsWith('#') ? hex.slice(1) : hex;
  const full = h.length === 3 ? h[0] + h[0] + h[1] + h[1] + h[2] + h[2] : h;
  const n = parseInt(full, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return ((alpha << 24) | (b << 16) | (g << 8) | r) >>> 0;
};

const toHex = (r: number, g: number, b: number) =>
  `#${[r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;

/** Mix `hex` toward white (amount > 0) or black (amount < 0). Amount in -1..1. */
export const shade = (hex: string, amount: number): string => {
  const h = hex.slice(1);
  const n = parseInt(h.length === 3 ? h[0] + h[0] + h[1] + h[1] + h[2] + h[2] : h, 16);
  const target = amount >= 0 ? 255 : 0;
  const k = Math.abs(amount);
  const mix = (c: number) => c + (target - c) * k;
  return toHex(mix((n >> 16) & 255), mix((n >> 8) & 255), mix(n & 255));
};

/** Scale the colour channels of a packed colour (alpha untouched). */
export const dim32 = (c: number, k: number): number => {
  const r = Math.round((c & 255) * k);
  const g = Math.round(((c >> 8) & 255) * k);
  const b = Math.round(((c >> 16) & 255) * k);
  return (((c >>> 24) << 24) | (b << 16) | (g << 8) | r) >>> 0;
};
