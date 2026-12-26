import type { RadioMission } from '../../scenarios/radio.ts';
import { spokenTaxiway } from './radio-performance.ts';

export function authorizedDepartureEntry(
  mission: RadioMission,
  id: string,
  runway: string | undefined,
  entry: string,
) {
  const permission = mission.groundRadio?.get(id);
  return (
    !!runway &&
    runway === mission.assignments.get(id) &&
    !mission.fleet[id]?.arrival &&
    !!permission?.defaultEntry &&
    permission.defaultEntry !== entry &&
    permission.routes.some((route) => route.split(' ').at(-1) === entry)
  );
}

export const includesDepartureEntry = (key: string) =>
  [
    'checksComplete',
    'departureCheckIn',
    'lineup',
    'takeoff',
    'immediateTakeoff',
    'minimumDelayTakeoff',
    'minimumDelayLineup',
  ].includes(key);

export function departureEntryQualifier(entry?: string) {
  return entry ? ' at ' + spokenTaxiway(entry) : '';
}

export function activeDepartureEntry(
  p: { id: string; departureEntry?: string },
  mission: RadioMission,
  key: string,
  runway: string,
) {
  const entry = p.departureEntry;
  if (
    entry &&
    includesDepartureEntry(key) &&
    authorizedDepartureEntry(mission, p.id, runway, entry)
  )
    return entry;
}
