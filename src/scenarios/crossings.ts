import type { RadioMission as Mission } from './radio.ts';

export function isArrivalCrossing(
  mission: Mission,
  assigned: string,
  runway: string,
  followingHold?: string,
) {
  return mission.arrivalCrossings
    .get(assigned)
    ?.some((route) =>
      route.some(
        (target, index) =>
          target === runway &&
          (followingHold === undefined || route[index + 1] === followingHold),
      ),
    );
}

export function isDepartureCrossing(
  mission: Mission,
  id: string,
  runway: string,
) {
  return isDepartureCrossingSequence(mission, id, [runway]);
}

export function isDepartureCrossingSequence(
  mission: Mission,
  id: string,
  runways: readonly string[],
  followingHold?: string,
) {
  if (!runways.length) return false;
  return mission.groundRoutes.get(id)?.crossings.some((_, start, crossings) => {
    const end = start + runways.length;
    return (
      end <= crossings.length &&
      runways.every((runway, i) => crossings[start + i].runway === runway) &&
      (followingHold === undefined ||
        (crossings[end]?.runway ?? mission.assignments.get(id)) ===
          followingHold)
    );
  });
}
