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
  return mission.groundRoutes
    .get(id)
    ?.crossings.some((c) => c.runway === runway);
}
