import type { CommandPace } from '../../simulation/types.ts';
import type { groundActions } from '../../simulation/ground/dispatch.ts';
import type { GroundRadioPermission } from '../../scenarios/ground-radio.ts';
import type { RadioMission } from '../../scenarios/radio.ts';
import { sayCall, spokenTaxiway } from './radio-performance.ts';
import { spokenRunway } from './runways.ts';
import { firstTaxiCrossing } from './taxi-match.ts';

import {
  spokenGroundRoute,
  taxiInstruction,
  taxiRequest,
  taxiPosition,
} from './taxi-request.ts';
export { spokenGroundRoute } from './taxi-request.ts';

export { groundRoutePattern, matchGroundRoute } from './taxi-match.ts';

const instructions = {
  taxi: 'groundTaxi',
  taxiAfter: 'groundTaxiAfter',
  reviseTaxi: 'groundReviseTaxi',
  holdShortTaxiway: 'groundHoldShortTaxiway',
  giveWay: 'groundGiveWay',
  follow: 'groundFollow',
  disregardGround: 'groundDisregard',
  holdTaxi: 'groundHoldTaxi',
  resumeTaxi: 'groundResumeTaxi',
  contactTower: 'groundContactTower',
  monitorTower: 'groundMonitorTower',
  crossInactive: 'groundCrossInactive',
  groundKeepSpeedUp: 'groundKeepSpeedUp',
  groundExpediteCrossing: 'groundExpediteCrossing',
  holdPushback: 'groundHoldPushback',
  releasePushback: 'groundReleasePushback',
} satisfies Record<(typeof groundActions)[number], string>;
type GroundAction = (typeof groundActions)[number];

export function isGroundAction(action: string): action is GroundAction {
  return Object.hasOwn(instructions, action);
}

const noGroundRoutes: GroundRadioPermission = {
  routes: [],
  crossings: [],
  inactive: [],
};

function hasActiveCrossing(permission: GroundRadioPermission) {
  return permission.crossings.some((route) =>
    route.some((target) => !permission.inactive.includes(target)),
  );
}

interface GroundCue {
  position?: unknown;
  holdRunway?: string;
  trafficId?: string;
  yieldAt?: string;
  id: string;
  rwy?: string;
  destination?: string;
}

function movingInstruction(
  action: 'reviseTaxi' | 'holdShortTaxiway' | 'follow' | 'giveWay',
  id: string,
  destination: string,
  mission: RadioMission,
  permission: GroundRadioPermission,
  pilot: boolean,
) {
  if (action === 'reviseTaxi') {
    if (
      !permission.routes.some(
        (route) => route === destination || route.endsWith(' ' + destination),
      )
    )
      return;
    return (
      (pilot ? 'Taxi via ' : 'Revised taxi instructions, taxi via ') +
      spokenGroundRoute(destination)
    );
  }
  if (action === 'holdShortTaxiway') {
    if (!permission.holdPoints?.includes(destination)) return;
    return (
      (pilot ? 'Holding' : 'Hold') +
      ' short of taxiway ' +
      spokenTaxiway(destination)
    );
  }
  if (!mission.assignments.has(destination)) return;
  const traffic = mission.fleet[destination]?.callsign;
  if (!traffic || destination === id) return;
  const verb =
    action === 'follow'
      ? pilot
        ? 'Following '
        : 'Follow '
      : pilot
        ? 'Giving way to '
        : 'Give way to ';
  return verb + sayCall(traffic);
}

function isMovingOrder(action: GroundAction) {
  return (
    action === 'reviseTaxi' ||
    action === 'holdShortTaxiway' ||
    action === 'follow' ||
    action === 'giveWay'
  );
}

export function groundReadbackContext(
  radio: string | undefined,
  destination: string | undefined,
  mission: RadioMission,
  trafficId?: string,
) {
  if (!destination) return {};
  if (radio === instructions.taxiAfter && trafficId)
    return {
      taxiRoute: destination,
      trafficCallsign: mission.fleet[trafficId].callsign,
    };
  if (
    radio === 'groundWaiting' ||
    radio === instructions.giveWay ||
    radio === instructions.follow
  )
    return { trafficCallsign: mission.fleet[destination].callsign };
  if (
    radio === instructions.holdShortTaxiway ||
    radio === instructions.monitorTower
  )
    return { taxiway: destination };
  if (
    radio === 'groundTaxiRequest' ||
    radio === 'groundBlockedTaxi' ||
    radio === instructions.taxi ||
    radio === instructions.reviseTaxi
  )
    return { taxiRoute: destination };
  return {};
}

function conditionalInstruction(
  { id, rwy, destination, trafficId, yieldAt }: GroundCue,
  mission: RadioMission,
  permission: GroundRadioPermission,
  pilot: boolean,
) {
  const assigned = mission.assignments.get(id);
  if (
    assigned !== rwy ||
    !trafficId ||
    !destination ||
    !permission.routes.includes(destination)
  )
    return;
  const order = movingInstruction(
    'giveWay',
    id,
    trafficId,
    mission,
    permission,
    pilot,
  );
  if (!order) return;
  if (yieldAt !== undefined) {
    if (!assigned || !permission.holdPoints?.includes(yieldAt)) return;
    const route = taxiInstruction(mission, id, assigned, destination, pilot);
    return (
      route +
      ', at ' +
      spokenTaxiway(yieldAt) +
      ', ' +
      order[0].toLowerCase() +
      order.slice(1)
    );
  }
  return order + ', then continue via ' + spokenGroundRoute(destination);
}

function crossingInstruction(
  action: 'crossInactive' | 'groundExpediteCrossing',
  rwy: string,
  pilot: boolean,
  permission: GroundRadioPermission,
) {
  if (!permission.inactive.includes(rwy)) return;
  if (action === 'groundExpediteCrossing')
    return (
      (pilot ? 'Expediting crossing of runway ' : 'expedite crossing runway ') +
      spokenRunway(rwy)
    );
  return (pilot ? 'Crossing runway ' : 'cross runway ') + spokenRunway(rwy);
}

function groundInstruction(
  { id, rwy, destination, trafficId, yieldAt, holdRunway }: GroundCue,
  action: GroundAction,
  mission: RadioMission,
  pilot: boolean,
) {
  const permission = mission.groundRadio?.get(id) ?? noGroundRoutes;
  const assigned = mission.assignments.get(id);
  if (!assigned || !rwy) return;
  if (action === 'taxiAfter')
    return conditionalInstruction(
      { id, rwy, destination, trafficId, yieldAt },
      mission,
      permission,
      pilot,
    );
  if (trafficId !== undefined || yieldAt !== undefined) return;
  if (action === 'crossInactive' || action === 'groundExpediteCrossing') {
    if (destination !== undefined) return;
    return crossingInstruction(action, rwy, pilot, permission);
  }
  if (rwy !== assigned) return;
  if (action === 'monitorTower' && destination !== undefined) {
    if (!permission.monitorPoints?.includes(destination)) return;
    const point = 'passing taxiway ' + spokenTaxiway(destination);
    return pilot ? 'Monitoring Tower ' + point : point + ', monitor Tower';
  }
  if (isMovingOrder(action)) {
    if (!destination) return;
    return movingInstruction(
      action,
      id,
      destination,
      mission,
      permission,
      pilot,
    );
  }

  if (action === 'taxi') {
    if (destination !== undefined && !permission.routes.includes(destination))
      return;
    return taxiInstruction(
      mission,
      id,
      assigned,
      destination,
      pilot,
      holdRunway,
    );
  }
  if (destination !== undefined) return;
  return fixedInstruction(action, mission.fleet[id].arrival, permission, pilot);
}

function fixedInstruction(
  action: Exclude<
    GroundAction,
    | 'crossInactive'
    | 'groundExpediteCrossing'
    | 'taxi'
    | 'taxiAfter'
    | 'reviseTaxi'
    | 'holdShortTaxiway'
    | 'follow'
    | 'giveWay'
  >,
  arrival: boolean | undefined,
  permission: GroundRadioPermission,
  pilot: boolean,
) {
  if (
    (action === 'contactTower' || action === 'monitorTower') &&
    arrival &&
    !hasActiveCrossing(permission)
  )
    return;
  if (
    (action === 'holdPushback' || action === 'releasePushback') &&
    !permission.pushback
  )
    return;
  const wording = {
    disregardGround: [
      'disregard last transmission',
      'Disregarding last transmission',
    ],
    holdTaxi: ['hold position', 'Holding position'],
    groundKeepSpeedUp: ['keep your speed up', 'Keeping our speed up'],
    resumeTaxi: ['continue taxi', 'Continuing taxi'],
    contactTower: ['contact Tower', 'Over to Tower'],
    monitorTower: ['monitor Tower', 'Monitoring Tower'],
    holdPushback: ['hold pushback', 'Holding pushback'],
    releasePushback: ['pushback approved', 'Pushback approved'],
  };
  return wording[action][Number(pilot)];
}

function validTaxiHold(
  cue: GroundCue,
  action: string | undefined,
  mission: RadioMission,
) {
  return (
    cue.holdRunway === undefined ||
    (action === 'taxi' &&
      cue.holdRunway === firstTaxiCrossing(mission, cue.id, cue.destination))
  );
}

export function groundControllerInstruction(
  cue: GroundCue & { action?: string },
  mission: RadioMission,
) {
  if (!validTaxiHold(cue, cue.action, mission)) return;
  if (cue.action && isGroundAction(cue.action)) {
    const destination = groundRadioRoute(cue, cue.action, mission);
    const line = groundInstruction(
      { ...cue, destination },
      cue.action,
      mission,
      false,
    );
    if (line) return { line, destination };
  }
}

function groundRadioRoute(
  cue: GroundCue,
  action: GroundAction,
  mission: RadioMission,
) {
  return (
    cue.destination ??
    (action === 'taxi'
      ? mission.groundRadio?.get(cue.id)?.defaultRoute
      : undefined)
  );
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

function groundRequest(
  { id, radio, rwy, destination }: GroundCue & { radio: string },
  position: { taxiway: string } | undefined,
  mission: RadioMission,
  permission: GroundRadioPermission,
  assigned: string,
  callsign: string,
) {
  if (!rwy) return;
  let text;
  if (radio === 'groundWaiting' && rwy === assigned) {
    return waitingReport(mission, id, callsign, destination);
  }
  if (radio === 'groundTaxiRequest' && rwy === assigned) {
    text = taxiRequest(mission, id, assigned, callsign, destination, position);
  } else if (radio === 'groundBlockedTaxi' && rwy === assigned) {
    const route =
      destination === undefined
        ? undefined
        : movingInstruction(
            'reviseTaxi',
            id,
            destination,
            mission,
            permission,
            false,
          );
    if (destination === undefined || route)
      text =
        mission.airport.city +
        ' Ground, ' +
        callsign +
        ', taxi route blocked' +
        (destination === undefined
          ? ', request alternate routing.'
          : ', request taxi via ' + spokenGroundRoute(destination) + '.');
  } else if (destination === undefined) {
    const station = mission.airport.city + ' Ground';
    if (radio === 'groundCrossingRequest' && permission.inactive.includes(rwy))
      text =
        station +
        ', ' +
        callsign +
        ', holding short of runway ' +
        spokenRunway(rwy) +
        ', request crossing.';
    else if (
      radio === 'groundTowerRequest' &&
      ((rwy === assigned && !mission.fleet[id].arrival) ||
        (!permission.inactive.includes(rwy) &&
          permission.crossings.some((route) => route.includes(rwy))))
    )
      text =
        station +
        ', ' +
        callsign +
        ', holding short of runway ' +
        spokenRunway(rwy) +
        ', ready for Tower.';
  }
  return text;
}

export function groundPilotMessage(
  cue: GroundCue & { radio: string },
  mission: RadioMission,
) {
  const { id, radio, rwy } = cue;
  const assigned = mission.assignments.get(id);
  const permission = mission.groundRadio?.get(id) ?? noGroundRoutes;
  if (!assigned || !rwy) return null;
  const position =
    radio === 'groundTaxiRequest'
      ? taxiPosition(mission, id, assigned, cue.position)
      : undefined;
  if (cue.position !== undefined && !position) return null;
  if (cue.trafficId !== undefined && radio !== instructions.taxiAfter)
    return null;
  const callsign = sayCall(mission.fleet[id].callsign);
  const expedite = radio === 'groundCrossInactiveExpedite';
  const action = expedite
    ? 'crossInactive'
    : Object.keys(instructions).find(
        (candidate): candidate is GroundAction =>
          isGroundAction(candidate) && instructions[candidate] === radio,
      );
  if (!validTaxiHold(cue, action, mission)) return null;
  const destination = action
    ? groundRadioRoute(cue, action, mission)
    : cue.destination;
  let text;
  if (action) {
    const line = groundInstruction(
      { ...cue, destination },
      action,
      mission,
      true,
    );
    if (line)
      text = line + (expedite ? ', expediting' : '') + ', ' + callsign + '.';
  } else
    text = groundRequest(
      cue,
      position,
      mission,
      permission,
      assigned,
      callsign,
    );
  return text
    ? {
        kind: 'request',
        id,
        radio,
        rwy,
        text,
        frequency: 'ground' as const,
        ...(position ? { position } : {}),
        ...(cue.holdRunway ? { holdRunway: cue.holdRunway } : {}),
        ...(cue.trafficId ? { trafficId: cue.trafficId } : {}),
        ...(cue.yieldAt ? { yieldAt: cue.yieldAt } : {}),
        ...(destination === undefined ? {} : { destination }),
      }
    : null;
}

export function groundReadbackKey(action: string, pace?: CommandPace) {
  if (action === 'crossInactive' && pace === 'expedite')
    return 'groundCrossInactiveExpedite';
  return isGroundAction(action) ? instructions[action] : undefined;
}
