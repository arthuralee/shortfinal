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
  '\\btraffic (?:(?:is|s) )?holding (?:in position )?(?:on )?(?:the )?(?:intersecting runway\\b|runways? ' +
    runwayLexeme +
    ')',
);

export const onFinal =
  '(?:on )?(?:(?:a )?(?:[0-9]{1,2}|ten|eleven|twelve)(?: and a half)? miles? |short )?final';
const finalTraffic = new RegExp(
  '\\btraffic (?:(?:is|s) )?' +
    onFinal +
    ' for (?:the )?intersecting runway\\b',
);

// Keep the other aircraft's runway out of the clearance. Only a
// separate leading or trailing advisory may name an intersecting runway.
export function separateIntersectionReport(
  words: string,
  mission: RadioMission,
  plane: Aircraft,
  planes: Record<string, Aircraft>,
) {
  const final = finalTraffic.exec(words);
  if (final) {
    if (final.index && final.index + final[0].length !== words.length) return;
    if (
      !Object.values(planes).some(
        (p) =>
          p.controller === 'tower' &&
          p.phase === 'final' &&
          mayReportIntersection(mission, p.id, plane.id),
      )
    )
      return;
    return words.replace(finalTraffic, '').trim();
  }
  const match = holdingTraffic.exec(words);
  if (!match) return words;
  if (match.index && match.index + match[0].length !== words.length) return;
  const runway = match[1] && runwayId(match);
  // "Runway one" may describe the parallel pair only if there is no
  // separate unsuffixed runway. An explicit left/right is always binding.
  const group =
    runway && !match[2] && !Object.hasOwn(mission.airport.directions, runway);
  if (
    !linedTraffic(mission, plane, planes).some(
      (p) => !runway || (group ? p.rwy.slice(0, 2) : p.rwy) === runway,
    )
  )
    return;
  return words.replace(holdingTraffic, '').trim();
}

export function validIntersectionAction(plane: Aircraft, action?: string) {
  return plane.arrival
    ? action === 'land'
    : action === 'lineup' || action === 'takeoff';
}
