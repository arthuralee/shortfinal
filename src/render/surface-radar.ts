import { createAirportGeometry } from '../airports/geometry.ts';
import type { Airport } from '../airports/types.ts';
import type { Aircraft, Point, TaxiPreview } from '../simulation/types.ts';
import { drawPavement, drawSurfaceLabels } from './surface-chart.ts';
import { sceneryFor, type AirportScenery, type RadarView } from './scenery.ts';
import { runwayDiagram } from './runway-diagram.ts';
import type { radarProjection } from './view-math.ts';

export type RadarMode = 'air' | 'surface';

export interface RadarDestination {
  point: Point;
  label: string;
}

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

function createSurfaceMap(scenery: AirportScenery) {
  const { airport, surface } = scenery;
  const seen = new Set<string>();
  const primary: [string, number, number][] = [];
  const repeats: typeof primary = [];
  for (const label of surface?.labels ?? []) {
    (seen.has(label[0]) ? repeats : primary).push(label);
    seen.add(label[0]);
  }
  const labels = primary
    .sort((a, b) => a[0].length - b[0].length)
    .concat(repeats);
  const geometry = createAirportGeometry(airport);
  const runways = runwayDiagram(airport);
  const taxiways = [
    ...geometry.taxiPaths(),
    ...Object.values(airport.ground?.segments ?? {}),
  ];
  const stands = new Map<string, Point>();
  if (airport.ground) {
    for (const [id, stand] of Object.entries(airport.ground.stands))
      stands.set(id, airport.ground.segments[stand.pushback][0]);
  }
  const holds = new Map<string, Map<string | undefined, RadarDestination>>();
  for (const runway of Object.keys(airport.directions)) {
    const entries = geometry.departureEntries(runway);
    const targets = new Map<string | undefined, RadarDestination>();
    for (const entry of entries.length ? entries : [undefined]) {
      const point = geometry.departureQueue(runway, entry).at(-1);
      if (point)
        targets.set(entry, {
          point,
          label: 'RWY ' + runway + (entry ? ' · ' + entry : ''),
        });
    }
    if (entries.length) targets.set(undefined, targets.get(entries[0])!);
    holds.set(runway, targets);
  }
  const points = [
    ...runways.flatMap(({ outline }) => outline),
    ...taxiways.flat(),
    ...(surface?.taxiways.flat(2) ?? []),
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
  function routePoints(
    aircraft: Aircraft,
    preview?: TaxiPreview,
  ): readonly Point[] {
    if (aircraft.groundRequest === 'taxi') return preview?.taxi ?? [];
    const runway = geometry.lane(aircraft.rwy);
    return [
      [aircraft.x, aircraft.z],
      ...aircraft.motion.route.map((point) =>
        geometry.localToWorld(runway, point),
      ),
    ];
  }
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
      drawPavement(view, scenery);
      for (const { outline } of runways) {
        g.beginPath();
        for (const [x, z] of outline) g.lineTo(sx(x), sz(z));
        g.closePath();
        g.fillStyle = '#385164';
        g.fill();
      }
      if (!surface)
        for (const path of taxiways) strokePath(view, path, '#aa894e', 1);
      for (const { a, b } of runways) strokePath(view, [a, b], '#90a5ad', 1);
      g.fillStyle = '#e0be7d';
      for (const [x, z] of stands.values())
        g.fillRect(sx(x) - 1, sz(z) - 1, 3, 3);
      drawSurfaceLabels(view, runways, labels);
    },
    destination(
      a: Aircraft,
      preview?: TaxiPreview,
    ): RadarDestination | undefined {
      const label = 'RWY ' + a.rwy;
      if (a.arrival && a.phase === 'final') {
        const lane = geometry.lane(a.rwy);
        return {
          point: geometry.localToWorld(lane, [lane.threshold, 0]),
          label,
        };
      }
      if (!isSurfaceTarget(a)) return;
      if (!a.arrival) {
        if (['turning', 'lined', 'rolling', 'runwaystop'].includes(a.phase))
          return;
        const entry =
          a.groundRequest === 'taxi' ? preview?.entry : a.departureEntry;
        return holds.get(a.rwy)?.get(entry);
      }
      const stand = a.arrivalStand && stands.get(a.arrivalStand);
      if (stand)
        return {
          point: stand,
          label: a.arrivalGate?.gate ? 'GATE ' + a.arrivalGate.gate : 'STAND',
        };
      // Only the final apron leg is a destination on fields without stands.
      if (a.phase !== 'taxi' || a.nextCrossingRunway) return;
      const end = a.motion.route.at(-1);
      if (end)
        return {
          point: geometry.localToWorld(geometry.lane(a.rwy), end),
          label: 'APRON',
        };
    },
    routePoints,
    route(
      g: CanvasRenderingContext2D,
      projection: ScopeProjection,
      aircraft: Aircraft,
      preview?: TaxiPreview,
    ) {
      if (aircraft.groundRequest === 'taxi') {
        if (!preview) return;
        g.save();
        g.setLineDash([5, 3]);
        strokePath({ g, ...projection }, preview.taxi, '#87f1fd', 2);
        g.restore();
        return;
      }
      strokePath({ g, ...projection }, routePoints(aircraft), '#91ffbe', 2);
    },
  };
}

const surfaceMaps = new WeakMap<
  AirportScenery,
  ReturnType<typeof createSurfaceMap>
>();

export function surfaceMap(airport: Airport) {
  const scenery = sceneryFor(airport);
  const cached = surfaceMaps.get(scenery);
  if (cached) return cached;
  const map = createSurfaceMap(scenery);
  surfaceMaps.set(scenery, map);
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
