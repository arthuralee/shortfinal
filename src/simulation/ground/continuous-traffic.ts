import type { Mission } from '../../scenarios/scenario.ts';
import { changeDay } from '../../scenarios/occurrences.ts';
import type { FlightStrip, Shift, TrafficSeed } from '../types.ts';
import { hasLivePosition } from '../movement/snapshot.ts';

const day = 86400;
const horizon = 3600;

export function refreshTraffic(
  s: Shift,
  mission: Mission,
  strip: (...seed: TrafficSeed) => FlightStrip,
) {
  const live = s.continuous;
  if (!live || s.t < live.refresh) return;
  const date = Math.floor((s.clockStart + s.t) / day);
  s.scheduleDate = new Date(Date.parse(mission.date) + date * day * 1000)
    .toISOString()
    .slice(0, 10);
  live.refresh = Math.min((date + 1) * day - s.clockStart, s.t + 30);
  if (s.events.length > 512)
    live.offset += s.events.splice(0, s.events.length - 512).length;
  const queued = new Set(s.queue.map(([id]) => id));
  for (const p of Object.values(s.planes)) {
    if (!hasLivePosition(p) && !queued.has(p.id)) delete s.planes[p.id];
  }
  s.schedule = s.schedule.filter(({ id }) => s.planes[id] || queued.has(id));
  const { seeds } = mission;
  const upcoming: TrafficSeed[] = [];
  while (seeds.length) {
    const [key, rwy, first] = seeds[live.cursor % seeds.length]!;
    const cycle = Math.floor(live.cursor / seeds.length);
    const due = cycle * day + first;
    if (due > s.t + horizon) break;
    const index = cycle + mission.firstDays![live.cursor % seeds.length]!;
    const id = changeDay(key, index);
    const seed: TrafficSeed = [id, rwy, due];
    const row = strip(...seed);

    upcoming.push(seed);
    s.schedule.push(row);
    live.cursor++;
  }
  if (upcoming.length) s.queue = [...s.queue, ...upcoming];
  s.total = live.cursor;
}
