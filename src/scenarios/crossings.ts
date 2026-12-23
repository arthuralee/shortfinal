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

export function departureCrossingRoutes(mission: Mission, id: string) {
  const variants = mission.groundRadio?.get(id)?.crossings;
  return variants?.length
    ? variants
    : [
        mission.groundRoutes.get(id)?.crossings.map(({ runway }) => runway) ??
          [],
      ];
}

export const canReturnGround = (mission: Mission, id: string) =>
  !!mission.groundRadio?.get(id)?.crossings.some((route) => route.length);

export function isDepartureCrossingSequence(
  mission: Mission,
  id: string,
  runways: readonly string[],
  followingHold?: string,
) {
  if (!runways.length) return false;
  const routes = departureCrossingRoutes(mission, id);
  return routes.some((route) =>
    route.some((_, start) => {
      const end = start + runways.length;
      return (
        end <= route.length &&
        runways.every((runway, i) => route[start + i] === runway) &&
        (followingHold === undefined ||
          (route[end] ?? mission.assignments.get(id)) === followingHold)
      );
    }),
  );
}
