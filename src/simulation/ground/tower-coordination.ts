import { sayCall } from '../../radio/phraseology/radio-performance.ts';
import { appendShiftEvent } from '../events.ts';
import type { Aircraft, Shift } from '../types.ts';
import type { createTraffic } from './traffic.ts';

const COORDINATION_LEAD_SECONDS = 20;

export function createTowerCoordination({
  groundDepartures,
}: Pick<ReturnType<typeof createTraffic>, 'groundDepartures'>) {
  return function coordinateTower(s: Shift, p: Aircraft) {
    if (p.controller !== 'ground' || p.manualGround) {
      delete p.coordinatedCrossing;
      return;
    }
    const runway = p.arrival
      ? p.nextCrossingRunway
      : p.groundLeg === undefined
        ? undefined
        : groundDepartures.get(p.id, p.taxiRoute)?.legs[p.groundLeg + 1]
            ?.runway;
    if (!runway) {
      delete p.coordinatedCrossing;
      return;
    }
    if (
      !s.recording.activated ||
      p.coordinatedCrossing === runway ||
      p.surfacePlan ||
      p.taxiHeld ||
      p.taxiwayHold ||
      (p.phase !== 'taxi' && p.phase !== 'taxiIn' && p.phase !== 'holdingCross')
    )
      return;
    let distance = 0;
    let { x, z } = p.motion;
    for (const point of p.motion.route) {
      distance += Math.hypot(point[0] - x, point[1] - z);
      [x, z] = point;
      if (distance > COORDINATION_LEAD_SECONDS * p.motion.perf.taxi) return;
    }
    p.coordinatedCrossing = runway;
    appendShiftEvent(
      s,
      'info',
      'Ground coordination: ' +
        sayCall(p.callsign) +
        ' will request runway ' +
        runway +
        ' crossing from the hold line.',
      p.id,
      'tower',
    );
  };
}
