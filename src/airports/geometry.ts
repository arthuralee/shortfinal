import type { Airport } from './types.ts';
import type { Point } from '../simulation/types.ts';

function pathLength(path: Point[]) {
  return path.slice(1).reduce((total, [x, z], i) => {
    const [px, pz] = path[i];
    return total + Math.hypot(x - px, z - pz);
  }, 0);
}

export function createAirportGeometry(airport: Airport) {
  const { layout, directions, taxi } = airport;
  function lane(rwy: string) {
    const direction = directions[rwy];
    const { reverse, pavement: id, side = 1, exitSide = 1, routes } = direction;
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
  const localToWorld = (r, [x, z]: Point): Point => [
    r.x + r.ux * x - r.uz * z,
    r.z + r.uz * x + r.ux * z,
  ];
  const worldToLocal = (r, [x, z]: Point): Point => [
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
  const connected = (a: Point, b: Point) =>
    Math.hypot(a[0] - b[0], a[1] - b[1]) <= 0.1;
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
    const isPoint = (point: Point) =>
      Array.isArray(point) &&
      point.length === 2 &&
      point.every(Number.isFinite);
    if (stand && (!pushback || pushback.length < 2 || !pushback.every(isPoint)))
      throw new Error(`Missing pushback at ${airport.code} stand ${standId}`);
    for (const [i, end] of pushback.entries()) {
      if (
        i > 0 &&
        [...pavements.values()].some((r) =>
          segmentThrough(r, pushback[i - 1], end, r.halfWidth),
        )
      )
        throw new Error(
          `Pushback traverses runway at ${airport.code} stand ${standId}`,
        );
    }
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
        if (
          !points.length ||
          !isPoint(first) ||
          !points.every(isPoint) ||
          !connected(first, taxiPath.at(-1))
        )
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
      const join = toHold.findIndex((point) =>
        connected(point, taxiPath.at(-1)),
      );
      if (join < 0)
        throw new Error(
          `Disconnected ground route at ${airport.code}: ${runway} hold join`,
        );
      taxiPath.push(...toHold.slice(join + 1));
      for (const [index, end] of taxiPath.entries()) {
        if (index === 0) continue;
        const start = taxiPath[index - 1];
        for (const r of pavements.values()) {
          if (!segmentThrough(r, start, end, r.halfWidth)) continue;
          if (
            !crossings.some(
              ({ runway, from, to }) =>
                samePavement(runway, r.rwy) && index > from && index <= to,
            )
          )
            throw new Error(
              `Unmarked ground crossing at ${airport.code}: ${r.rwy}`,
            );
        }
      }
      for (const { runway, from, to } of crossings) {
        const r = protectedArea(runway);
        const interior = taxiPath
          .slice(from, to)
          .some((start, i) =>
            segmentThrough(r, start, taxiPath[from + i + 1], r.halfWidth),
          );
        if (
          onRunway(r, taxiPath[from]) ||
          onRunway(r, taxiPath[to]) ||
          !interior
        )
          throw new Error(
            `Invalid ground crossing at ${airport.code}: ${runway}`,
          );
      }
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
  type Exit = {
    name?: string;
    resource?: string;
    exit: Point[];
    crossings: { runway: string; points: Point[]; after: Point[] }[];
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
              onRunway(crossing, world(points.at(-1)))
            )
              throw new Error(
                `Invalid crossing at ${airport.code} runway ${id} exit ${name}`,
              );
            const a = connector[index];
            const b = connector[index + 1];
            const { near } = segmentThrough(
              crossing,
              world(a),
              world(b),
              crossing.clear,
            );
            const hold: Point = [
              a[0] + near * (b[0] - a[0]),
              a[1] + near * (b[1] - a[1]),
            ];
            approach.push(...points.slice(0, index), hold);
            const leg = {
              runway: target,
              points: points.slice(index),
              after: [],
            };
            result.crossings.push(leg);
            approach = leg.after;
            start = points.at(-1);
          }
          return result;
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
  function fallbackExit(id: string, x: number): Exit {
    const r = runway(id);
    const offset = ([dx, z]: Point): Point => [x + dx, z * r.exitSide];
    const exit: Point[] = [[x, 0], ...taxi.turnoff.map(offset)];
    const ground = taxi.apron.map(offset);
    const target = directions[id].cross;
    if (!target) return { exit, crossings: [], ground };
    const crossing = protectedArea(target);
    const merge = exit.at(-1);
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
    exit.push(point(corridor.near));
    const clear = point(corridor.far + 6);
    return {
      exit,
      crossings: [{ runway: target, points: [clear], after: [] }],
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
      const queueDistance = directions[r.rwy].taxiIn
        ? taxi.queue
        : taxi.hold + 16;
      const entryPath: Point[] = entry
        ? [...entry.queue.slice().reverse(), ...entry.feed, ...entry.line]
        : [...lineEntry(r).reverse(), [r.entry, queueDistance * r.side]];
      const paths = [
        entryPath,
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
    samePavement,
    localToWorld,
    worldToLocal,
    tracedExits,
    tracedFeed,
    lineEntry,
    arrivalExits,
    taxiPaths,
    groundDeparture,
    groundPaths,
  };
}
