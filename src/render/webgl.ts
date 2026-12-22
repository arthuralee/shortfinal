import * as T from 'three';
import type { Point } from '../simulation/types.ts';
export function renderer(canvas: HTMLCanvasElement, alpha = false) {
  const r = new T.WebGLRenderer({
    canvas,
    alpha,
    antialias: true,
    powerPreference: 'high-performance',
  });
  r.outputColorSpace = T.SRGBColorSpace;
  r.toneMapping = T.ACESFilmicToneMapping;
  r.toneMappingExposure = 1.11;
  return r;
}
export function resize(
  r: T.WebGLRenderer,
  el: HTMLCanvasElement,
  pixelBudget: number,
): Point | null {
  const w = el.clientWidth,
    h = el.clientHeight;
  if (!w || !h) return null;
  const a = r.getSize(new T.Vector2());
  // Never downsample a normal desktop canvas below CSS resolution. Retina is
  // capped by pixel area to leave room for antialiasing and the rest of the desk.
  const dpr = Math.max(
    1,
    Math.min(devicePixelRatio || 1, 2, Math.sqrt(pixelBudget / (w * h))),
  );
  if (r.getPixelRatio() !== dpr) r.setPixelRatio(dpr);
  if (a.x !== w || a.y !== h) r.setSize(w, h, false);
  return [w, h];
}
