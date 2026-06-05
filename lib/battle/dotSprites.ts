export type DotSpriteKey = string;

export class DotSpriteCache {
  private cache = new Map<DotSpriteKey, HTMLCanvasElement>();

  get(color: string, radius: number, outline = false): HTMLCanvasElement {
    const roundedRadius = Math.max(0.5, Math.round(radius * 2) / 2);
    const key = `${color}|${roundedRadius}|${outline ? 1 : 0}`;
    const cached = this.cache.get(key);
    if (cached) return cached;

    const size = Math.ceil(roundedRadius * 2 + (outline ? 2 : 0));
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;

    const center = size / 2;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(center, center, roundedRadius, 0, Math.PI * 2);
    ctx.fill();

    if (outline) {
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    this.cache.set(key, canvas);
    return canvas;
  }
}
