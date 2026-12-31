import { createGroundNetwork } from './ground-network.ts';
import type { Airport } from './types.ts';
import type { Point } from '../simulation/types.ts';

export function createAirportGeometry(airport: Airport) {
  const { layout, directions, taxi } = airport;
  function lane(rwy: string) {
    const direction = directions[rwy];
    const {
      reverse,
      pavement: id,
      side = 1,
      exitSide = 1,
      routes,
      taxiIn,
    } = direction;
    const offsets = { ...layout, ...direction.layout };
    const pavement = airport.pavements[id];
    const [[x, z], [ex, ez]] = reverse
        ? [pavement.end, pavement.start]
        : [pavement.start, pavement.end],
      dx = ex - x,
      dz = ez - z,
      len = Math.hypot(dx, dz);
    return {
      side,
      exitSide,
      pavement: id,
      halfWidth: (pavement.width ?? 45) / 2,
      clear: offsets.clear,
      rwy,
      routes,
      taxiIn,
      x,
      z,
      ux: dx / len,
      uz: dz / len,
      len,
      threshold: len - offsets.threshold,
      entry: len - offsets.entry,
      exit: len - offsets.exit,
      lateExit: len - offsets.lateExit,
    };
  }
  const localToWorld = (r: ReturnType<typeof lane>, [x, z]: Point): Point => [
    r.x + r.ux * x - r.uz * z,
    r.z + r.uz * x + r.ux * z,
  ];
  const worldToLocal = (r: ReturnType<typeof lane>, [x, z]: Point): Point => [
    (x - r.x) * r.ux + (z - r.z) * r.uz,
    -(x - r.x) * r.uz + (z - r.z) * r.ux,
  ];
  const lanes = new Map(Object.keys(directions).map((rwy) => [rwy, lane(rwy)]));
  function runway(rwy: string) {
    const direction = lanes.get(rwy);
    if (!direction)
      throw new Error('Unknown runway ' + rwy + ' at ' + airport.code);
    return direction;
  }
  const pavements = new Map<string, ReturnType<typeof lane>>();
  for (const r of lanes.values()) {
    const existing = pavements.get(r.pavement);
    if (!existing || existing.clear < r.clear) pavements.set(r.pavement, r);
  }
  function protectedArea(rwy: string) {
    const area = pavements.get(runway(rwy).pavement);
    if (!area)
      throw new Error('Missing pavement for ' + rwy + ' at ' + airport.code);
    return area;
  }
  const onRunway = (r: ReturnType<typeof lane>, point: Point) => {
    const [x, z] = worldToLocal(r, point);
    const tolerance = 1e-7;
    return (
      x > tolerance &&
      x < r.len - tolerance &&
      Math.abs(z) < r.clear - tolerance
    );
  };
  const samePavement = (a: string, b: string) =>
    runway(a).pavement === runway(b).pavement;
  function clearOfRunways(point: Point) {
    for (const area of pavements.values())
      if (onRunway(area, point)) return false;
    return true;
  }
  // A traffic advisory requires a physical intersection. Overlapping protected
  // areas and reciprocal names on the same pavement are insufficient.
  function runwayIntersections() {
    const names = Object.keys(directions);
    const pairs = new Map<string, string[]>();
    for (const id of names) {
      const lane = runway(id);
      const intersecting = names.filter((other) => {
        if (samePavement(id, other)) return false;
        const { start, end } = airport.pavements[runway(other).pavement];
        const [x, z] = worldToLocal(lane, start);
        const [u, v] = worldToLocal(lane, end);
        if (z * v >= 0) return false;
        const along = x + ((u - x) * z) / (z - v);
        return along > 0 && along < lane.len;
      });
      if (intersecting.length) pairs.set(id, intersecting);
    }
    return pairs;
  }

  // Intersect a local parametric line with the finite runway rectangle.
  function clip(
    r: ReturnType<typeof lane>,
    a: Point,
    delta: Point,
    width: number,
    end = 1,
  ) {
    let near = 0;
    let far = end;
    const bounds = [
      [0, r.len],
      [-width, width],
    ];
    for (const [axis, [min, max]] of bounds.entries()) {
      const origin = a[axis];
      const speed = delta[axis];
      if (Math.abs(speed) < 1e-9) {
        if (origin <= min || origin >= max) return;
        continue;
      }
      const first = (min - origin) / speed;
      const second = (max - origin) / speed;
      near = Math.max(near, Math.min(first, second));
      far = Math.min(far, Math.max(first, second));
    }
    if (far - near > 1e-9) return { near, far };
  }
  function segmentThrough(
    r: ReturnType<typeof lane>,
    a: Point,
    b: Point,
    width: number,
  ) {
    const from = worldToLocal(r, a);
    const to = worldToLocal(r, b);
    return clip(r, from, [to[0] - from[0], to[1] - from[1]], width);
  }
  function pathUntilClear(
    area: ReturnType<typeof lane>,
    start: Point,
    route: Point[],
  ) {
    const path = [start];
    let from = start;
    for (const to of route) {
      if (!onRunway(area, to)) {
        const hit = segmentThrough(area, from, to, area.clear);
        if (hit)
          path.push([
            from[0] + hit.far * (to[0] - from[0]),
            from[1] + hit.far * (to[1] - from[1]),
          ]);
        break;
      }
      path.push(to);
      from = to;
    }
    return path;
  }
  function departureEntries(id: string): string[] {
    const routes = runway(id).routes;
    const name = routes?.entry.name;
    return [
      ...(name ? [name] : []),
      ...Object.keys(routes?.alternateEntries ?? {}),
    ];
  }
  function departureEntry(id: string, entry?: string) {
    const routes = runway(id).routes;
    if (entry === undefined || entry === routes?.entry.name)
      return routes?.entry;
    if (
      routes?.alternateEntries &&
      Object.hasOwn(routes.alternateEntries, entry)
    )
      return routes.alternateEntries[entry];
    throw new Error(
      `Unknown departure entry ${entry} for ${id} at ${airport.code}`,
    );
  }
  function departureHold(
    r: ReturnType<typeof lane>,
    name?: string,
    slot?: number,
  ): Point {
    const entry = departureEntry(r.rwy, name);
    return (
      entry?.queue[slot ?? -1] ??
      entry?.feed.at(-1) ?? [r.entry, r.side * taxi.hold]
    );
  }
  function departureQueue(id: string, name?: string): Point[] {
    const r = runway(id);
    const entry = departureEntry(id, name);
    const queue: Point[] = entry
      ? [...entry.queue.slice().reverse(), ...entry.feed]
      : [departureHold(r)];
    return queue.map((point) => localToWorld(r, point));
  }
  function validateGroundPath(path: Point[], crossing?: string) {
    const target = crossing ? protectedArea(crossing) : undefined;
    let traversed = false;
    for (const r of pavements.values()) {
      let cleared = false;
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1],
          b = path[i];
        if (!segmentThrough(r, a, b, r.clear)) continue;
        if (r !== target)
          throw new Error(
            `Unmarked ground crossing at ${airport.code}: ${r.rwy}`,
          );
        if (cleared)
          throw new Error(
            `Repeated ground crossing at ${airport.code}: ${crossing}`,
          );
        if (segmentThrough(r, a, b, r.halfWidth)) traversed = true;
        if (!onRunway(r, b)) cleared = true;
      }
    }
    if (
      target &&
      (!traversed ||
        onRunway(target, path[0]) ||
        onRunway(target, path.at(-1)!))
    )
      throw new Error(
        `Invalid ground crossing at ${airport.code}: ${crossing}`,
      );
  }
  const {
    groundDeparture,
    groundDepartureOptions,
    groundPaths,
    groundArrival,
    groundArrivalOptions,
    groundSegment,
  } = createGroundNetwork(
    airport,
    departureQueue,
    departureEntries,
    (id, exit) => {
      const tail = runway(id).routes?.exits?.[exit]?.ground.at(-1);
      return tail && localToWorld(runway(id), tail);
    },
    validateGroundPath,
  );
  type Exit = {
    name?: string;
    resource?: string;
    exit: Point[];
    crossings: {
      runway: string;
      hold: Point;
      points: Point[];
      after: Point[];
    }[];
    ground: Point[];
  };
  const tracedExits = Object.fromEntries(
    Object.entries(directions).map(([id, direction]) => [
      id,
      Object.entries(direction.routes?.exits ?? {}).map(
        ([name, route]): Exit => {
          const r = runway(id);
          const world = (point: Point) => localToWorld(r, point);
          const result: Exit = {
            name,
            resource: route.resource,
            exit: [...route.exit],
            crossings: [],
            ground: route.ground,
          };
          let approach = result.exit;
          let start = approach.at(-1);
          for (const { runway: target, points } of route.crossings ?? []) {
            const crossing = protectedArea(target);
            const end = points.at(-1);
            if (!start || !end)
              throw new Error(
                `Missing crossing endpoints at ${airport.code} runway ${id} exit ${name}`,
              );
            const connector = [start, ...points];
            const index = connector
              .slice(1)
              .findIndex((end, i) =>
                segmentThrough(
                  crossing,
                  world(connector[i]),
                  world(end),
                  crossing.clear,
                ),
              );
            const goesThrough = connector
              .slice(1)
              .some((end, i) =>
                segmentThrough(
                  crossing,
                  world(connector[i]),
                  world(end),
                  crossing.halfWidth,
                ),
              );
            if (
              index < 0 ||
              !goesThrough ||
              onRunway(crossing, world(start)) ||
              onRunway(crossing, world(end))
            )
              throw new Error(
                `Invalid crossing at ${airport.code} runway ${id} exit ${name}`,
              );
            const a = connector[index];
            const b = connector[index + 1];
            const intersection = segmentThrough(
              crossing,
              world(a),
              world(b),
              crossing.clear,
            );
            if (!intersection)
              throw new Error(
                `Missing crossing at ${airport.code} exit ${name}`,
              );
            const { near } = intersection;
            const hold: Point = [
              a[0] + near * (b[0] - a[0]),
              a[1] + near * (b[1] - a[1]),
            ];
            approach.push(...points.slice(0, index), hold);
            const leg = {
              runway: target,
              hold,
              points: points.slice(index),
              after: [],
            };
            result.crossings.push(leg);
            approach = leg.after;
            start = end;
          }
          if (start && airport.ground?.arrivals?.[id]?.[name])
            validateGroundPath([start, ...route.ground].map(world));
          return result;
        },
      ),
    ]),
  );
  const tracedFeed = (
    r: ReturnType<typeof lane>,
    slot: number,
    name?: string,
  ): Point[] => {
    const entry = departureEntry(r.rwy, name);
    if (!entry) throw new Error(`Missing entry trace for ${r.rwy}`);
    const { queue, feed } = entry;
    return [...queue.slice(0, slot).reverse(), ...feed];
  };
  const lineEntry = (
    r: ReturnType<typeof lane>,
    departureSlot?: number,
    name?: string,
  ): Point[] => {
    const entry = departureEntry(r.rwy, name);
    if (!entry)
      return taxi.entry.map(([dx, z]) => [
        r.entry + dx,
        z === 0 ? 0 : z * r.side,
      ]);
    const feed =
      departureSlot !== undefined && departureSlot >= 0 && !r.taxiIn
        ? tracedFeed(r, departureSlot, name)
        : [];
    return [...feed, ...entry.line];
  };
  function fallbackExit(id: string, x: number): Exit {
    const r = runway(id);
    const offset = ([dx, z]: Point): Point => [x + dx, z * r.exitSide];
    const exit: Point[] = [[x, 0], ...taxi.turnoff.map(offset)];
    const ground = taxi.apron.map(offset);
    const target = directions[id].cross;
    if (!target) return { exit, crossings: [], ground };
    const crossing = protectedArea(target);
    const merge = exit[exit.length - 1];
    const world = (point: Point) => localToWorld(r, point);
    const start = worldToLocal(crossing, world(merge));
    const ahead = worldToLocal(
      crossing,
      world([merge[0], merge[1] + r.exitSide]),
    );
    const delta: Point = [ahead[0] - start[0], ahead[1] - start[1]];
    const corridor = clip(crossing, start, delta, crossing.clear, Infinity);
    const pavement = clip(crossing, start, delta, crossing.halfWidth, Infinity);
    if (
      !corridor ||
      !pavement ||
      corridor.near <= 0 ||
      Math.abs(start[1] + corridor.far * delta[1]) < crossing.clear - 1e-6
    )
      throw new Error(
        `No fallback crossing at ${airport.code} runway ${id}; trace the taxiway explicitly`,
      );
    const point = (distance: number): Point => [
      merge[0],
      merge[1] + distance * r.exitSide,
    ];
    const hold = point(corridor.near);
    exit.push(hold);
    const clear = point(corridor.far + 6);
    return {
      exit,
      crossings: [{ runway: target, hold, points: [clear], after: [] }],
      ground: ground.map(([x, z]) => [
        x,
        r.exitSide * Math.max(Math.abs(z), Math.abs(clear[1]) + 17),
      ]),
    };
  }
  function arrivalExits(id: string): Exit[] {
    const r = runway(id);
    return r.routes?.exits
      ? tracedExits[id]
      : [fallbackExit(id, r.exit), fallbackExit(id, r.lateExit)];
  }
  function taxiPaths(): Point[][] {
    return [...lanes.values()].flatMap((r) => {
      const entry = r.routes?.entry;
      const queueDistance = r.taxiIn ? taxi.queue : taxi.hold + 16;
      const entryPaths: Point[][] = entry
        ? [entry, ...Object.values(r.routes?.alternateEntries ?? {})].map(
            (trace) => [
              ...trace.queue.toReversed(),
              ...trace.feed,
              ...trace.line,
            ],
          )
        : [[...lineEntry(r).reverse(), [r.entry, queueDistance * r.side]]];
      const paths = [
        ...entryPaths,
        ...arrivalExits(r.rwy).map(({ exit, crossings, ground }) => [
          ...exit,
          ...crossings.flatMap(({ points, after }) => [...points, ...after]),
          ...ground,
        ]),
      ];
      return paths.map((path) => path.map((point) => localToWorld(r, point)));
    });
  }
  return {
    lane: runway,
    protectedArea,
    onRunway,
    pathUntilClear,
    samePavement,
    clearOfRunways,
    runwayIntersections,
    segmentThrough,
    localToWorld,
    worldToLocal,
    tracedExits,
    tracedFeed,
    lineEntry,
    arrivalExits,
    taxiPaths,
    departureEntries,
    departureEntry,
    departureHold,
    departureQueue,
    groundDeparture,
    groundDepartureOptions,
    groundArrival,
    groundArrivalOptions,
    groundSegment,
    groundPaths,
  };
}
