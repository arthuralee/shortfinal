import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { createTraffic } from '../ground/traffic.ts';
import type { createRunwayExits } from '../runway-operations/exits.ts';
import type { Aircraft, Phase, Point } from '../types.ts';

const POSITION_TOLERANCE = 1e-6;
const runwayMotionPhases = new Set<Phase>([
  'final',
  'rolling',
  'airborne',
  'goaround',
]);

export function createRunwayHoldProtection(
  geometry: ReturnType<typeof createAirportGeometry>,
  exits: Pick<ReturnType<typeof createRunwayExits>, 'arrivalLeg'>,
  groundDepartures: ReturnType<typeof createTraffic>['groundDepartures'],
) {
  const {
    clearOfRunways,
    departureHold,
    lane,
    localToWorld,
    protectedArea,
    samePavement,
    worldToLocal,
  } = geometry;

  function modeledHold(
    p: Aircraft,
  ): { runway: string; hold: Point } | undefined {
    if (p.phase === 'holdingCross') {
      if (p.arrival) return exits.arrivalLeg(p);
      if (p.groundLeg === undefined) return;
      const leg = groundDepartures.get(p.id, p.taxiRoute)?.legs[p.groundLeg];
      if (leg && 'hold' in leg) return leg;
    }
    if (p.phase === 'holding' && !p.arrival) {
      const r = lane(p.rwy);
      const hold =
        groundDepartures.get(p.id, p.taxiRoute)?.hold ??
        departureHold(
          r,
          p.departureEntry,
          r.taxiIn ? undefined : p.departureSlot,
        );
      return { runway: p.rwy, hold };
    }
  }

  function protectedPass(held: Aircraft, passing: Aircraft) {
    if (
      held.y !== 0 ||
      held.groundSpeed !== 0 ||
      held.crossingRunway ||
      passing.crossingRunway ||
      !runwayMotionPhases.has(passing.phase)
    )
      return false;
    const stop = modeledHold(held);
    if (!stop || !samePavement(stop.runway, passing.rwy)) return false;

    const point: Point = [held.x, held.z];
    const area = protectedArea(stop.runway);
    const [, holdOffset] = worldToLocal(area, point);
    const [, passOffset] = worldToLocal(area, [passing.x, passing.z]);
    const [x, z] = localToWorld(lane(held.rwy), stop.hold);
    // A wait beyond the runway end on its extended centerline provides no lateral clearance.
    return (
      Math.hypot(x - held.x, z - held.z) < POSITION_TOLERANCE &&
      Math.abs(holdOffset) + POSITION_TOLERANCE >= area.clear &&
      Math.abs(passOffset) < POSITION_TOLERANCE &&
      clearOfRunways(point)
    );
  }

  return (a: Aircraft, b: Aircraft) =>
    protectedPass(a, b) || protectedPass(b, a);
}
