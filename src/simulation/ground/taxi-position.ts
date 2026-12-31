import type { Mission } from '../../scenarios/scenario.ts';
import type { Aircraft } from '../types.ts';
import { positionTaxiways } from '../../radio/phraseology/pilot-conversation.ts';
import { taxiPosition } from '../../radio/phraseology/taxi-request.ts';

export function taxiCheckInPosition(p: Aircraft, mission: Mission) {
  if (p.groundRequest !== 'taxi') return;
  const taxiway = p.arrival ? p.exitName : taxiwayAt(p, mission);
  if (taxiway) return taxiPosition(mission, p.id, p.rwy, { taxiway });
}

export function taxiwayAt(p: Aircraft, mission: Mission) {
  const ground = mission.airport.ground;
  if (!ground?.taxiways) return;
  const permitted = positionTaxiways(mission, p.id, p.rwy);
  const heading = [Math.cos(p.heading), Math.sin(p.heading)];
  let best = 12;
  let taxiway: string | undefined;
  for (const [id, names] of Object.entries(ground.taxiways)) {
    if (ground.crossings?.[id]) continue;
    const name = names.find((value) => permitted.has(value));
    if (!name) continue;
    const points = ground.segments[id];
    for (let i = 1; i < points.length; i++) {
      const [x, z] = points[i - 1];
      const dx = points[i][0] - x;
      const dz = points[i][1] - z;
      const length = Math.hypot(dx, dz);
      if (!length) continue;
      const offset = ((p.x - x) * dx + (p.z - z) * dz) / (length * length);
      const ratio = Math.max(0, Math.min(1, offset));
      const distance = Math.hypot(p.x - x - ratio * dx, p.z - z - ratio * dz);
      // At a junction the heading identifies the taxiway the aircraft is following.
      const alignment = Math.abs((heading[0] * dx + heading[1] * dz) / length);
      const score = distance + (1 - alignment);
      if (score < best) {
        best = score;
        taxiway = name;
      }
    }
  }
  return taxiway;
}
