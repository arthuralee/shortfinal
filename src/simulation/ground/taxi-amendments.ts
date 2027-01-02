import { SURFACE_SPACING } from '../movement/aircraft-dynamics.ts';
import { pathPrefix } from './merge.ts';
import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Aircraft, CommandResult, Point, TaxiPreview } from '../types.ts';
import type { arrivalPaths } from './arrival-paths.ts';
import type { departurePaths } from './departure-paths.ts';

type Geometry = ReturnType<typeof createAirportGeometry>;
type Departures = ReturnType<typeof departurePaths>;
type Arrivals = ReturnType<typeof arrivalPaths>;
type DepartureRoute = NonNullable<ReturnType<Departures['resolve']>>;
type Route = DepartureRoute | NonNullable<ReturnType<Arrivals['select']>>;

// Keep a held aircraft outside the spacing envelope of traffic crossing the junction.
const HOLD_SETBACK = SURFACE_SPACING + 1;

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

  function describe(route: Route) {
    let index = 0;
    const segments = route.segments.map((id) => {
      const segment = groundSegment(id)!;
      const start = index;
      index += segment.points.length - 1;
      return { ...segment, id, start, end: index };
    });
    return { segments, networkEnd: index };
  }

  const descriptions = new WeakMap<Route, ReturnType<typeof describe>>();
  function routeDescription(route: Route) {
    let result = descriptions.get(route);
    if (!result) {
      result = describe(route);
      descriptions.set(route, result);
    }
    return result;
  }

  function* junctions(p: Aircraft, route: Route, end: number) {
    const progress = end - p.motion.route.length;
    const parkingStart = 'parking' in route ? end - route.parking : end;
    for (const segment of routeDescription(route).segments) {
      const junction = segment.end;
      if (junction <= progress || junction > parkingStart || segment.crossing)
        continue;
      for (const taxiway of segment.intersecting)
        yield { taxiway, remaining: end - junction };
    }
  }

  function monitorPoints(p: Aircraft) {
    if (p.arrival || p.taxiHeld || p.taxiwayHold || p.trafficSequence)
      return [];
    const active = current(p);
    if (!active || p.groundLeg !== 2 * crossings(active.route).length)
      return [];
    const points = [...junctions(p, active.route, active.end)];
    return points.filter(
      ({ taxiway, remaining }) =>
        remaining > 0 &&
        taxiway !== p.monitorAt?.taxiway &&
        !points.some(
          (other) => other.taxiway === taxiway && other.remaining !== remaining,
        ),
    );
  }

  function holdOptions(p: Aircraft, route: Route, end: number, taxi: Point[]) {
    const holds: Hold[] = [];
    const seen = new Set<string>();
    const braking = p.motion.groundSpeed ** 2 / (2 * p.motion.perf.brake);
    for (const point of junctions(p, route, end)) {
      if (seen.has(point.taxiway)) continue;
      seen.add(point.taxiway);
      const marker = { ...point, offset: HOLD_SETBACK };
      const distance = taxiwayHoldDistance({
        motion: p.motion,
        taxiwayHold: marker,
      });
      if (distance <= 0.1 || distance < braking) continue;
      holds.push({
        taxiway: point.taxiway,
        marker,
        preview: {
          taxi: pathPrefix(taxi[0], taxi.slice(1), distance),
          crossings: [],
        },
      });
    }
    return holds;
  }

  function branch(route: Route, candidate: Route) {
    const { segments, networkEnd } = routeDescription(route);
    const revised = routeDescription(candidate).segments;
    let fork = 0;
    while (segments[fork] && segments[fork].id === revised[fork]?.id) fork++;
    const prefix = segments.slice(0, fork).flatMap(({ names }) => names);
    return {
      at: segments[fork]?.start ?? networkEnd,
      next: revised.slice(fork),
      spoken: prefix.filter((name, i) => name !== prefix[i - 1]),
    };
  }

  function turnAtBranch(
    candidate: Route,
    { next, spoken }: ReturnType<typeof branch>,
    initialHeading: Point | undefined,
  ): Amendment['turn'] {
    for (const segment of next) {
      if (segment.crossing) return;
      const taxiway = segment.names.find((name) => name !== spoken.at(-1));
      if (!taxiway) continue;
      const { start } = segment;
      const incoming = candidate.taxi[start - 1] ?? initialHeading;
      if (!incoming) return;
      const turn = direction(
        incoming,
        candidate.taxi[start],
        candidate.taxi[start + 1],
      );
      if (turn) return { direction: turn, taxiway };
      return;
    }
  }

  function amendmentOptions(
    p: Aircraft,
    route: Route,
    candidates: Route[],
    end: number,
    currentTaxi: Point[],
  ) {
    const amendments: Amendment[] = [];
    const [origin] = currentTaxi;
    const progress = end - p.motion.route.length;
    const from = Math.max(0, progress);
    const connector = currentTaxi.slice(1, Math.max(0, -progress) + 1);
    const initialHeading =
      progress === 0
        ? localToWorld(lane(p.rwy), [
            p.motion.x - Math.cos(p.motion.heading),
            p.motion.z - Math.sin(p.motion.heading),
          ])
        : undefined;

    for (const candidate of candidates) {
      if (!candidate.label || candidate.label === route.label) continue;
      const fork = branch(route, candidate);
      const { at, spoken } = fork;
      if (
        at < progress ||
        (at === progress &&
          Math.hypot(
            origin[0] - route.taxi[at][0],
            origin[1] - route.taxi[at][1],
          ) > 0.1)
      )
        continue;
      const firstEnd =
        p.groundLeg === undefined
          ? candidate.taxi.length - 1
          : legEnd(candidate, p.groundLeg);
      if (firstEnd <= progress) continue;
      const via = candidate.label.split(' ').slice(spoken.length).join(' ');
      if (!via) continue;

      const taxi = [
        origin,
        ...connector,
        ...candidate.taxi.slice(from + 1).map(([x, z]): Point => [x, z]),
      ];
      amendments.push({
        destination: candidate.label,
        via,
        turn: turnAtBranch(candidate, fork, initialHeading),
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
    return amendments;
  }

  function plans(p: Aircraft): { amendments: Amendment[]; holds: Hold[] } {
    const active = current(p);
    if (!active) return { amendments: [], holds: [] };
    const r = lane(p.rwy);
    const taxi: Point[] = [
      [p.x, p.z],
      ...p.motion.route.map((point) => localToWorld(r, point)),
    ];
    const { route, alternatives, end } = active;
    return {
      amendments: amendmentOptions(p, route, alternatives(), end, taxi),
      holds: holdOptions(p, route, end, taxi),
    };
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

  return { options, apply, hold, monitorPoints };
}
