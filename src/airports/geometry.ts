import type { Airport, TaxiExit } from './types.ts';
import type { Point } from '../game/types.ts';

function pathLength(path: Point[]) {
  return path.slice(1).reduce((total, [x, z], i) => {
    const [px, pz] = path[i];
    return total + Math.hypot(x - px, z - pz);
  }, 0);
}

export function createAirportGeometry(airport: Airport) {
  const { layout, directions, taxi } = airport;
  const CLEAR = layout.clear;
  const [exitOffset, mergeDistance] = taxi.turnoff.at(-1);
  const entryOffset = taxi.entry.at(-1)[0];
  const exitRoute = (x: number): Point[] =>
    taxi.turnoff.map(([dx, z]) => [x + dx, z]);
  const cross = (rwy: string) => directions[rwy].cross;
  function lane(rwy: string) {
    const { reverse, pavement: id, side = 1, routes } = directions[rwy];
    const pavement = airport.pavements[id];
    const [[x, z], [ex, ez]] = reverse
        ? [pavement.end, pavement.start]
        : [pavement.start, pavement.end],
      dx = ex - x,
      dz = ez - z,
      len = Math.hypot(dx, dz);
    return {
      side,
      rwy,
      routes,
      x,
      z,
      ux: dx / len,
      uz: dz / len,
      len,
      threshold: len - layout.threshold,
      entry: len - layout.entry,
      exit: len - layout.exit,
      lateExit: len - layout.lateExit,
    };
  }
  const localToWorld = (r, [x, z]: Point): Point => [
    r.x + r.ux * x - r.uz * z,
    r.z + r.uz * x + r.ux * z,
  ];
  const worldToLocal = (r, [x, z]: Point): Point => [
    (x - r.x) * r.ux + (z - r.z) * r.uz,
    -(x - r.x) * r.uz + (z - r.z) * r.ux,
  ];
  function groundDepartureOptions(standId: string | undefined, runway: string) {
    const network = airport.ground;
    const stand = standId ? network?.stands[standId] : undefined;
    const staging = network?.staging?.[runway];
    const alternatives = standId
      ? stand?.departures[runway]
      : staging && [staging];
    if (!alternatives?.length) {
      if (!standId) return [];
      throw new Error(
        `No ground departure route at ${airport.code} from ${standId} to ${runway}`,
      );
    }
    const pushback = stand ? network.segments[stand.pushback] : [];
    if (stand && (!pushback || pushback.length < 2))
      throw new Error(`Missing pushback at ${airport.code} stand ${standId}`);
    const r = lane(runway);
    const entry = r.routes?.entry;
    const queue: Point[] = entry
      ? [...entry.queue.slice().reverse(), ...entry.feed]
      : [[r.entry, r.side * taxi.hold]];
    const toHold = queue.map((point) => localToWorld(r, point));
    return alternatives.map((segments) => {
      const start = pushback.at(-1) ?? network.segments[segments[0]]?.[0];
      if (!start)
        throw new Error(
          `Missing ground route start at ${airport.code} for ${runway}`,
        );
      const taxiPath: Point[] = [start];
      const crossings: { runway: string; from: number; to: number }[] = [];
      for (const id of segments) {
        const [first, ...points] = network.segments[id] ?? [];
        const [x, z] = taxiPath.at(-1);
        if (!points.length || first[0] !== x || first[1] !== z)
          throw new Error(
            `Disconnected ground segment at ${airport.code}: ${id}`,
          );
        const crossing = network.crossings?.[id];
        if (crossing) {
          if (!Object.hasOwn(directions, crossing))
            throw new Error(
              `Invalid ground crossing at ${airport.code}: ${crossing}`,
            );
          crossings.push({
            runway: crossing,
            from: taxiPath.length - 1,
            to: taxiPath.length + points.length - 1,
          });
        }
        taxiPath.push(...points);
      }
      // A route can join a departure queue partway along the taxiway.
      const [x, z] = taxiPath.at(-1);
      const join = toHold.findIndex(
        ([px, pz]) => Math.hypot(px - x, pz - z) <= 0.1,
      );
      taxiPath.push(...toHold.slice(join + 1));
      return {
        pushback,
        taxi: taxiPath,
        crossings,
        length: pathLength(taxiPath),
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
    const { stands = {}, staging = {} } = airport.ground ?? {};
    return [
      ...Object.entries(stands).flatMap(([standId, stand]) =>
        Object.keys(stand.departures).flatMap((runway) =>
          groundDepartureOptions(standId, runway),
        ),
      ),
      ...Object.keys(staging).flatMap((runway) =>
        groundDepartureOptions(undefined, runway),
      ),
    ];
  }
  const tracedExits = Object.fromEntries(
    Object.entries(directions).map(([id, direction]) => [
      id,
      Object.entries(direction.routes?.exits ?? {}).map(
        ([name, route]): TaxiExit & { name: string } => {
          if (!route.cross) return { name, ...route };
          // Split the same connector at the simulator's hold limit.
          const from = lane(id),
            to = lane(direction.cross);
          const distance = (p: Point) =>
            worldToLocal(to, localToWorld(from, p))[1];
          const points = [...route.exit, ...route.cross];
          const i = points.findIndex((p) => distance(p) >= -CLEAR);
          if (i < 1)
            throw new Error(
              `Invalid crossing at ${airport.code} runway ${id} exit ${name}`,
            );
          const a = points[i - 1],
            b = points[i];
          const fraction = (-CLEAR - distance(a)) / (distance(b) - distance(a));
          const hold: Point = [
            a[0] + fraction * (b[0] - a[0]),
            a[1] + fraction * (b[1] - a[1]),
          ];
          return {
            name,
            exit: [...points.slice(0, i), hold],
            cross: points.slice(i),
            ground: route.ground,
          };
        },
      ),
    ]),
  );
  const tracedFeed = (r: ReturnType<typeof lane>, slot: number): Point[] => {
    const { queue, feed } = r.routes.entry;
    return [...queue.slice(0, slot).reverse(), ...feed];
  };
  const lineEntry = (
    r: ReturnType<typeof lane>,
    departureSlot?: number,
  ): Point[] => {
    if (!r.routes)
      return taxi.entry.map(([dx, z]) => [
        r.entry + dx,
        z === 0 ? 0 : z * r.side,
      ]);
    const feed =
      departureSlot >= 0 && !directions[r.rwy].taxiIn
        ? tracedFeed(r, departureSlot)
        : [];
    return [...feed, ...r.routes.entry.line];
  };
  function crossingRoute(id: string, exit: number): Point[] {
    // The exit corridor continues across the configured parallel pavement.
    const from = lane(id),
      to = lane(cross(id)),
      merge: Point = [exit + exitOffset, mergeDistance];
    const [, z] = worldToLocal(
      to,
      localToWorld(from, [exit + exitOffset, 200]),
    );
    const delta = from.ux * to.ux + from.uz * to.uz;
    const localZ = 200 - z / delta;
    return [
      merge,
      [exit + exitOffset, localZ - CLEAR],
      [exit + exitOffset, localZ + CLEAR + 6],
    ];
  }
  function taxiPaths(): Point[][] {
    return Object.keys(directions).flatMap((id) => {
      const r = lane(id),
        world = (point) => localToWorld(r, point);
      if (r.routes) {
        const { queue, feed, line } = r.routes.entry;
        return [
          [...queue.slice().reverse(), ...feed, ...line],
          ...tracedExits[id].map(({ exit, cross, ground }) => [
            ...exit,
            ...(cross ?? []),
            ...ground,
          ]),
        ].map((path) => path.map(world));
      }
      if (directions[id].taxiIn)
        return [
          [
            ...lineEntry(r).reverse(),
            [r.entry, taxi.queue * r.side] as Point,
          ].map(world),
        ];
      const paths: Point[][] = [
        [...lineEntry(r).reverse(), [r.entry, (taxi.hold + 16) * r.side]],
        ...[r.exit, r.lateExit].map((e): Point[] => [
          [e, 0],
          ...exitRoute(e),
          ...taxi.apron.map(([dx, z]): Point => [e + dx, z]),
        ]),
        ...(cross(id)
          ? [r.exit, r.lateExit].map((exit) => crossingRoute(id, exit))
          : []),
      ];
      return paths.map((path) => path.map(world));
    });
  }
  return {
    lane,
    localToWorld,
    worldToLocal,
    tracedExits,
    tracedFeed,
    lineEntry,
    cross,
    crossingRoute,
    taxiPaths,
    groundDeparture,
    groundPaths,
    exitRoute,
    exitOffset,
    entryOffset,
  };
}
