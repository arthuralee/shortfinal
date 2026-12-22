import type { Aircraft, Shift } from '../simulation/types.ts';

export interface WeatherSound {
  rain: number;
  windSpeed: number;
}

export interface Listener {
  x: number;
  y: number;
  z: number;
}

export interface EngineSound {
  id: string;
  pan: number;
  gain: number;
  cutoff: number;
  pitch: number;
  tone: number;
  noise: number;
}

export const MAX_AIRCRAFT_VOICES = 5;

const engineTone = {
  turboprop: { base: 73, range: 32, tone: 0.37 },
  regional: { base: 82, range: 123, tone: 0.16 },
  narrowbody: { base: 63, range: 119, tone: 0.15 },
  widebody: { base: 52, range: 95, tone: 0.17 },
  super: { base: 45, range: 87, tone: 0.18 },
};

function unit(value: number) {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

function enginePower(aircraft: Aircraft) {
  const { phase, arrival, spd, groundSpeed, y } = aircraft;
  const perf = aircraft.motion.perf;
  switch (phase) {
    case 'gate':
    case 'parked':
      return 0;
    case 'rolling':
      return arrival
        ? 0.27 + 0.58 * reverseThrust(aircraft)
        : 0.73 + 0.27 * unit(spd / perf.rotation);
    case 'airborne':
    case 'departed':
      return y > 0 ? 0.59 + 0.27 * Math.exp(-y / 480) : 0;
    case 'goaround':
      return 0.96;
    case 'final':
      return 0.44;
    case 'pushing':
      return 0.09;
    default:
      return 0.13 + 0.17 * unit(groundSpeed / perf.taxi);
  }
}

function reverseThrust(aircraft: Aircraft) {
  const { approach, exitSpeed } = aircraft.motion.perf;
  return aircraft.arrival && aircraft.phase === 'rolling'
    ? unit((aircraft.spd - exitSpeed * 1.6) / (approach * 0.72))
    : 0;
}

export function engineSound(
  aircraft: Aircraft,
  listener: Listener,
  heading: number,
): EngineSound | undefined {
  const power = enginePower(aircraft);
  if (power === 0) return;

  const x = aircraft.x - listener.x;
  const z = aircraft.z - listener.z;
  const horizontal = Math.hypot(x, z);
  const distance = Math.hypot(horizontal, aircraft.y - listener.y);
  const attenuation = 1 / (1 + (distance / 850) ** 1.55);
  const reverse = reverseThrust(aircraft);
  const gain = (power * power * 0.26 + 0.01) * attenuation;
  if (gain < 0.003) return;

  const profile = engineTone[aircraft.motion.perf.profile];
  const velocity = Math.max(aircraft.groundSpeed, aircraft.spd);
  const away =
    (velocity *
      (Math.cos(aircraft.heading) * x + Math.sin(aircraft.heading) * z)) /
    Math.max(1, distance);
  const doppler = 343 / (343 + Math.max(-75, Math.min(75, away)));

  return {
    id: aircraft.id,
    pan:
      (0.83 * (Math.cos(heading) * x + Math.sin(heading) * z)) /
      Math.max(100, horizontal),
    gain,
    cutoff: 135 + (390 + 1250 * power) * attenuation,
    pitch: (profile.base + profile.range * (power - 0.46 * reverse)) * doppler,
    tone: profile.tone * (1 - 0.62 * reverse),
    noise: 0.66 + 0.3 * power + 0.44 * reverse,
  };
}

export function audibleAircraft(
  state: Shift,
  listener: Listener,
  heading: number,
  playing: ReadonlySet<string>,
) {
  const audible: EngineSound[] = [];
  for (const aircraft of Object.values(state.planes)) {
    const sound = engineSound(aircraft, listener, heading);
    if (sound) audible.push(sound);
  }
  // Retain voices near the cutoff when a neighboring aircraft is similarly loud.
  const priority = (sound: EngineSound) =>
    sound.gain * (playing.has(sound.id) ? 1.25 : 1);
  return audible
    .sort((a, b) => priority(b) - priority(a))
    .slice(0, MAX_AIRCRAFT_VOICES);
}

export function weatherGains({ rain, windSpeed }: WeatherSound) {
  return {
    rain: 0.082 * unit(rain) ** 1.2,
    wind: 0.013 + 0.083 * unit(windSpeed / 36) ** 1.45,
  };
}
