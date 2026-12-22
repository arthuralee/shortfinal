import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Aircraft, Shift } from '../types.ts';

export const RUNWAY_CLEAR_HEIGHT = 17;

export function createRunwayOccupancy(
  geometry: ReturnType<typeof createAirportGeometry>,
) {
  const { onRunway, protectedArea, samePavement } = geometry;
  function physicallyOccupies(
    p: Pick<Aircraft, 'x' | 'y' | 'z' | 'phase'>,
    runway: string,
  ) {
    return (
      p.y <= RUNWAY_CLEAR_HEIGHT &&
      !['final', 'goaround'].includes(p.phase) &&
      onRunway(protectedArea(runway), [p.x, p.z])
    );
  }
  function reserves(p: Aircraft, runway: string) {
    if (p.crossingRunway && samePavement(p.crossingRunway, runway)) return true;
    return (
      samePavement(p.rwy, runway) &&
      ['turning', 'lined', 'rolling', 'runwaystop'].includes(p.phase)
    );
  }
  const reservation = (p: Aircraft, runway: string) =>
    reserves(p, runway) || physicallyOccupies(p, runway);
  const occupied = (s: Shift, rwy: string) =>
    Object.values(s.planes).some((p) => reservation(p, rwy));

  return { physicallyOccupies, reservation, occupied };
}
