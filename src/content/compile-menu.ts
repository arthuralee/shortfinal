import type { MenuEntry, Minute, Timetable } from './menu.ts';
import {
  buildScheduleWindow,
  type Mission,
  type Scenario,
} from '../scenarios/scenario.ts';

export function menuEntry(
  m: Mission,
): Omit<MenuEntry, 'load' | 'timing' | 'scenery'> {
  const {
    id,
    title,
    brief,
    objective,
    intro,
    duration,
    guide,
    scheduleWindow,
  } = m;
  const { code, name, city, frequency, menuImage } = m.airport;
  return {
    id,
    title,
    brief,
    objective,
    intro,
    duration,
    guide,
    scheduleWindow,
    fixedWeather: !!m.weatherReports,
    default: m.default,
    airport: { code, name, city, frequency, menuImage },
    flights: m.recordedSchedule?.flights.length ?? m.seeds.length,
  };
}
export function timetable(m: Mission): Timetable {
  const { flights, timeZoneLabel, presets } = m.recordedSchedule!;
  const bins = new Map<number, Minute>();
  for (const flight of flights) {
    const minute = Math.floor(flight.second / 60);
    const bin = bins.get(minute) ?? [minute, 0, null];
    bin[1]++;
    if (flight.arrival) bin[2] = Math.min(bin[2] ?? Infinity, flight.due);
    bins.set(minute, bin);
  }
  return {
    timeZoneLabel,
    presets,
    assignments: m.recordedSchedule?.assignments,
    minutes: [...bins.values()].sort((a, b) => a[0] - b[0]),
    openings: presets.map(
      (p) => buildScheduleWindow(m, p.start, p.minutes).start,
    ),
  };
}

// Source imports normalize recorded times, gates and equipment at build time.
// A browser only reconstructs geometry and assignments for its chosen window.
export function scenarioData(m: Mission): Omit<Scenario, 'airport'> {
  const {
    airport,
    seeds,
    fleet,
    assignments,
    groundRoutes,
    airframes,
    arrivalCrossings,
    ...config
  } = m;
  const traffic = m.recordedSchedule
    ? []
    : seeds.map(([id, rwy, due]) => ({ ...fleet[id]!, id, rwy, due }));
  return { ...config, traffic };
}
