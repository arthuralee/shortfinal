import type { MenuEntry } from '../menu.ts';
import { menuEntry, scenarioData, timetable } from '../compile-menu.ts';
import { missions } from '../../scenarios/missions.ts';
import scenery from './scenery.ts';
const entries: MenuEntry[] = [...missions.values()].map((m) => {
  const scene = scenery.find((s) => s.airport === m.airport);
  return {
    ...menuEntry(m),
    timing: m.recordedSchedule ? async () => timetable(m) : undefined,
    load: async () => ({ ...scenarioData(m), airport: m.airport }),
    scenery: scene ? async () => scene : undefined,
  };
});
export default entries;
