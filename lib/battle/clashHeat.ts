/**
 * A coarse grid of recent deaths. At 100,000 dots one casualty is invisible, but the glow of
 * where men are falling shows where the fight is heaviest. Drawn under the dots, fades in seconds.
 */
export class ClashHeat {
  private readonly cell = 14;
  private cols = 0;
  private rows = 0;
  private heat = new Float32Array(0);
  private readonly canvas: HTMLCanvasElement = document.createElement('canvas');
  private readonly ctx = this.canvas.getContext('2d')!;
  private image: ImageData | null = null;
  private peak = 0;

  resize(width: number, height: number) {
    this.cols = Math.max(1, Math.ceil(width / this.cell));
    this.rows = Math.max(1, Math.ceil(height / this.cell));
    this.heat = new Float32Array(this.cols * this.rows);
    this.canvas.width = this.cols;
    this.canvas.height = this.rows;
    this.image = this.ctx.createImageData(this.cols, this.rows);
    this.peak = 0;
  }

  clear() {
    this.heat.fill(0);
    this.peak = 0;
  }

  add(x: number, y: number, amount = 0.1) {
    const c = Math.floor(x / this.cell);
    const r = Math.floor(y / this.cell);
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return;
    this.heat[r * this.cols + c] += amount;
  }

  /** Fade by `ms` of battle time (about 2.5 s to a third). */
  step(ms: number) {
    if (ms <= 0 || this.peak <= 0.01) return;
    const k = Math.exp(-ms / 2500);
    for (let i = 0; i < this.heat.length; i++) this.heat[i] *= k;
  }

  draw(ctx: CanvasRenderingContext2D, width: number, height: number) {
    if (!this.image) return;
    const data = this.image.data;
    let peak = 0;
    for (let i = 0; i < this.heat.length; i++) {
      const v = this.heat[i];
      if (v > peak) peak = v;
      const o = i * 4;
      data[o] = 255;
      data[o + 1] = 70;
      data[o + 2] = 20;
      data[o + 3] = Math.round((1 - Math.exp(-v * 0.3)) * 80);
    }
    this.peak = peak;
    if (peak <= 0.01) return;
    this.ctx.putImageData(this.image, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.canvas, 0, 0, width, height);
  }
}
