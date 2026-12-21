import { createTower } from '../simulation/tower.ts';
import {
  buildScheduleWindow,
  defineScenario,
  scheduleWindowId,
  type Scenario,
} from '../scenarios/scenario.ts';

export function loadShift(
  config: Scenario,
  window?: Scenario['scheduleWindow'],
) {
  const mission = window
    ? buildScheduleWindow(
        config,
        window.start,
        window.minutes,
        scheduleWindowId(config.id, window.start, window.minutes),
      )
    : defineScenario(config);
  return createTower(mission);
}
