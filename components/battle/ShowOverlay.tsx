import React, { useEffect, useRef } from 'react';
import type * as maplibregl from 'maplibre-gl';
import type { BattleSim } from '../../lib/battle/battleSim';
import type { FieldMapping } from '../../lib/battle/mapBattleLayer';
import { drawShow, View } from '../../lib/battle/show/draw';

interface Props {
  mapRef: React.MutableRefObject<maplibregl.Map | null>;
  mappingRef: React.MutableRefObject<FieldMapping>;
  simRef: React.MutableRefObject<BattleSim | null>;
}

/** A see-through canvas over the battle map for unit strokes and hero spells (lib/battle/show). Takes no clicks. */
export const ShowOverlay = ({ mapRef, mappingRef, simRef }: Props) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let raf = 0;
    let dirty = false;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const canvas = ref.current, map = mapRef.current, sim = simRef.current;
      const show = sim?.fx.show;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx) return;
      const busy = !!map && !!show && (show.acts.length > 0 || show.casts.length > 0);
      if (!busy && !dirty) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      dirty = busy;
      if (!busy || !map || !show || !sim) return;

      const mapping = mappingRef.current;
      const p = (x: number, y: number): [number, number] => {
        const s = map.project(mapping.toLngLat(x, y));
        return [s.x, s.y];
      };
      // Screen px per metre, measured across the middle of the field in two directions: the longer is the true scale.
      const cx = mapping.p.fieldWidth / 2, cy = mapping.p.fieldHeight / 2, d = 10 / show.mpp;
      const o = p(cx, cy), a = p(cx + d, cy), b = p(cx, cy + d);
      const ppm = Math.max(Math.hypot(a[0] - o[0], a[1] - o[1]), Math.hypot(b[0] - o[0], b[1] - o[1])) / 10;
      const tilt = (map.getPitch() * Math.PI) / 180;
      const view: View = { p, ppm, squash: Math.max(0.35, Math.cos(tilt)), lift: ppm * Math.max(0.35, Math.sin(tilt)) };
      drawShow(ctx, view, show, sim.fx.arrows);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [mapRef, mappingRef, simRef]);

  return <canvas ref={ref} data-testid="show-overlay" className="absolute inset-0 w-full h-full pointer-events-none" />;
};
