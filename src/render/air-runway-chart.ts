import { createAirportGeometry } from '../airports/geometry.ts';
import type { Airport } from '../airports/types.ts';
import type { Point } from '../simulation/types.ts';
import { METRES_PER_NM } from './radar-style.ts';
import { runwayDiagram } from './runway-diagram.ts';
import type { RadarView } from './scenery.ts';

const approachLengthNm = 20;
const approachMarkIntervalNm = 2;

export function createAirRunwayChart(airport: Airport) {
  const geometry = createAirportGeometry(airport);
  const runways = runwayDiagram(airport);
  const approaches = Object.entries(airport.directions).flatMap(
    ([name, { routes }]) => {
      if (routes?.exits && Object.keys(routes.exits).length === 0) return [];
      const lane = geometry.lane(name);
      const at = (metres: number, side = 0) =>
        geometry.localToWorld(lane, [lane.threshold + metres, side]);
      return [{ start: at(lane.len - lane.threshold), at }];
    },
  );

  return ({ g, sx, sz, edge, secondary }: RadarView) => {
    const moveTo = ([x, z]: Point) => g.moveTo(sx(x), sz(z));
    const lineTo = ([x, z]: Point) => g.lineTo(sx(x), sz(z));
    g.save();
    g.strokeStyle = secondary;
    g.lineWidth = 0.9;
    g.setLineDash([5, 4]);
    g.beginPath();
    for (const { start, at } of approaches) {
      moveTo(start);
      lineTo(at(approachLengthNm * METRES_PER_NM));
    }
    g.stroke();
    g.setLineDash([]);
    const metresPerPixel = 1 / (sx(1) - sx(0));
    g.beginPath();
    for (const { at } of approaches) {
      for (
        let nm = approachMarkIntervalNm;
        nm < approachLengthNm;
        nm += approachMarkIntervalNm
      ) {
        const distance = nm * METRES_PER_NM;
        moveTo(at(distance, -2.5 * metresPerPixel));
        lineTo(at(distance, 2.5 * metresPerPixel));
      }
    }
    g.stroke();

    g.strokeStyle = edge;
    g.lineWidth = 1.3;
    g.beginPath();
    for (const { a, b } of runways) {
      moveTo(a);
      lineTo(b);
    }
    g.stroke();
    g.restore();
  };
}
