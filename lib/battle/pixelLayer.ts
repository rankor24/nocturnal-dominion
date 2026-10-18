/**
 * A transparent layer drawn by writing pixels straight into a Uint32Array and uploading it
 * with one putImageData. Writing 200,000 dots this way costs a few ms; 200,000 drawImage calls
 * cost half a second. Coordinates are CSS pixels; the buffer is at device resolution.
 */
export class PixelLayer {
  readonly canvas: HTMLCanvasElement = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D = this.canvas.getContext('2d')!;
  private image: ImageData | null = null;
  private buf = new Uint32Array(0);
  private w = 0;
  private h = 0;
  private dpr = 1;
  private dirtyX0 = 0;
  private dirtyY0 = 0;
  private dirtyX1 = 0;
  private dirtyY1 = 0;
  private dirty = false;

  resize(width: number, height: number, dpr: number) {
    const w = Math.max(1, Math.round(width * dpr));
    const h = Math.max(1, Math.round(height * dpr));
    if (w === this.w && h === this.h && dpr === this.dpr && this.image) return;
    this.dpr = dpr;
    this.w = w;
    this.h = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.image = this.ctx.createImageData(w, h);
    this.buf = new Uint32Array(this.image.data.buffer);
    this.markAll();
  }

  /** Wipe the layer (every frame for dots, never for corpses). */
  clear() {
    this.buf.fill(0);
    this.markAll();
  }

  private markAll() {
    this.dirtyX0 = 0; this.dirtyY0 = 0; this.dirtyX1 = this.w; this.dirtyY1 = this.h;
    this.dirty = true;
  }

  /** A dot of `d` device pixels across: 1 = a pixel, 2 = a square, 3+ = a square with its corners shaved off. */
  plot(x: number, y: number, d: number, color: number) {
    const buf = this.buf;
    const w = this.w;
    const px = Math.round(x * this.dpr - d / 2);
    const py = Math.round(y * this.dpr - d / 2);
    if (px < 0 || py < 0 || px + d > w || py + d > this.h) return;
    if (d === 1) {
      buf[py * w + px] = color;
    } else {
      for (let row = 0; row < d; row++) {
        const inset = d >= 3 && (row === 0 || row === d - 1) ? 1 : 0;
        let o = (py + row) * w + px + inset;
        const end = o + d - inset * 2;
        while (o < end) buf[o++] = color;
      }
    }
    if (!this.dirty) {
      this.dirty = true;
      this.dirtyX0 = px; this.dirtyY0 = py; this.dirtyX1 = px + d; this.dirtyY1 = py + d;
    } else {
      if (px < this.dirtyX0) this.dirtyX0 = px;
      if (py < this.dirtyY0) this.dirtyY0 = py;
      if (px + d > this.dirtyX1) this.dirtyX1 = px + d;
      if (py + d > this.dirtyY1) this.dirtyY1 = py + d;
    }
  }

  /** Upload what changed. Cheap when nothing did. */
  flush() {
    if (!this.dirty || !this.image) return;
    const x = this.dirtyX0;
    const y = this.dirtyY0;
    this.ctx.putImageData(this.image, 0, 0, x, y, this.dirtyX1 - x, this.dirtyY1 - y);
    this.dirty = false;
  }

  /** Draw the layer onto the main canvas, 1:1 in device pixels. */
  drawTo(ctx: CanvasRenderingContext2D, width: number, height: number) {
    ctx.drawImage(this.canvas, 0, 0, width, height);
  }
}
