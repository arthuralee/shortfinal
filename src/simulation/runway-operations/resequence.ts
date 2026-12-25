import type { createAirportGeometry } from '../../airports/geometry.ts';
import { performanceFor } from '../../aircraft/performance.ts';
import type { Mission } from '../../scenarios/scenario.ts';
import type { Aircraft, Shift } from '../types.ts';
import { crewSample } from '../crew.ts';

// Keep the existing stream intact. Reserve a gap at both ends of final so
// a faster follower cannot catch the flight ahead before the threshold.
const interval = 90;
export function createMissedApproachTransfer(
  mission: Mission,
  geometry: ReturnType<typeof createAirportGeometry>,
) {
  return function transferMissed(s: Shift, p: Aircraft) {
    p.phase = 'departed';
    p.controller = 'departure';
    p.missedApproach = true;
    if (p.returning) return;
    const finalSeconds = mission.checkIn / p.motion.perf.approach;
    let due = s.t + 360 + Math.round(180 * crewSample(s, p, 'vectors'));
    const latest = s.shiftDuration - finalSeconds - 75;
    if (due > latest) return;

    const slots = s.queue
      .filter(
        ([id, rwy]) =>
          mission.fleet[id].arrival && geometry.samePavement(p.rwy, rwy),
      )
      .sort((a, b) => a[2] - b[2]);
    for (const [id, , checkIn] of slots) {
      const other = performanceFor(mission.fleet[id].type, mission.approach);
      const touchdown = checkIn + mission.checkIn / other.approach;
      if (
        due + interval <= checkIn &&
        due + finalSeconds + interval <= touchdown
      )
        break;
      due = Math.max(
        due,
        checkIn + interval,
        touchdown + interval - finalSeconds,
      );
    }
    if (due <= latest) s.queue = [...s.queue, [p.id, p.rwy, due]];
  };
}
