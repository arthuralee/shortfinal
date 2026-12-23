import { createAirportGeometry } from '../airports/geometry.ts';
import type { Airport } from '../airports/types.ts';
import type { Aircraft, Point } from '../simulation/types.ts';
import type { RadarView } from './scenery.ts';
import { runwayDiagram } from './runway-diagram.ts';
import type { radarProjection } from './view-math.ts';

export type RadarMode = 'air' | 'surface';

type ScopeProjection = ReturnType<typeof radarProjection>;

function strokePath(
  { g, sx, sz }: Pick<RadarView, 'g' | 'sx' | 'sz'>,
  path: readonly Point[],
  color: string,
  width: number,
) {
  g.beginPath();
  for (const [x, z] of path) g.lineTo(sx(x), sz(z));
  g.strokeStyle = color;
  g.lineWidth = width;
  g.stroke();
}

function createSurfaceMap(airport: Airport) {
  const geometry = createAirportGeometry(airport);
  const runways = runwayDiagram(airport);
  const taxiways = [
    ...geometry.taxiPaths(),
    ...Object.values(airport.ground?.segments ?? {}),
  ];
  const stands = Object.values(airport.ground?.stands ?? {}).map(
    ({ pushback }) => airport.ground!.segments[pushback][0],
  );
  const points = [
    ...runways.flatMap(({ outline }) => outline),
    ...taxiways.flat(),
  ];
  const extent = points.reduce(
    ({ xMin, xMax, zMin, zMax }, [x, z]) => ({
      xMin: Math.min(xMin, x),
      xMax: Math.max(xMax, x),
      zMin: Math.min(zMin, z),
      zMax: Math.max(zMax, z),
    }),
    { xMin: Infinity, xMax: -Infinity, zMin: Infinity, zMax: -Infinity },
  );
  const padding = 110;
  return {
    bounds: {
      xMin: extent.xMin - padding,
      xMax: extent.xMax + padding,
      zMin: extent.zMin - padding,
      zMax: extent.zMax + padding,
    },
    radar(view: RadarView) {
      const { g, sx, sz } = view;
      for (const { outline } of runways) {
        g.beginPath();
        for (const [x, z] of outline) g.lineTo(sx(x), sz(z));
        g.closePath();
        g.fillStyle = '#283641';
        g.fill();
      }
      for (const path of taxiways) strokePath(view, path, '#aa894e', 1);
      for (const { a, b } of runways) strokePath(view, [a, b], '#90a5ad', 1);
      g.fillStyle = '#e0be7d';
      for (const [x, z] of stands) g.fillRect(sx(x) - 1, sz(z) - 1, 3, 3);
      g.font = '700 9px monospace';
      g.fillStyle = '#e6edf0';
      g.textAlign = 'center';
      for (const { a, b, left, right } of runways) {
        g.fillText(left, sx(a[0]), sz(a[1]) - 5);
        g.fillText(right, sx(b[0]), sz(b[1]) - 5);
      }
      g.textAlign = 'start';
    },
    route(
      g: CanvasRenderingContext2D,
      projection: ScopeProjection,
      aircraft: Aircraft,
      preview?: readonly Point[],
    ) {
      if (preview && aircraft.groundRequest === 'taxi') {
        g.save();
        g.setLineDash([5, 3]);
        strokePath({ g, ...projection }, preview, '#87f1fd', 2);
        g.restore();
        return;
      }
      const runway = geometry.lane(aircraft.rwy);
      const path: Point[] = [
        [aircraft.x, aircraft.z],
        ...aircraft.motion.route.map((point) =>
          geometry.localToWorld(runway, point),
        ),
      ];
      strokePath({ g, ...projection }, path, '#e8c681', 2);
    },
  };
}

const surfaceMaps = new WeakMap<Airport, ReturnType<typeof createSurfaceMap>>();

export function surfaceMap(airport: Airport) {
  const cached = surfaceMaps.get(airport);
  if (cached) return cached;
  const map = createSurfaceMap(airport);
  surfaceMaps.set(airport, map);
  return map;
}

export function isSurfaceTarget(aircraft: Aircraft) {
  return (
    aircraft.y < 3 &&
    !['final', 'airborne', 'goaround', 'departed', 'parked'].includes(
      aircraft.phase,
    )
  );
}
