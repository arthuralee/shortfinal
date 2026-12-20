import type { Airport } from '../airports/types.ts';
import type { Point } from '../simulation/types.ts';

function reciprocal(runway: string) {
  const heading = ((Number(runway.slice(0, 2)) + 17) % 36) + 1;
  const side = { L: 'R', R: 'L', C: 'C' }[runway[2]] ?? '';
  return String(heading).padStart(2, '0') + side;
}

export function runwayDiagram(airport: Airport) {
  const directions = Object.entries(airport.directions);
  return Object.entries(airport.pavements).map(
    ([id, { start: a, end: b, width = 45 }]) => {
      const toward = (reverse: boolean) =>
        directions.find(
          ([, direction]) =>
            direction.pavement === id && !!direction.reverse === reverse,
        )?.[0];
      const forward = toward(false);
      const reverse = toward(true);
      const east = b[0] - a[0];
      const south = b[1] - a[1];
      const side = width / (2 * Math.hypot(east, south));
      const dx = -south * side;
      const dz = east * side;
      const outline: Point[] = [
        [a[0] + dx, a[1] + dz],
        [b[0] + dx, b[1] + dz],
        [b[0] - dx, b[1] - dz],
        [a[0] - dx, a[1] - dz],
      ];
      return {
        a,
        b,
        outline,
        left: reverse ?? (forward ? reciprocal(forward) : ''),
        right: forward ?? (reverse ? reciprocal(reverse) : ''),
      };
    },
  );
}
