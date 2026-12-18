import { sfo } from '../game/sfo-config.ts';
import { drawSfoField, drawSfoRadar } from './sfo-scenery.ts';
import type { Airport } from '../game/scenario.ts';
const scenery = new Map([
  [
    sfo.code,
    {
      field: drawSfoField,
      radar: drawSfoRadar,
      world: async (
        ...args: Parameters<typeof import('./sfo-world-3d.ts').buildSfoWorld>
      ) => (await import('./sfo-world-3d.ts')).buildSfoWorld(...args),
    },
  ],
]);

export function sceneryFor(airport?: Airport) {
  if (!airport) return;
  const custom = scenery.get(airport.code);
  if (custom) return custom;
  // A new site can use the diagram and traffic without a bespoke 3D scene.
  const runways = Object.values(airport.pavements);
  return {
    world: null,
    field({ L }) {
      for (const {
        start: [a, b],
        end: [x, z],
      } of runways)
        L(
          [
            [a, 0, b],
            [x, 0, z],
          ],
          '#7b8289',
          12,
        );
    },
    radar({ g, sx, sz, edge }) {
      g.strokeStyle = edge;
      for (const {
        start: [a, b],
        end: [x, z],
      } of runways) {
        g.beginPath();
        g.moveTo(sx(a), sz(b));
        g.lineTo(sx(x), sz(z));
        g.stroke();
      }
    },
  };
}
