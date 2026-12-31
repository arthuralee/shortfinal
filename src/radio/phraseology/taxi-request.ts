import type { RadioMission } from '../../scenarios/radio.ts';
import { spokenTaxiway } from './radio-performance.ts';
import { positionTaxiways } from './pilot-conversation.ts';
import { spokenRunway } from './runways.ts';

export const groundRouteTaxiways = (route: string) => route.split(/ via | /);

export function spokenGroundRoute(route: string) {
  return groundRouteTaxiways(route).map(spokenTaxiway).join(' ');
}

export function taxiDestination(
  mission: RadioMission,
  id: string,
  assigned: string,
  route?: string,
) {
  const target = mission.fleet[id].arrival
    ? (mission.airport.arrivalTaxiTarget ?? 'parking')
    : 'runway ' + spokenRunway(assigned);
  return route ? target + ' via ' + spokenGroundRoute(route) : target;
}

export function taxiPosition(
  mission: RadioMission,
  id: string,
  runway: string,
  position: unknown,
) {
  if (
    !position ||
    typeof position !== 'object' ||
    Object.keys(position).length !== 1 ||
    !('taxiway' in position)
  )
    return;
  const { taxiway } = position;
  if (typeof taxiway !== 'string' || !/^[A-Z][A-Z0-9]{0,2}$/.test(taxiway))
    return;
  const permitted = mission.fleet[id].arrival
    ? Object.hasOwn(
        mission.airport.directions[runway]?.routes?.exits ?? {},
        taxiway,
      )
    : positionTaxiways(mission, id, runway).has(taxiway);
  if (permitted) return { taxiway };
}

export function taxiRequest(
  mission: RadioMission,
  id: string,
  assigned: string,
  callsign: string,
  route?: string,
  position?: { taxiway: string },
) {
  if (
    route !== undefined &&
    !mission.groundRadio?.get(id)?.routes.includes(route)
  )
    return;
  const target =
    mission.fleet[id].arrival || route !== undefined
      ? ' to ' + taxiDestination(mission, id, assigned, route)
      : '';
  const where = position
    ? (mission.fleet[id].arrival ? 'off ' : 'on ') +
      spokenTaxiway(position.taxiway) +
      ', '
    : '';
  return `${mission.airport.city} Ground, ${callsign}, ${where}request taxi${target}.`;
}
