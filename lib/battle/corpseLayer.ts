/** Offscreen canvas holding every corpse. One drawImage per frame instead of one per corpse. */
export class CorpseLayer {
  readonly canvas: HTMLCanvasElement = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D | null = this.canvas.getContext('2d');

  resize(width: number, height: number, dpr: number) {
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  clear() {
    if (!this.ctx) return;
    this.ctx.save();
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.restore();
  }

  stamp(sprite: HTMLCanvasElement, x: number, y: number) {
    this.ctx?.drawImage(sprite, x - sprite.width / 2, y - sprite.height / 2);
  }
}
