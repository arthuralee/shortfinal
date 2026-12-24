import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Aircraft, CommandResult, Point, TaxiPreview } from '../types.ts';
import type { arrivalPaths } from './arrival-paths.ts';
import type { departurePaths } from './departure-paths.ts';

type Geometry = ReturnType<typeof createAirportGeometry>;
type Departures = ReturnType<typeof departurePaths>;
type Arrivals = ReturnType<typeof arrivalPaths>;
type DepartureRoute = NonNullable<ReturnType<Departures['resolve']>>;
type Route = DepartureRoute | NonNullable<ReturnType<Arrivals['select']>>;

const HOLD_SETBACK = 35;

export function taxiwayHoldDistance({
  motion,
  taxiwayHold,
}: Pick<Aircraft, 'taxiwayHold'> & {
  motion: { x: number; z: number; route: readonly Point[] };
}) {
  if (!taxiwayHold) return Infinity;
  let point: Point = [motion.x, motion.z];
  let distance = 0;
  const end = motion.route.length - taxiwayHold.remaining;
  for (let i = 0; i < end; i++) {
    const next = motion.route[i];
    distance += Math.hypot(next[0] - point[0], next[1] - point[1]);
    point = next;
  }
  return Math.max(0, distance - taxiwayHold.offset);
}

function direction(before: Point, junction: Point, after: Point) {
  const dx = junction[0] - before[0];
  const dz = junction[1] - before[1];
  const tx = after[0] - junction[0];
  const tz = after[1] - junction[1];
  const angle = Math.atan2(dx * tz - dz * tx, dx * tx + dz * tz);
  if (Math.abs(angle) < Math.PI / 12 || Math.abs(angle) > (Math.PI * 11) / 12)
    return;
  return angle > 0 ? ('right' as const) : ('left' as const);
}

function throughDistance(taxi: Point[], distance: number) {
  const result = [taxi[0]];
  for (let i = 1; i < taxi.length; i++) {
    const [x, z] = taxi[i - 1];
    const [nx, nz] = taxi[i];
    const length = Math.hypot(nx - x, nz - z);
    if (distance < length) {
      result.push([
        x + ((nx - x) * distance) / length,
        z + ((nz - z) * distance) / length,
      ]);
      break;
    }
    result.push(taxi[i]);
    distance -= length;
    if (distance <= 0) break;
  }
  return result;
}

function crossings(route: Route) {
  return 'crossings' in route ? route.crossings : [];
}

function legEnd(route: Route, index: number) {
  return crossings(route)[index / 2]?.from ?? route.taxi.length - 1;
}

interface Amendment {
  destination: string;
  via: string;
  turn?: { direction: 'left' | 'right'; taxiway: string };
  preview: TaxiPreview;
  firstLeg: Point[];
  route: Route;
}
interface Hold {
  taxiway: string;
  preview: TaxiPreview;
  marker: NonNullable<Aircraft['taxiwayHold']>;
}

export function createTaxiAmendments(
  geometry: Geometry,
  departures: Departures,
  arrivals: Arrivals,
) {
  const { groundSegment, lane, localToWorld, worldToLocal } = geometry;

  function current(p: Aircraft) {
    if (p.groundRequest || !p.motion.route.length || p.controller !== 'ground')
      return;
    if (p.arrival && p.phase === 'taxi' && p.arrivalTaxi) {
      const route = arrivals.select(p, p.taxiRoute);
      if (route)
        return {
          route,
          alternatives: () => arrivals.routes(p),
          end: route.taxi.length - 1,
        };
    }
    if (!p.arrival && p.phase === 'taxiIn' && p.groundLeg !== undefined) {
      const route = departures.resolve(p.id, p.taxiRoute);
      if (route)
        return {
          route,
          alternatives: () => departures.routes(p.id),
          end: legEnd(route, p.groundLeg),
        };
    }
  }

  function plans(p: Aircraft): { amendments: Amendment[]; holds: Hold[] } {
    const amendments: Amendment[] = [];
    const holds: Hold[] = [];
    const active = current(p);
    if (!active) return { amendments, holds };

    const { route, end } = active;
    const origin: Point = [p.x, p.z];
    const r = lane(p.rwy);
    const world = (point: Point) => localToWorld(r, point);
    const progress = end - p.motion.route.length;
    const connector = p.motion.route
      .slice(0, Math.max(0, -progress))
      .map(world);
    const currentTaxi = [origin, ...p.motion.route.map(world)];
    const braking = p.motion.groundSpeed ** 2 / (2 * p.motion.perf.brake);
    let junction = 0;
    const checkpoints = [0];
    for (const id of route.segments) {
      const segment = groundSegment(id)!;
      junction += segment.points.length - 1;
      checkpoints.push(junction);

      if (junction <= progress || junction > end || segment.crossing) continue;
      if ('parking' in route && junction > end - route.parking) continue;
      const remaining = end - junction;
      for (const taxiway of segment.intersecting) {
        if (holds.some((hold) => hold.taxiway === taxiway)) continue;
        const marker = { remaining, offset: HOLD_SETBACK, taxiway };
        const distance = taxiwayHoldDistance({
          motion: p.motion,
          taxiwayHold: marker,
        });
        if (distance <= 0.1 || distance < braking) continue;
        holds.push({
          taxiway,
          marker,
          preview: {
            taxi: throughDistance(currentTaxi, distance),
            crossings: [],
          },
        });
      }
    }

    for (const candidate of active.alternatives()) {
      if (!candidate.label || candidate.label === route.label) continue;
      let fork = 0;
      while (
        fork < route.segments.length &&
        candidate.segments[fork] === route.segments[fork]
      )
        fork++;
      const at = checkpoints[fork];
      if (
        at < progress ||
        (at === progress &&
          Math.hypot(
            origin[0] - route.taxi[at][0],
            origin[1] - route.taxi[at][1],
          ) > 0.1)
      )
        continue;

      const from = Math.max(0, progress);
      const firstEnd =
        p.groundLeg === undefined
          ? candidate.taxi.length - 1
          : legEnd(candidate, p.groundLeg);
      if (firstEnd <= progress) continue;

      const prefix = candidate.segments
        .slice(0, fork)
        .flatMap((id) => groundSegment(id)!.names);
      const spoken = prefix.filter((name, i) => name !== prefix[i - 1]);
      const via = candidate.label.split(' ').slice(spoken.length).join(' ');
      if (!via) continue;

      let turnAt = at;
      let taxiway: string | undefined;
      for (const id of candidate.segments.slice(fork)) {
        const segment = groundSegment(id)!;
        if (segment.crossing) break;
        taxiway = segment.names.find((name) => name !== spoken.at(-1));
        if (taxiway) break;
        turnAt += segment.points.length - 1;
      }
      const incoming =
        turnAt > 0
          ? candidate.taxi[turnAt - 1]
          : progress === 0
            ? world([
                p.motion.x - Math.cos(p.motion.heading),
                p.motion.z - Math.sin(p.motion.heading),
              ])
            : undefined;
      const nextPoint = candidate.taxi[turnAt + 1];
      const turn =
        incoming && nextPoint && taxiway
          ? direction(incoming, candidate.taxi[turnAt], nextPoint)
          : undefined;

      const taxi = [
        origin,
        ...connector,
        ...candidate.taxi.slice(from + 1).map(([x, z]): Point => [x, z]),
      ];

      amendments.push({
        destination: candidate.label,
        via,
        ...(turn && taxiway ? { turn: { direction: turn, taxiway } } : {}),
        preview: {
          taxi,
          crossings: crossings(candidate)
            .filter(({ from: hold }) => hold >= from)
            .map(({ runway }) => runway),
          ...('entry' in candidate
            ? {
                entry: candidate.entry,
                isDefaultEntry: candidate.isDefaultEntry,
              }
            : {}),
        },
        firstLeg: taxi.slice(0, firstEnd - progress + 1),
        route: candidate,
      });
    }
    return { amendments, holds };
  }

  function options(p: Aircraft) {
    const { amendments, holds } = plans(p);
    return {
      amendments: amendments.map(
        ({ destination, via, turn, preview, firstLeg }) => ({
          destination,
          via,
          turn,
          preview,
          firstLeg,
        }),
      ),
      holds: holds.map(({ taxiway, preview }) => ({ taxiway, preview })),
    };
  }

  function apply(p: Aircraft, destination?: string): CommandResult {
    const option = plans(p).amendments.find(
      (route) => route.destination === destination,
    );
    if (!option)
      return {
        error: 'Unable, that taxi route is unavailable from our position.',
      };
    const r = lane(p.rwy);
    p.motion.route = option.firstLeg
      .slice(1)
      .map((point) => worldToLocal(r, point));
    p.taxiRoute = destination;
    if ('parking' in option.route) {
      p.arrivalTaxi = {
        afterExit: option.route.taxi.length - 1,
        parking: option.route.parking,
      };
    } else p.departureEntry = option.route.entry;
    delete p.taxiHeld;
    delete p.taxiwayHold;
    return { text: 'Revised taxi clearance applied.' };
  }

  function hold(p: Aircraft, taxiway?: string): CommandResult {
    const option = plans(p).holds.find((hold) => hold.taxiway === taxiway);
    if (!option)
      return {
        error:
          'Unable, that taxiway intersection is unavailable from our position.',
      };
    p.taxiwayHold = option.marker;
    delete p.taxiHeld;
    return { text: 'Holding short of taxiway ' + taxiway + '.' };
  }

  return { options, apply, hold };
}
