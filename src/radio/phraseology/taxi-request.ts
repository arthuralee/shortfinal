import type { RadioMission } from '../../scenarios/radio.ts';
import { sayCall, spokenTaxiway } from './radio-performance.ts';
import { positionTaxiways } from './pilot-conversation.ts';
import { spokenRunway } from './runways.ts';
import { briefRunway, prefersBriefCalls } from './variations.ts';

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

export function taxiInstruction(
  mission: RadioMission,
  id: string,
  assigned: string,
  destination: string | undefined,
  pilot: boolean,
  holdRunway?: string,
) {
  if (
    pilot &&
    !holdRunway &&
    !mission.fleet[id].arrival &&
    destination &&
    prefersBriefCalls(id)
  ) {
    const route = spokenGroundRoute(destination);
    return `Via ${route} for runway ${briefRunway(spokenRunway(assigned))}`;
  }
  return (
    (pilot ? 'Taxi to ' : 'taxi to ') +
    taxiDestination(mission, id, assigned, destination) +
    (holdRunway ? ', hold short of runway ' + spokenRunway(holdRunway) : '')
  );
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

function waitingReport(
  mission: RadioMission,
  id: string,
  callsign: string,
  destination?: string,
) {
  if (
    !destination ||
    destination === id ||
    !mission.assignments.has(destination)
  )
    return;
  return (
    callsign +
    ', still holding for ' +
    sayCall(mission.fleet[destination].callsign) +
    '.'
  );
}

export function taxiCheckIn(
  mission: RadioMission,
  id: string,
  radio: string,
  assigned: string,
  callsign: string,
  destination?: string,
  position?: { taxiway: string },
) {
  if (radio === 'groundWaiting')
    return waitingReport(mission, id, callsign, destination);
  if (radio === 'groundTaxiRequest')
    return taxiRequest(mission, id, assigned, callsign, destination, position);
  if (
    radio === 'groundWeights' &&
    destination === undefined &&
    mission.groundRadio?.get(id)?.pushback &&
    !mission.fleet[id].arrival
  )
    return (
      mission.airport.city +
      ' Ground, ' +
      callsign +
      ", waiting for final weights, we'll call ready for taxi."
    );
}
