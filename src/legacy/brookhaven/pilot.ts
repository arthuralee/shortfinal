import type { Aircraft, CommandResult, Point } from '../../simulation/types.ts';
import type { MotionControl } from '../../simulation/movement/aircraft-dynamics.ts';

interface PilotResponse extends CommandResult {
  radio?: string;
  cause?: string;
  moved?: number;
  score?: number;
}
// Pilot rules accept clearances and select motion targets, never integrate position.
// The caller supplies one aircraft draft and only the context it can observe.
import {
  EXIT,
  FINAL_X,
  GUARD_X,
  RUNWAY_END,
  CROSSING,
  insideRunwayEnvelope,
} from './layout.ts';
import { pilotMessage } from './pilot-radio.ts';
import { sayCall } from './phraseology.ts';
export const labels = {
  land: 'Clear to land',
  continue: 'Continue approach',
  takeoff: 'Clear for takeoff',
  lineup: 'Line up & wait',
  around: 'Go around',
  cross: 'Cross runway',
  hold: 'Hold short',
  holdpos: 'Hold position',
  resume: 'Resume taxi',
  exitBravo: 'Exit at Bravo',
  exitDelta: 'Exit at Delta',
  taxi: 'Taxi',
  push: 'Push back',
  handoff: 'Contact departure',
  handoffGround: 'Contact ground',
  northTaxi: 'Taxi north via Charlie',
  follow: 'Follow traffic',
  followLand: 'Follow & clear to land',
};
export const options = {
  final: ['land', 'continue', 'around', 'exitBravo', 'exitDelta'],
  turning: [],
  holding: ['takeoff', 'lineup', 'hold'],
  lined: ['takeoff', 'holdpos'],
  gate: ['push'],
  ramp: ['taxi', 'northTaxi', 'holdpos'],
  taxi: ['holdpos', 'hold', 'taxi'],
  vacated: ['handoffGround', 'taxi', 'northTaxi', 'holdpos'],
  airborne: ['handoff'],
  rolling: [],
  crossing: [],
  braking: [],
  stopped: ['resume', 'taxi', 'holdpos'],
  parked: [],
  departed: [],
  goaround: [],
  resequence: [],
  vehiclehold: ['cross', 'hold'],
  crossed: [],
};
import { instruction } from './controller-radio.ts';
export { instruction };
export function available(p) {
  if (p?.groundHandoff) return [];
  if (p?.phase === 'taxi' && ['northCross', 'northPark'].includes(p.goal))
    return ['holdpos'];
  if (p?.phase === 'stopped' && ['northCross', 'northPark'].includes(p.goal))
    return ['resume', 'holdpos'];
  if (p?.phase === 'rolling' && p.kind === 'landing')
    return Object.keys(EXIT)
      .filter((e) => p.x > EXIT[e] + 12)
      .map((e) => 'exit' + e);
  if (p?.phase === 'stopped' && p.previous === 'vacated' && p.route.length)
    return ['resume', 'handoffGround', 'taxi', 'holdpos'];
  if (p?.phase === 'stopped' && p.previous !== 'taxi')
    return ['taxi', 'holdpos'];
  if (p?.phase === 'taxi' && p.goal === 'park')
    return p.kind === 'landing'
      ? ['handoffGround', 'holdpos', 'taxi']
      : ['holdpos', 'taxi'];
  return options[p?.phase] || [];
}
const unable = (text: string) => ({ error: text });
export function clearance(
  p,
  a: string,
  destination?: string,
  {
    runwayBusy = false,
    northFree = true,
    lead = null,
  }: { runwayBusy?: boolean; northFree?: boolean; lead?: Aircraft } = {},
): PilotResponse {
  if (a === 'follow' || a === 'followLand') {
    if (p?.phase !== 'final' || !lead)
      return unable('Unable, traffic not in sight.');
    if (a === 'followLand' && p.clear === 'land')
      return unable('Already cleared to land.');
    p.follow = lead.id;
    if (a === 'followLand') p.clear = 'land';
    const radio = a === 'followLand' ? 'land' : 'sight';
    return { text: pilotMessage(p.id, radio).text, radio, moved: 0, score: 0 };
  }
  if (a === 'handoffGround' && p?.groundHandoff)
    return unable('Already on ground frequency.');
  if (
    a === 'handoffGround' &&
    p?.kind === 'landing' &&
    ['rolling', 'exiting', 'runwaystop'].includes(p.phase)
  )
    return unable('Wait until the arrival is clear of the runway.');
  if (!p || !available(p).includes(a))
    return unable('Unable in our current position.');
  if (a === 'northTaxi' && !northFree)
    return unable('Unable, North Parking is occupied.');
  if (a === 'land' && p.clear === 'land')
    return unable('Already cleared to land.');
  if (['takeoff', 'lineup', 'cross'].includes(a) && runwayBusy)
    return unable('Unable, runway occupied.');
  const parking =
    p.phase === 'vacated' || p.previous === 'vacated' || p.goal === 'park';
  if (
    a === 'taxi' &&
    destination &&
    destination !== (parking ? 'park' : 'hold')
  )
    return unable('Unable, taxi destination not available.');
  const radio =
    {
      land: 'land',
      takeoff: 'takeoff',
      lineup: 'lineup',
      handoff: 'departure',
      handoffGround: 'ground',
      around: 'goAround',
      hold: 'hold',
      cross: 'cross',
    }[a] || null;
  let read =
    {
      continue: 'Approach continues; landing not cleared.',
      northTaxi: 'Alpha, cross runway two seven at Charlie, North Parking',
    }[a] || instruction[a];
  if (a === 'land') p.clear = 'land';
  if (a === 'around') beginGoAround(p);
  if (a.startsWith('exit')) p.exitOrder = a.slice(4);
  if (a === 'lineup' || a === 'takeoff') {
    p.clear = a;
    if (p.phase === 'lined') {
      p.phase = 'rolling';
      p.kind = 'departure';
      p.stopMotion = true;
    } else {
      p.phase = 'turning';
      p.route = [
        [p.x, 32],
        [p.x - 20, 8],
        [p.x - 40, 0],
      ];
    }
  }
  if (a === 'cross') {
    p.phase = 'crossing';
    p.route = [[p.x, -102]];
  }

  if (a === 'holdpos' && !['lined', 'stopped'].includes(p.phase)) {
    p.previous = p.phase;
    p.phase = p.groundSpeed > 0 ? 'braking' : 'stopped';
  }
  if (a === 'resume') {
    p.phase = p.previous === 'vacated' && !p.goal ? 'vacated' : 'taxi';
  }
  if (a === 'push') {
    p.phase = 'pushing';
    p.route = [[p.x, 253]];
  }
  if (a === 'northTaxi') {
    p.phase = 'taxi';
    p.goal = 'northCross';
    p.crossWaitReported = false;
    p.route = rounded([
      [p.x, p.z],
      [p.x, 135],
      [CROSSING.x, 135],
      [CROSSING.x, CROSSING.south],
    ]);
    read = 'Alpha, cross runway two seven at Charlie, North Parking';
  }
  if (a === 'taxi') {
    if (parking) {
      p.phase = 'taxi';
      p.goal = 'park';
      const x = p.perf.parking;
      p.route = rounded([
        [p.x, p.z],
        [p.x, 135],
        [x, 135],
        [x, 302],
      ]);
      read = 'taxi to parking via Alpha';
    } else {
      p.phase = 'taxi';
      p.goal = 'hold';
      p.route = rounded([
        [p.x, p.z],
        [p.x, 135],
        [890, 135],
        [890, 69],
      ]);
      read = 'taxi to runway two seven via Alpha, hold short runway two seven';
    }
  }
  if (a === 'handoffGround') {
    p.groundHandoff = true;
    if (
      p.phase === 'vacated' ||
      (p.phase === 'stopped' && p.previous === 'vacated')
    ) {
      p.phase = 'taxi';
      p.goal = 'park';
      const x = p.perf.parking;
      const merge = p.route.at(-1) || [p.x, 135];
      p.route = [
        ...p.route.slice(0, -1),
        ...rounded([p.route.at(-2) || [p.x, p.z], merge, [x, 135], [x, 302]]),
      ];
    }
  }
  if (a === 'handoff') p.phase = 'departed';
  const message = pilotMessage(
    p.id,
    radio,
    a === 'around' ? 'ordered' : undefined,
  );
  return {
    text: message?.text || read,
    radio: message?.radio,
    cause: message?.cause,
    moved: a === 'handoff' ? 1 : 0,
    score: a === 'handoff' ? 100 : 0,
  };
}
function rounded(points: Point[]): Point[] {
  const clean = points.filter(
    (p, i) =>
      !i || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 0.01,
  );
  const path: Point[] = [];
  for (let i = 1; i < clean.length; i++) {
    const p = clean[i],
      a = clean[i - 1],
      b = clean[i + 1];
    if (!b) {
      path.push(p);
      break;
    }
    const ab = Math.hypot(p[0] - a[0], p[1] - a[1]),
      bc = Math.hypot(b[0] - p[0], b[1] - p[1]),
      dist = Math.min(26, ab * 0.42, bc * 0.42);
    const start = p.map((v, k) => v + ((a[k] - v) * dist) / ab),
      end = p.map((v, k) => v + ((b[k] - v) * dist) / bc);
    path.push(start as Point);
    for (let n = 1; n <= 8; n++) {
      const f = n / 8;
      path.push(
        p.map(
          (v, k) =>
            (1 - f) ** 2 * start[k] + 2 * (1 - f) * f * v + f * f * end[k],
        ) as Point,
      );
    }
  }
  return path;
}

function beginGoAround(p) {
  p.phase = 'goaround';
  p.clear = null;
  p.follow = null;
  p.afterVacate = null;
}
export function plan(p, view): MotionControl | null {
  const next = Object.keys(EXIT).find(
    (e) =>
      EXIT[e] <= EXIT[p.exitOrder || 'Bravo'] &&
      p.x >= EXIT[e] - 0.01 &&
      !p.skipped?.includes(e),
  );
  switch (p.phase) {
    case 'final': {
      const lead = view.lead;
      const nominal = p.perf.approach;
      const speed = lead
        ? Math.max(
            nominal * 0.9,
            Math.min(nominal, lead.spd - 6 + (p.x - lead.x - 700) * 0.028),
          )
        : nominal;
      return {
        mode: 'glideslope',
        threshold: FINAL_X,
        slope: 0.09,
        speed,
        acceleration: 1.2,
      };
    }
    case 'goaround':
      return {
        mode: 'straight',
        speed: 72,
        acceleration: 2.4,
        climb: p.perf.climb,
      };
    case 'resequence':
      return { mode: 'arc', threshold: FINAL_X, time: view.time };
    case 'turning':
      return {
        mode: 'ground',
        speed: 8,
        trafficDistance: view.trafficDistance,
      };
    case 'rolling':
      if (p.kind === 'departure')
        return {
          mode: 'accelerate',
          speed: 76,
          acceleration: p.perf.takeoffAccel,
          climbAbove: p.perf.rotation,
          climb: p.perf.climb,
        };
      const dist = Math.max(0, p.x - (next ? EXIT[next] : RUNWAY_END));
      const target = Math.sqrt(
        (next ? p.perf.exitSpeed ** 2 : 0) +
          2 * p.perf.brake * Math.max(0, dist - (next ? 8 : 18)),
      );
      return {
        mode: 'brake',
        speed: Math.min(p.spd, target),
        rate: p.perf.brake,
        exit: next,
        waypoint: next ? EXIT[next] : null,
        waypointSpeed: p.perf.exitSpeed + 0.15,
      };
    case 'airborne':
    case 'departed':
      return p.kind === 'departure'
        ? {
            mode: 'straight',
            speed: p.spd,
            acceleration: 0,
            climb: p.perf.climb,
          }
        : null;
    case 'pushing':
      return {
        mode: 'ground',
        speed: 5,
        push: true,
        trafficDistance: view.trafficDistance,
      };
    case 'vacated':
      return p.route.length
        ? {
            mode: 'ground',
            speed: p.perf.taxi,
            trafficDistance: view.trafficDistance,
          }
        : null;
    case 'crossing':
    case 'exiting':
    case 'taxi':
    case 'braking':
      return {
        mode: 'ground',
        speed: p.perf.taxi,
        trafficDistance: view.trafficDistance,
        stopping: p.phase === 'braking',
      };
    default:
      return null;
  }
}
export function observe(p, view, control, out) {
  const events = [];
  let score = 0,
    moved = 0,
    conflicts = 0;
  const event = (kind, text) => events.push({ kind, text, id: p.id });
  const request = (key: string, cause?: string) => {
    const message = pilotMessage(p.id, key, cause);
    if (message) events.push(message);
  };
  switch (p.phase) {
    case 'final':
      if (p.follow && view.leadState === 'clear') p.follow = null;
      if (p.follow && view.leadState === 'lost') {
        p.follow = null;
        event('info', 'Traffic no longer in sight.');
      }
      if (p.x < 2250 && !p.clear && !p.checked) {
        p.checked = true;
        request('confirmLand');
      }
      if (p.x <= GUARD_X && view.runwayBusy) {
        beginGoAround(p);
        request('goAround', 'occupied-runway');
        conflicts++;
        score -= 100;
        event(
          'alert',
          'Runway occupied on short final. The arrival went around.',
        );
        break;
      }
      if (p.x <= GUARD_X && p.clear !== 'land') {
        beginGoAround(p);
        request('goAround', 'no-landing-clearance');
        score -= 20;
        break;
      }
      if (p.x <= FINAL_X) {
        p.follow = null;
        p.phase = 'rolling';
        p.kind = 'landing';
        p.skipped = [];
        p.exit = null;
        event('touch', 'Touchdown runway 27.');
      }
      break;
    case 'goaround':
      if (p.x < -1150) {
        if (p.retries >= 1) {
          p.phase = 'departed';
          p.kind = 'departure';
        } else {
          p.phase = 'resequence';
          p.rejoin = { t: view.time, x: p.x, y: p.y };
          event(
            'info',
            sayCall(p.id) + ' is being vectored for another approach.',
          );
        }
      }
      break;
    case 'resequence':
      if (out.routeDone) {
        p.retries = (p.retries || 0) + 1;
        p.phase = 'final';
        p.clear = null;
        p.checked = false;
        p.joinSpeed = p.perf.approach;
        p.exitOrder = null;
        request('visual');
      }
      break;
    case 'turning':
      if (out.routeDone) {
        p.phase = p.clear === 'takeoff' ? 'rolling' : 'lined';
        p.kind = 'departure';
        p.alignRunway = true;
      }
      break;
    case 'rolling':
      if (p.kind === 'departure') {
        if (p.y > 17) p.phase = 'airborne'; // Routine climb-out is a state change, not a pilot transmission.
      } else if (out.reachedWaypoint) {
        p.phase = 'exiting';
        p.exit = control.exit;
        p.transferGroundSpeed = true;
        p.route = rounded([
          [p.x, 0],
          [p.x - 32, 35],
          [p.x - 32, 135],
        ]);
      } else if (control.exit && p.x <= EXIT[control.exit]) {
        p.skipped.push(control.exit);
        if (control.exit === 'Bravo')
          event('advisory', 'Unable Bravo; taking the next exit.');
      } else if (!control.exit && p.spd < 0.15) {
        p.phase = 'runwaystop';
        p.stopMotion = true;
        event('advisory', 'Aircraft stopped on the runway.');
      }
      break;
    case 'exiting':
      if (!insideRunwayEnvelope(p)) {
        p.phase = 'vacated';
        event('info', 'Runway vacated at ' + p.exit + '.');
      }
      break;
    case 'pushing':
      if (out.routeDone) {
        p.phase = 'ramp';
        request('readyTaxi');
      }
      break;
    case 'taxicrosshold':
      if (view.crossingSlot && !view.runwayBusy) {
        p.phase = 'crossing';
        p.route = [[CROSSING.x, CROSSING.north]];
      } else if (!p.crossWaitReported) {
        p.crossWaitReported = true;
        request('hold');
        event('info', 'Holding short at Charlie: traffic on the runway.');
      }
      break;
    case 'crossing':
      if (out.routeDone) {
        if (p.goal === 'northCross') {
          p.phase = 'taxi';
          p.goal = 'northPark';
          p.route = rounded([
            [p.x, p.z],
            [CROSSING.x, CROSSING.parkingZ],
            [CROSSING.parkingX, CROSSING.parkingZ],
          ]);
          event(
            'info',
            'Clear of runway two seven at Charlie; continuing to North Parking.',
          );
        } else {
          p.phase = 'crossed';
          score += 30;
          moved++;
          request('crossClear');
        }
      }
      break;
    case 'braking':
      if (!p.groundSpeed) p.phase = 'stopped';
      break;
    case 'taxi':
      if (out.routeDone) {
        if (p.goal === 'northCross') {
          p.phase = 'taxicrosshold';
        } else if (p.goal === 'park' || p.goal === 'northPark') {
          p.phase = 'parked';
          score += 100;
          moved++;
          event('info', 'At parking.');
        } else {
          p.phase = 'holding';
          request('hold');
        }
      }
      break;
  }
  return { events, score, moved, conflicts };
}
