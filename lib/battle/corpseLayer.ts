import { PixelLayer } from './pixelLayer';

/**
 * Every corpse on the field, kept in a pixel buffer that is never cleared mid-battle.
 * A death is one small write; drawing all of them is one drawImage per frame.
 */
export class CorpseLayer {
  private readonly layer = new PixelLayer();

  resize(width: number, height: number, dpr: number) {
    this.layer.resize(width, height, dpr);
  }

  clear() {
    this.layer.clear();
  }

  stamp(x: number, y: number, size: number, color: number) {
    this.layer.plot(x, y, size, color);
  }

  /** Upload new corpses and draw the layer. */
  drawTo(ctx: CanvasRenderingContext2D, width: number, height: number) {
    this.layer.flush();
    this.layer.drawTo(ctx, width, height);
  }
}
