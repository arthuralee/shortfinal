import type { RadioMission } from '../../scenarios/radio.ts';
import type { Aircraft } from '../../simulation/types.ts';
import { aircraftOrder } from '../../simulation/movement/snapshot.ts';
import { runwayId, runwayLexeme } from './runways.ts';

export function mayReportIntersection(
  mission: RadioMission,
  id: string,
  trafficId: string,
) {
  const assigned = mission.assignments.get(id);
  const other = mission.assignments.get(trafficId);
  return !!(
    assigned &&
    other &&
    mission.fleet[id].arrival &&
    !mission.fleet[trafficId].arrival &&
    mission.runwayIntersections.get(assigned)?.includes(other)
  );
}

export function linedTraffic(
  mission: RadioMission,
  arrival: Aircraft,
  planes: Record<string, Aircraft>,
) {
  if (!arrival.arrival || arrival.phase !== 'final') return [];
  return Object.values(planes)
    .filter(
      (p) =>
        p.controller === 'tower' &&
        p.phase === 'lined' &&
        p.clear === 'lineup' &&
        mayReportIntersection(mission, arrival.id, p.id),
    )
    .sort(aircraftOrder);
}

const holdingTraffic = new RegExp(
  '\\btraffic (?:is )?holding (?:in position )?on (?:the )?(?:intersecting runway\\b|runways? ' +
    runwayLexeme +
    ')',
);

// Keep the other aircraft's runway out of the landing clearance. Only a
// separate leading or trailing advisory may name an intersecting runway.
export function separateIntersectionReport(
  words: string,
  mission: RadioMission,
  arrival: Aircraft,
  planes: Record<string, Aircraft>,
) {
  const match = holdingTraffic.exec(words);
  if (!match) return words;
  if (match.index && match.index + match[0].length !== words.length) return;
  const runway = match[1] && runwayId(match);
  const group = !match[2] && match[0].includes('runways ');
  if (
    !linedTraffic(mission, arrival, planes).some(
      (p) => !runway || (group ? p.rwy.slice(0, 2) : p.rwy) === runway,
    )
  )
    return;
  return words.replace(holdingTraffic, '').trim();
}
