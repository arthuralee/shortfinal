import { missions } from './missions.ts';
import { createTower } from './tower.ts';

export function createSessions(registry = missions) {
  const towers = new Map(
    [...registry].map(([id, mission]) => [id, createTower(mission)]),
  );
  return (id: string) => {
    const tower = towers.get(id);
    if (!tower) throw new Error('Unknown scenario ' + id);
    return tower;
  };
}
export const session = createSessions();
