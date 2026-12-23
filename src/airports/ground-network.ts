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
  for (const id of pushbacks) {
    if (!Object.hasOwn(segments, id) || network.crossings?.[id])
      throw new Error(`Invalid pushback at ${code}: ${id}`);
  }
  for (const { departures, departureLabels } of Object.values(stands)) {
    for (const [runway, labels] of Object.entries(departureLabels ?? {})) {
      if (
        departures[runway]?.length !== labels.length ||
        labels.some(
          (label) => !/^[A-Z]+\d*(?:(?: via | )[A-Z]+\d*)*$/.test(label),
        ) ||
        new Set(labels).size !== labels.length
      )
        throw new Error(`Invalid ground route labels at ${code} for ${runway}`);
    }
  }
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
  { code, ground }: Airport,
  runwayQueue: (runway: string) => Point[],
  arrivalEndpoint: (runway: string, exit: string) => Point | undefined,
  validatePath: (path: Point[], crossing?: string) => void,
) {
  const pushbacks = ground && checkJunctions(code, ground);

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

  function groundArrival(runway: string, exit: string, standId: string) {
    const ids = ground?.arrivals?.[runway]?.[exit]?.[standId];
    const stand = ground?.stands[standId];
    const start = arrivalEndpoint(runway, exit);
    const label = code + ' ' + runway + ' via ' + exit + ' to ' + standId;
    if (!ground || !stand || !ids?.length || !start)
      throw new Error('Missing arrival route at ' + label);
    const first = ground.segments[ids[0]]?.[0];
    if (!first || !connected(start, first))
      throw new Error('Disconnected arrival exit at ' + label);
    const { taxi, crossings } = trace(ground, ids, start);
    if (crossings.length)
      throw new Error('Unexpected runway crossing after exit at ' + label);
    if (!connected(taxi.at(-1)!, ground.segments[stand.pushback][0]))
      throw new Error('Disconnected arrival stand at ' + label);
    const parking = ground.segments[ids[ids.length - 1]].length - 1;
    return { taxi, parking };
  }

  function groundDepartureOptions(standId: string | undefined, runway: string) {
    const stand = standId ? ground?.stands[standId] : undefined;
    const staging = ground?.staging?.[runway];
    const alternatives = standId
      ? stand?.departures[runway]
      : staging && [staging];
    if (!ground || !alternatives?.length) {
      if (!standId) return [];
      throw new Error(
        `No ground departure route at ${code} from ${standId} to ${runway}`,
      );
    }
    const pushback = stand ? ground.segments[stand.pushback] : [];
    const queue = runwayQueue(runway);
    return alternatives.map((segments, index) => {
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
      const label = stand?.departureLabels?.[runway]?.[index];
      return {
        ...(label ? { label } : {}),
        pushback,
        taxi,
        crossings,
        length: pathLength(taxi),
        pushbackLength: pathLength(pushback),
      };
    });
  }

  function groundDeparture(standId: string | undefined, runway: string) {
    const routes = groundDepartureOptions(standId, runway);
    return routes.length
      ? routes.reduce((best, route) =>
          route.length < best.length ? route : best,
        )
      : undefined;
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
  };
}
