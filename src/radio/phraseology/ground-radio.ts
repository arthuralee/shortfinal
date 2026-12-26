import type { CommandPace } from '../../simulation/types.ts';
import type { groundActions } from '../../simulation/ground/dispatch.ts';
import type { GroundRadioPermission } from '../../scenarios/ground-radio.ts';
import type { RadioMission } from '../../scenarios/radio.ts';
import {
  radioDigitWords,
  radioPair,
  sayCall,
  spokenTaxiway,
} from './radio-performance.ts';
import { spokenRunway } from './runways.ts';

const instructions = {
  taxi: 'groundTaxi',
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

const groundRouteTaxiways = (route: string) => route.split(/ via | /);

function groundRouteWithoutQueue(route: string, queueTaxiway: string) {
  const taxiways = groundRouteTaxiways(route);
  if (taxiways.length > 1 && taxiways.at(-1) === queueTaxiway)
    return taxiways.slice(0, -1).join(' ');
}

function matchesGroundRoute(route: string, heard: string) {
  return new RegExp('^' + groundRoutePattern(route) + '$').test(heard);
}

export function spokenGroundRoute(route: string) {
  return groundRouteTaxiways(route).map(spokenTaxiway).join(' ');
}

export function groundRoutePattern(route: string) {
  return groundRouteTaxiways(route).map(taxiwayDesignator).join(routeSeparator);
}

const routeSeparator = ' (?:(?:via|and|then) )?';

function taxiwayDesignator(taxiway: string) {
  const [, letters, digits] = /^([A-Z]+)([0-9]*)$/.exec(taxiway) ?? [];
  if (!letters) return '(?!)';
  const spoken = [...letters]
    .map((letter) => {
      const word = spokenTaxiway(letter).toLowerCase();
      const aliases: Record<string, string[]> = {
        A: ['alpha'],
        J: ['juliet'],
        X: ['xray', 'x ray'],
      };
      return (
        '(?:' +
        [
          word.replace('-', ' '),
          letter.toLowerCase(),
          ...(aliases[letter] ?? []),
        ].join('|') +
        ')'
      );
    })
    .join(' ');
  const prefix = '(?:' + letters.toLowerCase() + '|' + spoken + ')';
  if (!digits) return prefix;
  const name = [digits, radioDigitWords(digits)];
  if (digits.length === 2 && digits[0] !== '0') name.push(radioPair(digits));
  return prefix + ' *(?:' + name.join('|') + ')';
}

// Keep the named endpoints and consume every spoken designator in order.
// Distinct interpretations of the words can denote different constraints.
function connectorMatches(route: string, heard: string) {
  const taxiways = groundRouteTaxiways(route);
  const patterns = taxiways.map(
    (name) => new RegExp('^' + taxiwayDesignator(name) + '(?= |$)'),
  );
  const separator = new RegExp('^' + routeSeparator);
  const memo = new Map<string, string[]>();
  function match(index: number, remaining: string): string[] {
    if (index === taxiways.length) return remaining ? [] : [''];
    const key = index + ':' + remaining;
    const previous = memo.get(key);
    if (previous) return previous;
    const name = patterns[index].exec(remaining)?.[0];
    const written = name
      ? match(
          index + 1,
          remaining.slice(name.length).replace(separator, ''),
        ).map((tail) => (tail ? taxiways[index] + ' ' + tail : taxiways[index]))
      : [];
    if (index > 0 && index < taxiways.length - 1)
      written.push(...match(index + 1, remaining));
    const matches = [...new Set(written)].slice(0, 2);
    memo.set(key, matches);
    return matches;
  }
  return match(0, heard);
}

export function matchGroundRoute(
  route: string,
  heard: string,
  queueTaxiway: string | undefined,
  canInferConnectors: boolean,
  queueSpokenSeparately = false,
) {
  if (matchesGroundRoute(route, heard)) return { spoken: route, exact: true };
  const shortened =
    queueTaxiway && groundRouteWithoutQueue(route, queueTaxiway);
  const matchesShortened = shortened && matchesGroundRoute(shortened, heard);
  if (matchesShortened && queueSpokenSeparately)
    return { spoken: shortened, exact: true };
  const matches = canInferConnectors ? connectorMatches(route, heard) : [];
  if (matchesShortened) matches.push(shortened);
  if (matches.length)
    return {
      spoken: new Set(matches).size === 1 ? matches[0] : undefined,
      exact: false,
      omittedQueueOnly: !!matchesShortened,
    };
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
) {
  if (!destination) return {};
  if (radio === instructions.giveWay || radio === instructions.follow)
    return { trafficCallsign: mission.fleet[destination].callsign };
  if (radio === instructions.holdShortTaxiway) return { taxiway: destination };
  if (
    radio === 'groundTaxiRequest' ||
    radio === 'groundBlockedTaxi' ||
    radio === instructions.taxi ||
    radio === instructions.reviseTaxi
  )
    return { taxiRoute: destination };
  return {};
}

function groundInstruction(
  { id, rwy, destination }: GroundCue,
  action: GroundAction,
  mission: RadioMission,
  pilot: boolean,
) {
  const permission = mission.groundRadio?.get(id) ?? noGroundRoutes;
  const assigned = mission.assignments.get(id);
  if (!assigned || !rwy) return;
  if (action === 'groundExpediteCrossing') {
    if (destination !== undefined || !permission.inactive.includes(rwy)) return;
    return (
      (pilot ? 'Expediting crossing of runway ' : 'expedite crossing runway ') +
      spokenRunway(rwy)
    );
  }
  if (action === 'crossInactive') {
    if (destination !== undefined || !permission.inactive.includes(rwy)) return;
    return (pilot ? 'Crossing runway ' : 'cross runway ') + spokenRunway(rwy);
  }
  if (rwy !== assigned) return;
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
    return (
      (pilot ? 'Taxi to ' : 'taxi to ') +
      taxiDestination(mission, id, assigned, destination)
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

function taxiDestination(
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

export function groundControllerInstruction(
  cue: GroundCue & { action?: string },
  mission: RadioMission,
) {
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

function taxiRequest(
  mission: RadioMission,
  id: string,
  assigned: string,
  callsign: string,
  route?: string,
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
  return (
    mission.airport.city +
    ' Ground, ' +
    callsign +
    ', request taxi' +
    target +
    '.'
  );
}

function groundRequest(
  { id, radio, rwy, destination }: GroundCue & { radio: string },
  mission: RadioMission,
  permission: GroundRadioPermission,
  assigned: string,
  callsign: string,
) {
  if (!rwy) return;
  let text;
  if (radio === 'groundTaxiRequest' && rwy === assigned) {
    text = taxiRequest(mission, id, assigned, callsign, destination);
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
  const callsign = sayCall(mission.fleet[id].callsign);
  const expedite = radio === 'groundCrossInactiveExpedite';
  const action = expedite
    ? 'crossInactive'
    : Object.keys(instructions).find(
        (candidate): candidate is GroundAction =>
          isGroundAction(candidate) && instructions[candidate] === radio,
      );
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
  } else text = groundRequest(cue, mission, permission, assigned, callsign);
  return text
    ? {
        kind: 'request',
        id,
        radio,
        rwy,
        text,
        frequency: 'ground' as const,
        ...(destination === undefined ? {} : { destination }),
      }
    : null;
}

export function groundReadbackKey(action: string, pace?: CommandPace) {
  if (action === 'crossInactive' && pace === 'expedite')
    return 'groundCrossInactiveExpedite';
  return isGroundAction(action) ? instructions[action] : undefined;
}
