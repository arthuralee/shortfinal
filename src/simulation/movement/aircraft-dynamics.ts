import type { Motion } from '../types.ts';

export const GLIDESLOPE = 0.052;
export const SURFACE_SPACING = 80;
export const MIN_SEPARATION = 45;
export const GATE_WAIT = 4;
export const PUSHBACK_SPEED = 4;
type MotionState = Omit<Motion, 'perf'> & {
  perf: Pick<Motion['perf'], 'brake'>;
};
type GroundControls = {
  stopping?: boolean;
  push?: boolean;
  cornering?: boolean;
  trafficDistance?: number;
  stopDistance?: number;
};
type RolloutControl = {
  mode: 'rollout';
  speed: number;
  acceleration?: number;
  waypoint?: number;
  waypointSpeed?: number;
};
export type MotionControl =
  | ({ mode: 'ground'; speed: number } & GroundControls)
  | RolloutControl
  | {
      mode: 'glideslope';
      threshold: number;
      slope: number;
      speed?: number;
      acceleration: number;
    }
  | { mode: 'straight'; speed: number; acceleration: number; climb: number }
  | {
      mode: 'accelerate';
      speed: number;
      acceleration: number;
      climbAbove: number;
      climb: number;
    }
  | {
      mode: 'brake';
      speed: number;
      rate: number;
      waypoint: number | null;
      waypointSpeed: number;
      exit?: string;
    }
  | { mode: 'arc'; time: number; threshold: number };
export type MotionResult = {
  routeDone?: boolean;
  reachedWaypoint?: boolean;
  oldX?: number;
};

const approach = (current: number, target: number, maxDelta: number) =>
  current + Math.max(-maxDelta, Math.min(maxDelta, target - current));
export const stoppingSpeed = (brake: number, distance: number, endSpeed = 0) =>
  Math.sqrt(endSpeed ** 2 + 2 * brake * Math.max(0, distance));

export function groundTurnSpeed(
  speed: number,
  dx: number,
  dz: number,
  nextX: number,
  nextZ: number,
) {
  const length = Math.hypot(nextX, nextZ);
  const angle = Math.atan2(
    Math.abs(dx * nextZ - dz * nextX),
    dx * nextX + dz * nextZ,
  );
  if (!length || !angle) return speed;
  // Approximate a fillet at the traced corner, with a lateral limit of 0.25 g.
  const radius = Math.min(28, length) / Math.tan(angle / 2);
  return Math.min(speed, Math.sqrt(2.45 * radius));
}
function followGround(
  p: MotionState,
  dt: number,
  v: number,
  {
    stopping = false,
    push = false,
    cornering = false,
    trafficDistance = Infinity,
    stopDistance = Infinity,
  }: GroundControls = {},
) {
  const target = p.route[0];
  if (!target) {
    p.groundSpeed = 0;
    return true;
  }
  const [x, z] = target,
    dx = x - p.x,
    dz = z - p.z,
    d = Math.hypot(dx, dz);
  const ahead = trafficDistance < 37 + p.groundSpeed ** 2 / (2 * p.perf.brake);
  const last = p.route.length === 1,
    turnSpeed =
      cornering && !last
        ? groundTurnSpeed(v, dx, dz, p.route[1][0] - x, p.route[1][1] - z)
        : v,
    limit = Math.min(
      v,
      stoppingSpeed(p.perf.brake, Math.min(last ? d : Infinity, stopDistance)),
      stoppingSpeed(p.perf.brake, d, turnSpeed),
    );
  const next = approach(
    p.groundSpeed,
    stopping || ahead ? 0 : limit,
    (stopping || ahead || p.groundSpeed > limit ? p.perf.brake : 1.65) * dt,
  );
  let move = Math.min(((p.groundSpeed + next) * dt) / 2, stopDistance);
  p.groundSpeed = next;
  if (ahead) move = Math.min(move, Math.max(0, trafficDistance - 30));
  if (d > 0.01 && move > 0)
    p.heading = Math.atan2(dz, dx) + (push ? Math.PI : 0);
  if (move >= d - 0.015 && (move > 0 || d < 0.02)) {
    p.x = x;
    p.z = z;
    p.route.shift();
    if (last) p.groundSpeed = 0;
  } else if (d > 0.01) {
    p.x += (dx / d) * move;
    p.z += (dz / d) * move;
  }
  return !p.route.length;
}

function rollout(
  p: MotionState,
  { speed, acceleration = 0, waypoint, waypointSpeed }: RolloutControl,
  dt: number,
): MotionResult {
  const oldSpeed = p.spd;
  const rate = speed > oldSpeed ? acceleration : -p.perf.brake;
  const timeToTarget = Math.abs((speed - oldSpeed) / rate);
  const acceleratingFor = Math.min(dt, timeToTarget);
  const next = timeToTarget <= dt ? speed : oldSpeed + rate * dt;
  const changingDistance = ((oldSpeed + next) * acceleratingFor) / 2;
  const distance = changingDistance + next * (dt - acceleratingFor);
  p.y = 0;
  if (waypoint != null && waypoint <= p.x && p.x - distance <= waypoint) {
    const toWaypoint = p.x - waypoint;
    const atWaypoint =
      toWaypoint < changingDistance
        ? Math.sqrt(Math.max(0, oldSpeed ** 2 + 2 * rate * toWaypoint))
        : next;
    if (waypointSpeed !== undefined && atWaypoint <= waypointSpeed) {
      p.x = waypoint;
      p.spd = atWaypoint;
      return { reachedWaypoint: true };
    }
  }
  p.spd = Math.max(0, next);
  p.x -= distance;
  return {};
}

export function advanceAircraft(
  p: MotionState,
  control: MotionControl | null,
  dt: number,
): MotionResult {
  if (!control) return {};
  const oldX = p.x,
    oldSpeed = p.spd;
  const mode = control.mode;
  switch (mode) {
    case 'ground':
      return { routeDone: followGround(p, dt, control.speed, control) };
    case 'rollout':
      return rollout(p, control, dt);
    case 'glideslope':
      if (control.speed != null)
        p.spd = approach(oldSpeed, control.speed, control.acceleration * dt);
      p.x -= ((oldSpeed + p.spd) * dt) / 2;
      p.y = Math.max(0, (p.x - control.threshold) * control.slope);
      break;
    case 'straight':
      p.spd = approach(p.spd, control.speed, control.acceleration * dt);
      p.x -= p.spd * dt;
      p.y += control.climb * dt;
      break;
    case 'accelerate':
      p.spd = approach(p.spd, control.speed, control.acceleration * dt);
      p.x -= p.spd * dt;
      if (p.spd >= control.climbAbove) p.y += control.climb * dt;
      break;
    case 'brake':
      p.spd = approach(oldSpeed, control.speed, control.rate * dt);
      p.x -= ((oldSpeed + p.spd) * dt) / 2;
      p.y = 0;
      // Stop at the waypoint only if it is reached within the turn speed limit.
      if (
        control.waypoint != null &&
        p.x <= control.waypoint &&
        p.spd <= control.waypointSpeed
      ) {
        p.x = control.waypoint;
        return { reachedWaypoint: true };
      }
      break;
    case 'arc':
      return { routeDone: arcRoute(p, control.time, control.threshold) };
    default:
      throw new Error('Unknown motion mode: ' + mode);
  }
  return { oldX };
}
function arcRoute(p: MotionState, t: number, finalX: number) {
  const a = p.rejoin;
  if (!a) throw new Error('Resequencing requires an initial position.');
  const x0 = a.x,
    x1 = 2690,
    r = 760,
    speed = 72;
  const turn = (Math.PI * r) / speed,
    straight = (x1 - x0) / speed;
  const time = t - a.t;
  let x, z, h;
  if (time < turn) {
    const phi = (time * speed) / r;
    x = x0 - r * Math.sin(phi);
    z = r * (1 - Math.cos(phi));
    h = Math.PI - phi;
  } else if (time < turn + straight) {
    x = x0 + speed * (time - turn);
    z = 2 * r;
    h = 0;
  } else {
    const phi = Math.min(Math.PI, ((time - turn - straight) * speed) / r);
    x = x1 + r * Math.sin(phi);
    z = r * (1 + Math.cos(phi));
    h = -phi;
  }
  const f = Math.min(1, time / (2 * turn + straight));
  p.x = x;
  p.z = z;
  p.heading = h;
  p.y = a.y + ((x1 - finalX) * 0.09 - a.y) * f;
  return f === 1;
}

export function resolveMotionTransitions(
  p: Pick<
    Motion,
    | 'heading'
    | 'spd'
    | 'groundSpeed'
    | 'alignRunway'
    | 'joinSpeed'
    | 'transferGroundSpeed'
    | 'stopMotion'
  >,
) {
  if (p.alignRunway) {
    p.heading = Math.PI;
    p.spd = 0;
    delete p.alignRunway;
  }
  if (p.joinSpeed != null) {
    p.spd = p.joinSpeed;
    delete p.joinSpeed;
  }
  if (p.transferGroundSpeed) {
    p.groundSpeed = p.spd;
    delete p.transferGroundSpeed;
  }
  if (p.stopMotion) {
    p.spd = p.groundSpeed = 0;
    delete p.stopMotion;
  }
}
