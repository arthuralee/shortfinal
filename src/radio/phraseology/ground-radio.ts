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
  holdTaxi: 'groundHoldTaxi',
  resumeTaxi: 'groundResumeTaxi',
  contactTower: 'groundContactTower',
  crossInactive: 'groundCrossInactive',
  holdPushback: 'groundHoldPushback',
  releasePushback: 'groundReleasePushback',
} satisfies Record<(typeof groundActions)[number], string>;
type GroundAction = (typeof groundActions)[number];

export function isGroundAction(action: string): action is GroundAction {
  return Object.hasOwn(instructions, action);
}

const groundRouteTaxiways = (route: string) => route.split(/ via | /);

export function groundRouteWithoutQueue(route: string, queueTaxiway: string) {
  const taxiways = groundRouteTaxiways(route);
  if (taxiways.length > 1 && taxiways.at(-1) === queueTaxiway)
    return taxiways.slice(0, -1).join(' ');
}

export function matchesGroundRoute(route: string, heard: string) {
  return new RegExp('^' + groundRoutePattern(route) + '$').test(heard);
}

export function spokenGroundRoute(route: string) {
  return groundRouteTaxiways(route).map(spokenTaxiway).join(' ');
}

export function groundRoutePattern(route: string) {
  return groundRouteTaxiways(route)
    .map((taxiway) => {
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
      if (digits.length === 2 && digits[0] !== '0')
        name.push(radioPair(digits));
      return prefix + ' *(?:' + name.join('|') + ')';
    })
    .join(' (?:(?:via|and|then) )?');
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

function groundInstruction(
  { id, rwy, destination }: GroundCue,
  action: GroundAction,
  mission: RadioMission,
  pilot: boolean,
) {
  const permission = mission.groundRadio?.get(id) ?? noGroundRoutes;
  const assigned = mission.assignments.get(id);
  if (!assigned || !rwy) return;
  if (action !== 'taxi' && destination !== undefined) return;
  if (action === 'crossInactive') {
    if (!permission.inactive.includes(rwy)) return;
    return (pilot ? 'Crossing runway ' : 'cross runway ') + spokenRunway(rwy);
  }
  if (rwy !== assigned) return;
  if (
    action === 'contactTower' &&
    mission.fleet[id].arrival &&
    !hasActiveCrossing(permission)
  )
    return;
  if (action === 'taxi') {
    if (destination !== undefined && !permission.routes.includes(destination))
      return;
    return (
      (pilot ? 'Taxi to ' : 'taxi to ') +
      taxiDestination(mission, id, assigned, destination)
    );
  }
  if (
    (action === 'holdPushback' || action === 'releasePushback') &&
    !permission.pushback
  )
    return;
  const wording = {
    holdTaxi: ['hold position', 'Holding position'],
    resumeTaxi: ['continue taxi', 'Continuing taxi'],
    contactTower: ['contact Tower', 'Over to Tower'],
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

export function groundPilotMessage(
  cue: GroundCue & { radio: string },
  mission: RadioMission,
) {
  const { id, radio, rwy } = cue;
  const assigned = mission.assignments.get(id);
  const permission = mission.groundRadio?.get(id) ?? noGroundRoutes;
  if (!assigned || !rwy) return null;
  const callsign = sayCall(mission.fleet[id].callsign);
  const action = Object.keys(instructions).find(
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
    if (line) text = line + ', ' + callsign + '.';
  } else if (destination === undefined) {
    const station = mission.airport.city + ' Ground';
    if (radio === 'groundTaxiRequest' && rwy === assigned)
      text =
        station +
        ', ' +
        callsign +
        ', request taxi' +
        (mission.fleet[id].arrival
          ? ' to ' + taxiDestination(mission, id, assigned)
          : '') +
        '.';
    else if (
      radio === 'groundCrossingRequest' &&
      permission.inactive.includes(rwy)
    )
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

export function groundReadbackKey(action: string) {
  return isGroundAction(action) ? instructions[action] : undefined;
}
