import { taxiwayHoldDistance } from './taxi-amendments.ts';
import type { Mission } from '../../scenarios/scenario.ts';
import { groundPilotMessage } from '../../radio/phraseology/ground-radio.ts';
import type { Aircraft, Shift } from '../types.ts';

// A conditional clearance is still valid if the other aircraft simply stops.
// Call once after a sustained wait, without asking for a different route.
export function reportWaiting(s: Shift, p: Aircraft, mission: Mission) {
  const order = p.trafficSequence;
  const wait = order?.waitForPass;
  if (
    !order ||
    !wait ||
    wait.reportedAt !== undefined ||
    !(p.taxiHeld || (wait.junction && taxiwayHoldDistance(p) < 0.1)) ||
    p.controller !== 'ground' ||
    p.motion.groundSpeed > 0.1 ||
    !s.recording.activated
  )
    return;
  if (wait.since === undefined) {
    p.trafficSequence = { ...order, waitForPass: { ...wait, since: s.t } };
    return;
  }
  if (s.t - wait.since < 35) return;
  const report = groundPilotMessage(
    { id: p.id, rwy: p.rwy, radio: 'groundWaiting', destination: order.target },
    mission,
  );
  if (!report) return;
  p.trafficSequence = { ...order, waitForPass: { ...wait, reportedAt: s.t } };
  s.events.push({ ...report, t: s.t });
}
