import type { AirportScenery, LabelBox } from './scenery.ts';
import { scopeInk, drawScopeGrid } from './radar-style.ts';
import { surfaceInk, surfaceInstruments } from './surface-chart.ts';
import type { RadarMode, surfaceMap } from './surface-radar.ts';
import type { radarProjection } from './view-math.ts';

type Scenery =
  | Pick<AirportScenery, 'radar' | 'radarTerrain'>
  | Pick<ReturnType<typeof surfaceMap>, 'radar'>;
type Projection = ReturnType<typeof radarProjection>;
type Legend = ReturnType<typeof drawScopeGrid> & { chartLabels: LabelBox[] };
const layers = new WeakMap<
  HTMLCanvasElement,
  { image: HTMLCanvasElement; key: string; scenery: Scenery; legend: Legend }
>();

// Cache only the static map. Tracks and their collision-free labels are
// painted on the destination canvas every frame.
export function radarBackground(
  canvas: HTMLCanvasElement,
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  projection: Projection,
  scenery: Scenery,
  mode: RadarMode = 'air',
) {
  const { sx, sz, project, scale, rotation } = projection;
  function paint(context: CanvasRenderingContext2D) {
    context.fillStyle = mode === 'surface' ? surfaceInk.back : scopeInk.back;
    context.fillRect(0, 0, w, h);
    const chartLabels: LabelBox[] = [];
    const view = {
      chartLabels,
      g: context,
      sx,
      sz,
      project,
      scale,
      w,
      h,
      edge: scopeInk.edge,
      secondary: scopeInk.secondary,
    };
    if (mode === 'surface') {
      const instruments = surfaceInstruments(w, h, scale, rotation);
      chartLabels.push(instruments.compass, instruments.bar);
      scenery.radar(view);
      instruments.draw(context);
      return { ...instruments.bar, chartLabels };
    }
    if ('radarTerrain' in scenery) scenery.radarTerrain?.(view);
    const legend = drawScopeGrid(
      context,
      w,
      h,
      { sx, sz },
      w < 220 || h < 105,
      chartLabels,
    );
    scenery.radar(view);
    return { ...legend, chartLabels };
  }
  if (!canvas.ownerDocument) return paint(g);
  // The projection is affine. Origin and scale also cover bounds changes.
  const key = [
    w,
    h,
    canvas.width,
    canvas.height,
    mode,
    rotation,
    scale,
    sx(0),
    sz(0),
  ].join('/');
  let cache = layers.get(canvas);
  if (!cache || cache.key !== key || cache.scenery !== scenery) {
    const image = cache?.image ?? canvas.ownerDocument.createElement('canvas');
    image.width = canvas.width;
    image.height = canvas.height;
    const context = image.getContext('2d');
    if (!context) return paint(g);
    context.setTransform(g.getTransform());
    cache = { key, scenery, image, legend: paint(context) };
    layers.set(canvas, cache);
  }
  g.save();
  g.resetTransform();
  g.drawImage(cache.image, 0, 0);
  g.restore();
  return cache.legend;
}
