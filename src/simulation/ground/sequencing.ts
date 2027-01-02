import { SURFACE_SPACING } from '../movement/aircraft-dynamics.ts';
import {
  aircraftOrder,
  aircraftSnapshot,
  type AircraftSnapshot,
} from '../movement/snapshot.ts';
import type { Aircraft, CommandResult, Point } from '../types.ts';
import { corridorClearance, findMerge, taxiCorridor } from './merge.ts';

export const FOLLOW_SPACING = SURFACE_SPACING * 1.5;

type SequenceAction = 'giveWay' | 'follow';
type Corridor = ReturnType<typeof taxiCorridor>;
type CorridorFor = (p: AircraftSnapshot) => Corridor;

export function sequencingTaxi(p: AircraftSnapshot) {
  return (
    p.motion.route.length > 0 &&
    (p.phase === 'taxi' || p.phase === 'taxiIn' || p.phase === 'vacated') &&
    p.groundRequest !== 'taxi'
  );
}

function canFollow(follower: Corridor, target: Corridor) {
  // A leader whose remaining route runs through the follower would have to pass it.
  if (corridorClearance(follower.start, target) < 1) return false;
  return follower.segments.some((a) =>
    target.segments.some((b) => {
      if (a.ux * b.ux + a.uz * b.uz < 0.99) return false;
      const dx = b.start[0] - a.start[0];
      const dz = b.start[1] - a.start[1];
      const start = dx * a.ux + dz * a.uz;
      return (
        Math.abs(dx * a.uz - dz * a.ux) < 1 &&
        Math.min(a.length, start + b.length) - Math.max(0, start) > 1
      );
    }),
  );
}

function hasDependency(
  start: AircraftSnapshot,
  id: string,
  planes: ReadonlyMap<string, AircraftSnapshot>,
) {
  const visited = new Set<string>();
  let current: AircraftSnapshot | undefined = start;
  while (current?.trafficSequence && !visited.has(current.id)) {
    visited.add(current.id);
    if (current.trafficSequence.target === id) return true;
    current = planes.get(current.trafficSequence.target);
  }
  return false;
}

export function createTrafficSequencing(corridorFor: CorridorFor) {
  function trafficSequenceTargets(
    planes: readonly AircraftSnapshot[],
    p: Aircraft,
    action: SequenceAction,
  ) {
    const own = aircraftSnapshot(p);
    if (!sequencingTaxi(own)) return [];
    const path = corridorFor(own);
    const indexed = new Map(planes.map((other) => [other.id, other]));
    return planes
      .filter((other) => {
        if (
          other.id === p.id ||
          !(sequencingTaxi(other) || other.phase === 'crossing') ||
          hasDependency(other, p.id, indexed)
        )
          return false;
        const target = corridorFor(other);
        const entries = findMerge(path, target);
        return (
          !!entries &&
          (action === 'giveWay'
            ? entries[0] > 0 || entries[1] === 0
            : canFollow(path, target))
        );
      })
      .sort(aircraftOrder);
  }

  function applyTrafficSequence(
    p: Aircraft,
    planes: readonly AircraftSnapshot[],
    action: SequenceAction,
    target: string,
  ): CommandResult {
    if (
      !trafficSequenceTargets(planes, p, action).some(
        (other) => other.id === target,
      )
    )
      return {
        error:
          'Unable, that traffic instruction is unavailable from our position.',
      };
    p.trafficSequence = { action, target };
    return {
      text:
        action === 'follow' ? 'Following traffic.' : 'Giving way to traffic.',
    };
  }

  function releasePassedTraffic(
    p: Aircraft,
    planes: readonly AircraftSnapshot[],
  ) {
    const order = p.trafficSequence;
    if (!order) return;
    const target = planes.find((other) => other.id === order.target);
    if (order.waitForPass) {
      if (
        !target ||
        target.taxiRoute !== order.waitForPass.route ||
        target.phase !== order.waitForPass.phase
      ) {
        // A different plan is not evidence the named traffic went past.
        delete p.trafficSequence;
        return 'unable';
      }
      const { junction } = order.waitForPass;
      const path = corridorFor(target);
      if (junction) {
        // Keep the limit until the entire remaining trace is clear, even
        // when the target started outside the normal merge lookahead.
        if (corridorClearance(junction, path) < SURFACE_SPACING ** 2) return;
        delete p.taxiwayHold;
      } else if (findMerge(corridorFor(aircraftSnapshot(p)), path)) return;
      delete p.taxiHeld;
      delete p.trafficSequence;
      return;
    }
    if (
      !target ||
      !(sequencingTaxi(target) || target.phase === 'crossing') ||
      !findMerge(corridorFor(aircraftSnapshot(p)), corridorFor(target))
    )
      delete p.trafficSequence;
  }

  function passingTraffic(
    p: Aircraft,
    planes: readonly AircraftSnapshot[],
    id: string,
    junction?: Point,
  ) {
    if (junction) {
      const indexed = new Map(planes.map((other) => [other.id, other]));
      const target = indexed.get(id);
      if (
        target &&
        id !== p.id &&
        sequencingTaxi(target) &&
        !hasDependency(target, p.id, indexed) &&
        corridorClearance(junction, corridorFor(target)) < 1
      )
        return target;
      return;
    }
    const target = trafficSequenceTargets(planes, p, 'giveWay').find(
      (other) => other.id === id,
    );
    if (!target) return;
    const entries = findMerge(
      corridorFor(aircraftSnapshot(p)),
      corridorFor(target),
    );
    const braking = p.motion.groundSpeed ** 2 / (2 * p.motion.perf.brake);
    if (entries && entries[0] > braking + 0.05) return target;
  }
  return {
    trafficSequenceTargets,
    applyTrafficSequence,
    releasePassedTraffic,
    passingTraffic,
  };
}

export function intersectionOrder(
  a: { p: AircraftSnapshot; firstEntry: number },
  b: { p: AircraftSnapshot; firstEntry: number },
) {
  return (
    Number(b.p.phase === 'crossing') - Number(a.p.phase === 'crossing') ||
    a.firstEntry / a.p.motion.perf.taxi - b.firstEntry / b.p.motion.perf.taxi ||
    aircraftOrder(a.p, b.p)
  );
}

export function sequencePriority<
  T extends { p: AircraftSnapshot; firstEntry: number },
>(routes: readonly T[], conflicts: ReadonlyMap<string, ReadonlySet<string>>) {
  const waiting = new Set(routes.toSorted(intersectionOrder));
  const priority = new Map<string, number>();
  while (waiting.size) {
    let first: T | undefined;
    for (const route of waiting) {
      const target = route.p.trafficSequence?.target;
      if (
        !target ||
        !conflicts.get(route.p.id)?.has(target) ||
        priority.has(target)
      ) {
        first = route;
        break;
      }
    }
    first ??= waiting.values().next().value!;
    waiting.delete(first);
    priority.set(first.p.id, priority.size);
  }
  return priority;
}
