import scenarioDefinitions from '#content/scenarios';
import { airports } from '../airports/catalog.ts';
import { register } from './scenario.ts';

for (const mission of scenarioDefinitions) {
  if (airports.get(mission.airport.code) !== mission.airport)
    throw new Error(`Scenario ${mission.id} uses an undiscovered airport`);
}

export const missions = register(scenarioDefinitions);
const defaults = scenarioDefinitions.filter((mission) => mission.default);
if (defaults.length > 1) throw new Error('More than one default scenario');
export const defaultMission = defaults[0] ?? scenarioDefinitions[0];
if (!defaultMission) throw new Error('No scenarios found');
