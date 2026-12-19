import { missions } from './missions.ts';
import { createTower } from './tower.ts';

export function createSessions(registry = missions) {
  const towers = new Map<string, ReturnType<typeof createTower>>();
  return (id: string) => {
    const current = towers.get(id);
    if (current) return current;
    const mission = registry.get(id);
    if (!mission) throw new Error('Unknown scenario ' + id);
    const tower = createTower(mission);
    towers.set(id, tower);
    return tower;
  };
}
export const session = createSessions();
