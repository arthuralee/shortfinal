import type { Conditions } from '../environment/conditions.ts';
import type { Aircraft } from '../simulation/types.ts';

const radians = Math.PI / 180;

function smoothstep(start: number, end: number, value: number) {
  const t = Math.min(1, Math.max(0, (value - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

function flightSeed(id: string) {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++)
    hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  return (hash ^ (hash >>> 13)) >>> 0;
}

function aircraftShadow(y: number, conditions: Conditions) {
  const [sunX, sunY, sunZ] = conditions.sun;
  const sunStrength =
    smoothstep(0.015, 0.11, sunY) *
    conditions.daylight *
    (1 - 0.85 * conditions.cloud);
  const projection = (y + 2) / Math.max(0.035, sunY);
  const shadowX = -sunX * projection;
  const shadowZ = -sunZ * projection;
  const castShadow =
    0.64 *
    sunStrength *
    (1 - smoothstep(12, 150, y)) *
    (1 - smoothstep(160, 420, Math.hypot(shadowX, shadowZ)));
  const contactShadow = 0.28 * (1 - sunStrength) * (1 - smoothstep(0, 13, y));
  const shadowOpacity = castShadow + contactShadow;
  const castWeight = shadowOpacity > 0 ? castShadow / shadowOpacity : 0;
  return {
    shadowX: shadowX * castWeight,
    shadowZ: shadowZ * castWeight,
    shadowOpacity,
  };
}

export function aircraftMotion(
  p: Aircraft,
  time: number,
  conditions: Conditions,
  runwayThreshold: number,
) {
  const { phase, spd, y } = p;
  const { approach, climb, rotation } = p.motion.perf;
  const onFinal = phase === 'final';
  const rolling = phase === 'rolling';
  const climbing = phase === 'airborne' || phase === 'departed';
  const goAround = phase === 'goaround' || (climbing && p.missedApproach);
  const takingOff = !p.arrival && (rolling || climbing);
  const climbPitch = Math.atan2(climb, Math.max(spd, rotation)) + 3 * radians;
  let pitch = 0;
  let bank = 0;

  if (onFinal) {
    pitch = (2 + 4 * (1 - smoothstep(0, 14, y))) * radians;
    // World north is -Z. Smaller bank near contact keeps the wingtips clear.
    const from = conditions.windDirection * radians;
    const crosswind = -Math.cos(from - p.heading) * conditions.windSpeed;
    const slipWindow = smoothstep(0, 3, y) * (1 - smoothstep(8, 24, y));
    bank = Math.max(-4, Math.min(4, crosswind * 0.24)) * slipWindow * radians;
  } else if (rolling && p.arrival) {
    // Braking can start well after touchdown, so lower the nose by distance even while coasting.
    pitch =
      6 *
      radians *
      (1 - smoothstep(0, approach * 2.8, runwayThreshold - p.motion.x));
  } else if (goAround) {
    const climbProgress = smoothstep(approach, approach + 7, spd);
    pitch = 2 * radians + (climbPitch - 2 * radians) * climbProgress;
  } else if (takingOff) {
    const rotationProgress = smoothstep(rotation - 4, rotation + 6, spd);
    pitch =
      (13 * radians + (climbPitch - 13 * radians) * smoothstep(14, 85, y)) *
      rotationProgress;
  }

  const landing =
    onFinal || rolling || phase === 'goaround' || (climbing && y < 460);
  const strobesEnabled = landing || phase === 'lined' || climbing;
  const seed = flightSeed(p.id);
  const beaconPeriod = 1.06 + ((seed >>> 16) & 255) / 850;
  const strobePeriod = 0.94 + ((seed >>> 24) & 255) / 1500;
  const beacon =
    phase !== 'gate' &&
    phase !== 'parked' &&
    (time + (seed & 1023) / 1024) % beaconPeriod < 0.17;
  const strobe =
    strobesEnabled &&
    (time + ((seed >>> 10) & 1023) / 1024) % strobePeriod < 0.095;
  const lightScale =
    1 + 0.9 * (1 - conditions.daylight) + 0.24 * conditions.cloud;

  return {
    pitch,
    bank,
    beacon,
    strobe,
    landing,
    lightScale,
    ...aircraftShadow(y, conditions),
  };
}
