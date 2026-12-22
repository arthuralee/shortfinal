import type { Airport, GroundNetwork } from './types.ts';
import type { Point } from '../simulation/types.ts';

const connected = (a: Point, b: Point) =>
  Math.hypot(a[0] - b[0], a[1] - b[1]) <= 0.1;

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
  validatePath: (path: Point[], crossing?: string) => void,
) {
  const pushbacks = ground && checkJunctions(code, ground);

  function options(standId: string | undefined, runway: string) {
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
    return alternatives.map((segments) => {
      const start = pushback.at(-1) ?? ground.segments[segments[0]]?.[0];
      if (!start || !segments.length)
        throw new Error(`Missing ground route start at ${code} for ${runway}`);
      const taxi: Point[] = [start];
      const crossings: { runway: string; from: number; to: number }[] = [];
      let previous = stand?.pushback;
      for (const id of segments) {
        if (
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
      const join = queue.findIndex((point) => connected(point, taxi.at(-1)!));
      if (join < 0)
        throw new Error(
          `Disconnected ground route at ${code}: ${runway} hold join`,
        );
      const tail = [taxi.at(-1)!, ...queue.slice(join + 1)];
      validatePath(tail);
      taxi.push(...tail.slice(1));
      return {
        pushback,
        taxi,
        crossings,
        length: pathLength(taxi),
        pushbackLength: pathLength(pushback),
      };
    });
  }

  function groundDeparture(standId: string | undefined, runway: string) {
    const routes = options(standId, runway);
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
        Object.keys(stand.departures).flatMap((runway) => options(id, runway)),
      ),
      ...Object.keys(ground.staging ?? {}).flatMap((runway) =>
        options(undefined, runway),
      ),
    ];
  }

  if (ground) {
    for (const [id, path] of Object.entries(ground.segments))
      validatePath(path, ground.crossings?.[id]);
  }
  return { groundDeparture, groundPaths };
}
