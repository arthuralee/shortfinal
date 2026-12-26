import { createTower } from '../simulation/tower.ts';
import {
  buildContinuous,
  buildAssignment,
  buildScheduleWindow,
  defineScenario,
  scheduleWindowId,
  type Scenario,
} from '../scenarios/scenario.ts';

export function loadShift(
  config: Scenario,
  window?: { start: number; minutes?: number } | { assignment: string },
) {
  const mission = !window
    ? defineScenario(config)
    : 'assignment' in window
      ? buildAssignment(config, window.assignment)
      : window.minutes === undefined
        ? buildContinuous(config, window.start)
        : buildScheduleWindow(
            config,
            window.start,
            window.minutes,
            scheduleWindowId(config.id, window.start, window.minutes),
          );
  return createTower(mission);
}
