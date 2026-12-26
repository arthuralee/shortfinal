import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Aircraft, Shift } from '../types.ts';
import type { createTowerEvents } from '../tower-events.ts';
import type { createTraffic } from '../ground/traffic.ts';
import type { createGroundSpacing } from '../ground/spacing.ts';
import { createGroundManeuvers } from '../ground/maneuvers.ts';
import type {
  createRunwayExits,
  ExitDecision,
} from '../runway-operations/exits.ts';
import { RUNWAY_CLEAR_HEIGHT } from '../runway-operations/occupancy.ts';
import { stepArrivalRollout } from '../runway-operations/rollout.ts';
import { advanceAircraft, GLIDESLOPE } from './aircraft-dynamics.ts';
import type { AircraftSnapshot } from './snapshot.ts';
import { approachSpeed } from './pace.ts';
import { beginTakeoffRoll, crewSample } from '../crew.ts';

const SHORT_FINAL_CHECK = 330;
const takeoffControl = (q: Aircraft['motion']) => ({
  mode: 'accelerate' as const,
  speed: q.perf.rotation + 12,
  acceleration: q.perf.takeoffAccel,
  climbAbove: q.perf.rotation,
  climb: q.perf.climb,
});
const goAroundControl = (q: Aircraft['motion']) => ({
  mode: 'straight' as const,
  speed: Math.max(q.perf.approach + 12, q.perf.rotation + 5),
  acceleration: q.perf.takeoffAccel * 0.75,
  climb: q.perf.climb,
});

function stepDepartureRoll(s: Shift, p: Aircraft, dt: number) {
  const q = p.motion;
  if (p.clear === 'lineup') {
    advanceAircraft(q, { mode: 'rollout', speed: 0 }, dt);
    if (q.spd === 0) p.phase = 'lined';
    return;
  }
  if (p.thrustAt !== undefined) {
    const coast = Math.min(dt, p.thrustAt - (s.t - dt));
    if (coast > 0) {
      advanceAircraft(
        q,
        { mode: 'straight', speed: q.spd, acceleration: 0, climb: 0 },
        coast,
      );
      dt -= coast;
    }
    if (s.t <= p.thrustAt) return;
    delete p.thrustAt;
  }
  advanceAircraft(q, takeoffControl(q), dt);
  if (q.y > RUNWAY_CLEAR_HEIGHT) {
    p.phase = 'airborne';
    delete p.departureUrgency;
  }
}

export function createAircraftStep(
  geometry: ReturnType<typeof createAirportGeometry>,
  traffic: ReturnType<typeof createTraffic>,
  exits: ReturnType<typeof createRunwayExits>,
  spacing: ReturnType<typeof createGroundSpacing>,
  events: ReturnType<typeof createTowerEvents>,
  resumeSurfacePlan: (
    shift: Shift,
    aircraft: Aircraft,
    planes: readonly AircraftSnapshot[],
  ) => void,
) {
  const { info, radioCue, startGoAround } = events;
  const stepGround = createGroundManeuvers(
    geometry,
    traffic,
    exits,
    spacing,
    events,
  );
  const { sync } = traffic;
  const { lane } = geometry;
  function stepPlane(
    s: Shift,
    p: Aircraft,
    dt: number,
    distance: number,
    planes: readonly AircraftSnapshot[],
    mergeLimit = Infinity,
    arrivalExit?: ExitDecision,
  ) {
    const r = lane(p.rwy),
      q = p.motion;

    const advance = (control: Parameters<typeof advanceAircraft>[1]) =>
      advanceAircraft(q, control, dt);
    switch (p.phase) {
      case 'final':
        advance({
          mode: 'glideslope',
          threshold: r.threshold,
          slope: GLIDESLOPE,
          speed: approachSpeed(p),
          acceleration: 1.2,
        });
        if (!p.checked && !p.clear && q.x < r.threshold + 2350) {
          p.checked = true;
          radioCue(s, p, 'confirmLand');
        }
        if (q.x <= r.threshold + SHORT_FINAL_CHECK && p.clear !== 'land') {
          startGoAround(s, p, 'no-landing-clearance');
        } else if (q.x <= r.threshold) {
          p.phase = 'rolling';
          delete p.keepApproachSpeed;
          info(s, 'Touchdown runway ' + p.rwy + '.', p.id);
        }
        break;
      case 'goaround':
        advance(goAroundControl(q));
        if (q.x < -450) {
          traffic.transferMissed(s, p);
          info(s, 'Missed approach transferred to departure.', p.id);
        }
        break;
      case 'turning': {
        const out = advance({
          mode: 'ground',
          speed: Math.min(8 + 2 * crewSample(s, p, 'lineup'), q.perf.taxi),
          endSpeed:
            p.clear === 'takeoff' ? 3 + 3 * crewSample(s, p, 'turn') : 0,
          cornering: true,
          trafficDistance: distance,
        });
        if (out.routeDone) {
          if (p.clear === 'takeoff') beginTakeoffRoll(s, p);
          else p.phase = 'lined';
          q.heading = Math.PI;
          q.spd = q.groundSpeed;
          q.groundSpeed = 0;
        }
        break;
      }
      case 'rolling':
        if (!p.arrival) stepDepartureRoll(s, p, dt);
        else {
          stepArrivalRollout(
            s,
            p,
            dt,
            r,
            arrivalExit,
            spacing.surfaceStopDistance,
            planes,
            info,
          );
        }
        break;
      case 'airborne':
      case 'departed':
        if (p.missedApproach) advance(goAroundControl(q));
        else if (!p.arrival)
          advance({
            mode: 'straight',
            speed: q.spd,
            acceleration: 0,
            climb: q.perf.climb,
          });
        break;
      default:
        stepGround(s, p, dt, distance, planes, mergeLimit, (shift, aircraft) =>
          resumeSurfacePlan(shift, aircraft, planes),
        );
    }
    sync(p);
  }

  return stepPlane;
}
