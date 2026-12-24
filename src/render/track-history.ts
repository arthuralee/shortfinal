import { hasLivePosition } from '../simulation/movement/snapshot.ts';
import type { Point, Shift } from '../simulation/types.ts';
import { isSurfaceTarget } from './surface-radar.ts';

const interval = 4;
const samples = 5;

export type TrackScan = { time: number; positions: Map<string, Point> };

// Store observed world positions, so switching tabs, panning or changing
// range can never move a previous return relative to the field.
export function createTrackHistory() {
  const scans: TrackScan[] = [];
  let shift: Shift | undefined;
  return (state: Shift): readonly TrackScan[] => {
    const now = state.t;
    if (state !== shift || now < (scans[0]?.time ?? -Infinity)) {
      scans.length = 0;
      shift = state;
    }
    if (scans.length && now - scans[0].time < interval) return scans;
    while (
      scans.length &&
      now - scans[scans.length - 1].time >= samples * interval
    )
      scans.pop();
    const positions = new Map<string, Point>();
    for (const plane of Object.values(state.planes)) {
      if (hasLivePosition(plane) && !isSurfaceTarget(plane))
        positions.set(plane.id, [plane.x, plane.z]);
    }
    scans.unshift({ time: now, positions });
    return scans;
  };
}
