import { missions } from './missions.ts';
import { createTower } from './tower.ts';
import { resolveScenario } from './scenario.ts';

export function createSessions(registry = missions) {
  const towers = new Map<string, ReturnType<typeof createTower>>();
  let windowTower: ReturnType<typeof createTower> | undefined;
  return (id: string) => {
    const current =
      windowTower?.mission.id === id ? windowTower : towers.get(id);
    if (current) return current;
    const mission = resolveScenario(registry, id);
    if (!mission) throw new Error('Unknown scenario ' + id);
    const tower = createTower(mission);
    if (registry.has(id)) towers.set(id, tower);
    else windowTower = tower;
    return tower;
  };
}
export const session = createSessions();
