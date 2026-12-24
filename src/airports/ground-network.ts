import { createTaxiRouting } from './taxi-routing.ts';
import type { Airport, GroundNetwork } from './types.ts';
import type { Point } from '../simulation/types.ts';

const connected = (a: Point, b: Point) =>
  (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 <= 0.1 ** 2;

// A shared trace used in opposite directions needs exclusive access.
export function usesOpposingEdges(inbound: Point[], outbound: Point[]) {
  for (let i = 1; i < inbound.length; i++)
    for (let j = 1; j < outbound.length; j++)
      if (
        connected(inbound[i], outbound[j - 1]) &&
        connected(inbound[i - 1], outbound[j])
      )
        return true;
  return false;
}

function pathLength(path: Point[]) {
  return path.slice(1).reduce((total, [x, z], i) => {
    const [px, pz] = path[i];
    return total + Math.hypot(x - px, z - pz);
  }, 0);
}

function checkStands(
  code: string,
  network: GroundNetwork,
  pushbacks: Set<string>,
) {
  const { segments, stands } = network;
  for (const id of pushbacks) {
    if (!Object.hasOwn(segments, id) || network.crossings?.[id])
      throw new Error(`Invalid pushback at ${code}: ${id}`);
  }
  for (const { parking, pushback } of Object.values(stands)) {
    if (parking === undefined) continue;
    const segment = segments[parking];
    if (network.crossings?.[parking])
      throw new Error(
        `Unexpected runway crossing in parking at ${code}: ${parking}`,
      );
    if (segment && !connected(segment.at(-1)!, segments[pushback][0]))
      throw new Error(`Disconnected arrival stand at ${code}: ${parking}`);
    if (!segment || pushbacks.has(parking))
      throw new Error(`Invalid parking segment at ${code}: ${parking}`);
  }
}

function checkJunctions(code: string, network: GroundNetwork) {
  const { segments, turns, stands } = network;
  const pushbacks = new Set(
    Object.values(stands).map((stand) => stand.pushback),
  );
  for (const [id, path] of Object.entries(segments)) {
    if (
      path.length < 2 ||
      !path.every(
        (point) =>
          Array.isArray(point) &&
          point.length === 2 &&
          point.every(Number.isFinite),
      ) ||
      !pathLength(path)
    )
      throw new Error(`Invalid ground segment at ${code}: ${id}`);
  }
  checkStands(code, network, pushbacks);
  for (const [from, exits] of Object.entries(turns)) {
    if (!Object.hasOwn(segments, from) || new Set(exits).size !== exits.length)
      throw new Error(`Invalid ground junction at ${code}: ${from}`);
    for (const to of exits) {
      if (
        !Object.hasOwn(segments, to) ||
        pushbacks.has(to) ||
        !connected(segments[from].at(-1)!, segments[to][0])
      )
        throw new Error(
          `Disconnected ground segment at ${code}: ${from} to ${to}`,
        );
    }
  }
  return pushbacks;
}

export function createGroundNetwork(
  { code, ground, directions }: Airport,
  runwayQueue: (runway: string, entry?: string) => Point[],
  departureEntries: (runway: string) => string[],
  arrivalEndpoint: (runway: string, exit: string) => Point | undefined,
  validatePath: (path: Point[], crossing?: string) => void,
) {
  const pushbacks = ground && checkJunctions(code, ground);
  const routing = ground && createTaxiRouting(ground, Object.keys(directions));
  const junctions = new Map<string, Set<string>>();
  for (const [id, points] of Object.entries(ground?.segments ?? {})) {
    if (ground?.crossings?.[id] || pushbacks?.has(id)) continue;
    for (const point of [points[0], points.at(-1)!]) {
      const key = point.join(',');
      const names = junctions.get(key) ?? new Set<string>();
      for (const name of ground?.taxiways?.[id] ?? []) names.add(name);
      junctions.set(key, names);
    }
  }
  function describeSegment(id: string) {
    const points = ground?.segments[id];
    if (!points) return;
    const names = ground?.taxiways?.[id] ?? [];
    const crossing = ground?.crossings?.[id];
    const intersecting = new Set(junctions.get(points.at(-1)!.join(',')));
    for (const turn of ground?.turns[id] ?? []) {
      if (ground?.crossings?.[turn]) continue;
      for (const name of ground?.taxiways?.[turn] ?? []) intersecting.add(name);
    }
    for (const name of names) intersecting.delete(name);
    return { points, names, crossing, intersecting };
  }
  const segmentDescriptions = new Map<
    string,
    ReturnType<typeof describeSegment>
  >();
  function groundSegment(id: string) {
    if (!segmentDescriptions.has(id))
      segmentDescriptions.set(id, describeSegment(id));
    return segmentDescriptions.get(id);
  }
  for (const [runway, joins] of Object.entries(
    ground?.departureEntries ?? {},
  )) {
    const names = departureEntries(runway);
    for (const [id, entry] of Object.entries(joins)) {
      const endpoint = ground?.segments[id]?.at(-1);
      if (
        !endpoint ||
        !names.includes(entry) ||
        !runwayQueue(runway, entry).some((point) => connected(point, endpoint))
      )
        throw new Error(
          `Invalid departure entry join at ${code}: ${runway} ${entry} via ${id}`,
        );
    }
  }

  function trace(
    ground: GroundNetwork,
    segments: string[],
    start: Point,
    previous?: string,
  ) {
    const taxi: Point[] = [start];
    const crossings: { runway: string; from: number; to: number }[] = [];

    for (const id of segments) {
      if (
        !Object.hasOwn(ground.segments, id) ||
        pushbacks?.has(id) ||
        (previous && !ground.turns[previous]?.includes(id))
      )
        throw new Error(
          `Forbidden ground turn at ${code}: ${previous} to ${id}`,
        );
      const from = taxi.length - 1;
      const [first, ...points] = ground.segments[id];
      taxi.push(...points);
      const crossing = ground.crossings?.[id];
      if (crossing)
        crossings.push({ runway: crossing, from, to: taxi.length - 1 });
      // Check the actual join as well as the trace. Rounded endpoints may differ.
      if (first[0] !== taxi[from][0] || first[1] !== taxi[from][1])
        validatePath(taxi.slice(from), crossing);
      previous = id;
    }

    return { taxi, crossings };
  }

  function arrivals(runway: string, exit: string, standId: string) {
    const starts = ground?.arrivals?.[runway]?.[exit];
    const stand = ground?.stands[standId];
    const start = arrivalEndpoint(runway, exit);
    const location = code + ' ' + runway + ' via ' + exit + ' to ' + standId;
    if (!ground || !routing || !stand?.parking || !starts?.length || !start)
      throw new Error('Missing arrival route at ' + location);
    for (const first of starts) {
      const point = ground.segments[first]?.[0];
      if (
        !point ||
        !connected(start, point) ||
        ground.crossings?.[first] ||
        pushbacks?.has(first)
      )
        throw new Error('Disconnected arrival exit at ' + location);
    }
    const parking = stand.parking;
    const paths = routing.routes(starts, [parking]);
    if (!paths.length)
      throw new Error(
        'Forbidden ground turn or missing arrival route at ' + location,
      );
    return paths
      .map(({ segments, label }) => {
        const { taxi } = trace(ground, segments, start);
        return {
          segments,
          label,
          taxi,
          parking: ground.segments[parking].length - 1,
          length: pathLength(taxi),
        };
      })
      .sort((a, b) => a.length - b.length);
  }
  const inbound = new Map<string, ReturnType<typeof arrivals>>();
  function groundArrivalOptions(runway: string, exit: string, standId: string) {
    const key = JSON.stringify([runway, exit, standId]);
    let routes = inbound.get(key);
    if (!routes) {
      routes = arrivals(runway, exit, standId);
      inbound.set(key, routes);
    }
    return routes;
  }
  function groundArrival(runway: string, exit: string, standId: string) {
    return groundArrivalOptions(runway, exit, standId)[0]!;
  }

  function buildOptions(standId: string | undefined, runway: string) {
    const stand = standId ? ground?.stands[standId] : undefined;
    const staging = ground?.staging?.[runway];
    if (!standId && !staging) return [];
    const starts = stand
      ? ground?.turns[stand.pushback]
      : staging && [staging.start];
    const joins = standId ? stand?.departures[runway] : staging?.entries;
    const defaultEntry = directions[runway]?.routes?.entry.name;
    const byEntry = new Map<string | undefined, string[]>();
    for (const id of joins ?? []) {
      const entry = ground?.departureEntries?.[runway]?.[id] ?? defaultEntry;
      const group = byEntry.get(entry) ?? [];
      group.push(id);
      byEntry.set(entry, group);
    }
    // A path may pass the join of a different entry before reaching its own.
    const alternatives = [...byEntry].flatMap(([entry, group]) => {
      const queue = runwayQueue(runway, entry);
      return (routing?.routes(starts ?? [], group, runway, entry) ?? []).map(
        (path) => ({ ...path, entry, queue }),
      );
    });
    if (!ground || !alternatives.some(({ entry }) => entry === defaultEntry))
      throw new Error(
        `No ground departure route to hold join at ${code} from ${standId ?? 'staging'} to ${runway}`,
      );
    const pushback = stand ? ground.segments[stand.pushback] : [];
    return alternatives.map(({ segments, label, entry, queue }) => {
      const start = pushback.at(-1) ?? ground.segments[segments[0]]?.[0];
      if (!start || !segments.length)
        throw new Error(`Missing ground route start at ${code} for ${runway}`);
      const { taxi, crossings } = trace(
        ground,
        segments,
        start,
        stand?.pushback,
      );
      const join = queue.findIndex((point) => connected(point, taxi.at(-1)!));
      if (join < 0)
        throw new Error(
          `Disconnected ground route at ${code}: ${runway} hold join`,
        );
      const tail = [taxi.at(-1)!, ...queue.slice(join + 1)];
      validatePath(tail);
      taxi.push(...tail.slice(1));
      return {
        segments,
        ...(label ? { label } : {}),
        entry,
        isDefaultEntry: entry === defaultEntry,
        pushback,
        taxi,
        crossings,
        length: pathLength(taxi),
        pushbackLength: pathLength(pushback),
      };
    });
  }

  const options = new Map<string, ReturnType<typeof buildOptions>>();
  function groundDepartureOptions(standId: string | undefined, runway: string) {
    const key = JSON.stringify([standId, runway]);
    let routes = options.get(key);
    if (!routes) {
      routes = buildOptions(standId, runway);
      routes.sort(
        (a, b) =>
          Number(b.isDefaultEntry) - Number(a.isDefaultEntry) ||
          a.length - b.length,
      );
      options.set(key, routes);
    }
    return routes;
  }
  function groundDeparture(standId: string | undefined, runway: string) {
    return groundDepartureOptions(standId, runway).at(0);
  }

  function groundPaths() {
    if (!ground) return [];
    return [
      ...Object.entries(ground.stands).flatMap(([id, stand]) =>
        Object.keys(stand.departures).flatMap((runway) =>
          groundDepartureOptions(id, runway),
        ),
      ),
      ...Object.keys(ground.staging ?? {}).flatMap((runway) =>
        groundDepartureOptions(undefined, runway),
      ),
    ];
  }

  if (ground) {
    for (const [id, path] of Object.entries(ground.segments))
      validatePath(path, ground.crossings?.[id]);
  }
  return {
    groundDeparture,
    groundDepartureOptions,
    groundPaths,
    groundArrival,
    groundArrivalOptions,
    groundSegment,
  };
}
