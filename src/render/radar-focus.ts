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
  const { project, scale } = radarProjection(w, h, bounds);
  const projected = points.map(([x, z]) => project(x, z));
  const xs = projected.map((p) => p[0]),
    zs = projected.map((p) => p[1]);
  const x = Math.min(...xs),
    z = Math.min(...zs);
  const width = Math.max(...xs) - x,
    height = Math.max(...zs) - z;
  const zoom = clampViewZoom(
    Math.min(
      w / (width + 2 * padding * scale),
      h / (height + 2 * padding * scale),
    ) * 0.9,
    RADAR_ZOOM,
  );
  return {
    zoom,
    dx: (0.5 - (x + width / 2) / w) * zoom,
    dy: (0.5 - (z + height / 2) / h) * zoom,
  };
}
