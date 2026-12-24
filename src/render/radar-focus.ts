import { createAirportGeometry } from '../airports/geometry.ts';
import type { Mission } from '../scenarios/scenario.ts';
import type { Aircraft, Point, TaxiPreview } from '../simulation/types.ts';
import {
  surfaceMap,
  isSurfaceTarget,
  type RadarMode,
} from './surface-radar.ts';
import { radarProjection, RADAR_ZOOM, clampViewZoom } from './view-math.ts';

export function surfacePresets({
  airport,
  active,
}: Pick<Mission, 'airport' | 'active'>) {
  const geometry = createAirportGeometry(airport);
  const groups = new Map<string, Point[]>();
  for (const name of active) {
    const lane = geometry.lane(name);
    const number = name.replace(/[LRC]$/, '');
    const points = groups.get(number) ?? [];
    points.push(
      geometry.localToWorld(lane, [lane.len, 0]),
      geometry.localToWorld(lane, [lane.threshold, 0]),
      ...geometry.departureQueue(name),
      ...geometry
        .departureEntries(name)
        .slice(1)
        .flatMap((entry) => geometry.departureQueue(name, entry)),
    );
    groups.set(number, points);
  }
  const presets = [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([number, points]) => ({
      label: active.includes(number) ? number : number + 's',
      points,
    }));
  const ground = airport.ground;
  if (ground) {
    const stands = Object.values(ground.stands).map(
      (s) => ground.segments[s.pushback][0],
    );
    if (stands.length) presets.push({ label: 'Terminal', points: stands });
  }
  return presets;
}

export function selectedPoints(
  airport: Mission['airport'],
  mode: RadarMode,
  plane: Aircraft,
  preview?: TaxiPreview,
) {
  const map = surfaceMap(airport);
  const points: Point[] = [];
  if (isSurfaceTarget(plane)) {
    if (mode === 'surface')
      points.push([plane.x, plane.z], ...map.routePoints(plane, preview));
  } else if (mode === 'air') points.push([plane.x, plane.z]);
  const destination = map.destination(plane, preview);
  if (destination && (mode === 'surface' || plane.phase === 'final'))
    points.push(destination.point);
  return points;
}

export function framePoints(
  w: number,
  h: number,
  bounds: Mission['bounds'],
  points: readonly Point[],
  padding: number,
) {
  const xs = points.map((p) => p[0]),
    zs = points.map((p) => p[1]);
  const x = Math.min(...xs),
    z = Math.min(...zs);
  const width = Math.max(...xs) - x,
    height = Math.max(...zs) - z;
  const { sx, sz } = radarProjection(w, h, bounds);
  const scale = sx(1) - sx(0);
  const zoom = clampViewZoom(
    (Math.min(w / (width + 2 * padding), h / (height + 2 * padding)) * 0.9) /
      scale,
    RADAR_ZOOM,
  );
  return {
    zoom,
    dx: (0.5 - sx(x + width / 2) / w) * zoom,
    dy: (0.5 - sz(z + height / 2) / h) * zoom,
  };
}

export function onFinal(
  airport: Mission['airport'],
  planes: Record<string, Aircraft>,
) {
  const map = surfaceMap(airport);
  return Object.values(planes)
    .filter((p) => p.arrival && p.phase === 'final')
    .map((p) => {
      const [x, z] = map.destination(p)!.point;
      return { plane: p, nm: Math.hypot(p.x - x, p.z - z) / 1852 };
    })
    .sort((a, b) => a.nm - b.nm)
    .slice(0, 3);
}
