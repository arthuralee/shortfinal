import { flightSample } from '../../flight-sample.ts';

interface Position {
  x: number;
  y: number;
  z: number;
}
interface Obstacle {
  height: number;
  footprint: readonly (readonly [number, number])[];
}

function obstructed(from: Position, to: Position, building: Obstacle) {
  if (Math.min(from.y, to.y) > building.height) return false;
  const dx = to.x - from.x,
    dz = to.z - from.z;
  const points = building.footprint;
  for (let i = 0; i < points.length; i++) {
    const [x, z] = points[i],
      [endX, endZ] = points[(i + 1) % points.length];
    const ex = endX - x,
      ez = endZ - z;
    const det = dx * ez - dz * ex;
    if (Math.abs(det) < 1e-6) continue;
    const t = ((x - from.x) * ez - (z - from.z) * ex) / det;
    const u = ((x - from.x) * dz - (z - from.z) * dx) / det;
    if (
      t > 0 &&
      t < 1 &&
      u >= 0 &&
      u <= 1 &&
      from.y + t * (to.y - from.y) < building.height
    )
      return true;
  }
  return false;
}

export function reception(
  tower: Position,
  plane: Position & { phase: string },
  buildings: readonly Obstacle[] = [],
) {
  const distance = Math.hypot(
    plane.x - tower.x,
    plane.y - tower.y,
    plane.z - tower.z,
  );
  const masked = buildings.some((building) =>
    obstructed(tower, plane, building),
  );
  const loss = Math.min(1, distance / 16000 + (masked ? 0.45 : 0));
  const power = ['goaround', 'airborne', 'rolling'].includes(plane.phase);
  return { loss, power };
}

export const neutralReceiver = {
  high: 520,
  low: 2580,
  chest: -3.5,
  presence: 5,
  ratio: 6.5,
  gain: 0.6,
  hiss: 0.041,
  squelch: 1,
  cabin: 0,
};

export function receiverSettings(
  id?: string,
  signal?: ReturnType<typeof reception>,
  variation = Math.random(),
) {
  if (!id) return neutralReceiver;
  const loss = signal?.loss ?? 0;
  const tone = flightSample(id, 'headset') * 2 - 1;
  const level = flightSample(id, 'micGain');
  const noise = flightSample(id, 'noise');
  const drift = variation - 0.5;
  return {
    high: 490 + tone * 120,
    low: 2690 + tone * 235 - loss * 170,
    chest: -3 - tone * 2,
    presence: 4.6 + tone * 1.3 - loss * 0.5,
    ratio: 5 + level * 3,
    gain: 0.55 + 0.1 * level - 0.04 * loss + 0.035 * drift,
    hiss: 0.024 + 0.016 * noise + 0.025 * loss + 0.009 * drift,
    squelch: 0.78 + 0.29 * noise + 0.2 * drift,
    cabin: signal?.power ? 0.033 : 0.009,
  };
}
