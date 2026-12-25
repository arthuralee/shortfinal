import type { Motion } from '../types.ts';

export const GLIDESLOPE = 0.052;
export const SURFACE_SPACING = 80;
export const MIN_SEPARATION = 45;
export const GATE_WAIT = 4;
export const PUSHBACK_SPEED = 4;
export const PARKING_SPEED = 4;
type GroundControls = {
  stopping?: boolean;
  push?: boolean;
  cornering?: boolean;
  endSpeed?: number;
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
    };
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
  p: Motion,
  dt: number,
  v: number,
  {
    stopping = false,
    push = false,
    cornering = false,
    endSpeed = 0,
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
      stoppingSpeed(p.perf.brake, stopDistance),
      last ? stoppingSpeed(p.perf.brake, d, endSpeed) : Infinity,
      stoppingSpeed(p.perf.brake, d, turnSpeed),
    );
  const targetSpeed = stopping || ahead ? 0 : limit;
  const next = approach(
    p.groundSpeed,
    targetSpeed,
    (p.groundSpeed > targetSpeed ? p.perf.brake : 1.65) * dt,
  );
  const available = Math.min(
    stopDistance,
    ahead ? Math.max(0, trafficDistance - 30) : Infinity,
  );
  const move = Math.min(((p.groundSpeed + next) * dt) / 2, available);
  p.groundSpeed = move >= available ? 0 : next;
  if (d > 0.01 && move > 0)
    p.heading = Math.atan2(dz, dx) + (push ? Math.PI : 0);
  if (d <= available && move >= d - 0.015 && (move > 0 || d < 0.02)) {
    p.x = x;
    p.z = z;
    p.route.shift();
    if (last && !endSpeed) p.groundSpeed = 0;
  } else if (d > 0.01) {
    p.x += (dx / d) * move;
    p.z += (dz / d) * move;
  }
  return !p.route.length;
}

function rollout(
  p: Motion,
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
  p: Motion,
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
      // Accumulated roundoff must not split simultaneous touchdowns across ticks.
      if (Math.abs(p.x - control.threshold) < 1e-7) p.x = control.threshold;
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
    default:
      throw new Error('Unknown motion mode: ' + mode);
  }
  return { oldX };
}
