import { controllerIntentTransmission } from '../radio/controller-transmission.ts';
import { pendingFor } from '../simulation/commands/amendments.ts';
import { crossingTarget } from '../simulation/commands/normalize-intent.ts';
import {
  aircraftOrder,
  hasLivePosition,
} from '../simulation/movement/snapshot.ts';
import { runwayMargin } from '../simulation/runway-operations/runway-traffic.ts';
import type { createTower } from '../simulation/tower.ts';
import type {
  Aircraft,
  CommandIntent,
  CommandOption,
  Frequency,
  Shift,
} from '../simulation/types.ts';
import { frequencyOf, type createFrequencies } from './frequencies.ts';
import { taxiSuggestions } from './taxi-suggestions.ts';

type Tower = ReturnType<typeof createTower>;
type Channels = ReturnType<typeof createFrequencies>;
export interface ControllerHint {
  id?: string;
  frequency?: Frequency;
  title: string;
  reason: string;
  transmission?: string;
}

interface Decision {
  aircraft: Aircraft;
  priority: number;
  title: string;
  reason: string;
  action?: string;
}

function usesRunway(intent: CommandIntent, assigned: string) {
  if ('actions' in intent)
    return intent.actions.flatMap((step) =>
      step.action === 'cross' ? [step.runway] : [],
    );
  if (intent.action === 'crossInactive' && intent.runway)
    return [intent.runway];
  return ['takeoff', 'lineup'].includes(intent.action) ? [assigned] : [];
}

function runwayCheck(tower: Tower, state: Shift, planes: Aircraft[]) {
  const { blocker, conflicts } = tower.runwayTraffic;
  // A pilot reading back a clearance may still be at the hold line.
  const committed = planes.flatMap((aircraft) => {
    const pending = pendingFor(state, aircraft.id);
    const intent = pending && state.recording.commands[pending.command].intent;
    const runways = intent ? usesRunway(intent, aircraft.rwy) : [];
    for (const step of aircraft.surfacePlan ?? [])
      if (step.action === 'cross') runways.push(step.runway);
    return runways.map((runway) => ({ aircraft, runway }));
  });
  return (p: Aircraft, runway: string, margin: number) => {
    const other = blocker(p, runway, planes, margin);
    if (other)
      return other.phase === 'final'
        ? other.callsign + ' is on final for runway ' + other.rwy + '.'
        : other.callsign +
            ' is using runway ' +
            (other.crossingRunway ?? other.rwy) +
            '.';
    const reserved = committed.find(
      (c) => c.aircraft !== p && conflicts(c.runway, runway),
    );
    if (reserved)
      return (
        reserved.aircraft.callsign +
        ' has clearance to use runway ' +
        reserved.runway +
        '.'
      );
  };
}

const wait = (aircraft: Aircraft, reason: string, priority = 10): Decision => ({
  aircraft,
  priority,
  title: 'Wait for now',
  reason,
});
type Check = ReturnType<typeof runwayCheck>;
const suggest = (
  aircraft: Aircraft,
  priority: number,
  action: string,
  title: string,
  reason: string,
): Decision => ({ aircraft, priority, action, title, reason });
function groundOrCrossing(tower: Tower, p: Aircraft, check: Check) {
  if (p.taxiReadyAt !== undefined)
    return wait(
      p,
      'The crew is waiting for final weights. Wait for their taxi request.',
    );
  if (p.groundRequest === 'taxi' && !p.pendingTaxi)
    return suggest(
      p,
      7,
      'taxi',
      'Issue taxi instructions',
      p.arrival
        ? 'The pilot needs a route back to parking.'
        : 'Give the pilot a route to runway ' + p.rwy + '.',
    );
  if (p.groundRequest === 'tower')
    return suggest(
      p,
      5,
      'contactTower',
      'Hand off to Tower',
      'The pilot is at the departure runway. Tower handles takeoff.',
    );
  const target = crossingTarget(p);
  if (p.groundRequest === 'crossing' && target && tower.activeRunway(target))
    return suggest(
      p,
      4,
      'contactTower',
      'Hand off to Tower',
      'Tower must clear the crossing of active runway ' + target + '.',
    );
  if (
    target &&
    (p.groundRequest === 'crossing' ||
      p.phase === 'holdingCross' ||
      (p.phase === 'vacated' &&
        (!p.manualGround ||
          (p.arrival && !p.crossedRunway && tower.activeRunway(target)))))
  ) {
    const reason = check(p, target, runwayMargin(p, true));
    if (reason)
      return wait(
        p,
        reason + ' Keep this aircraft short of runway ' + target + '.',
        8,
      );
    return suggest(
      p,
      4,
      p.groundRequest === 'crossing' ? 'crossInactive' : 'cross',
      'Clear the crossing',
      'The route crosses runway ' + target + '. Clear one runway at a time.',
    );
  }
}

function arrival(tower: Tower, p: Aircraft, check: Check) {
  const eta = tower.runwayTraffic.secondsToLanding(p);
  const reason = check(p, p.rwy, eta);
  if (reason && eta < 15)
    return suggest(
      p,
      0,
      'around',
      'Send the arrival around',
      reason + ' There is little time left before touchdown.',
    );
  if (reason)
    return wait(
      p,
      reason +
        (p.clear === 'land'
          ? ' Watch for the runway to clear.'
          : ' Recheck before clearing this arrival to land.'),
      8,
    );
  if (p.clear === 'land')
    return wait(
      p,
      'Landing clearance is already in effect. Watch for touchdown.',
    );
  return suggest(
    p,
    1,
    'land',
    'Clear to land',
    'Runway ' + p.rwy + ' is clear. The pilot needs landing clearance.',
  );
}

function advise(
  tower: Tower,
  state: Shift,
  p: Aircraft,
  check: Check,
): Decision | undefined {
  if (pendingFor(state, p.id))
    return wait(p, 'Let the pilot finish reading back the last instruction.');
  if (p.surfacePlan?.length || p.crossingRunway)
    return wait(p, 'The pilot is still following the previous clearance.');
  if (p.phase === 'final') return arrival(tower, p, check);
  const surface = groundOrCrossing(tower, p, check);
  if (surface) return surface;
  if (p.phase === 'rolling' && p.arrival && !p.requestedExit)
    return suggest(
      p,
      2,
      'exit',
      'Give a runway exit',
      'The aircraft has landed. Help it clear runway ' + p.rwy + '.',
    );
  if (p.phase === 'vacated')
    return suggest(
      p,
      3,
      'handoffGround',
      'Hand off to Ground',
      'The aircraft is clear of the runway. Ground handles the next taxi leg.',
    );
  if (p.phase === 'airborne' || p.phase === 'goaround')
    return suggest(
      p,
      5,
      'handoff',
      'Hand off to Departure',
      'The aircraft is climbing. Departure handles the next part of the flight.',
    );
  if (p.phase === 'holding' || p.phase === 'lined') {
    if (p.readyAt !== undefined)
      return wait(
        p,
        'The crew is still completing checks. Wait for their ready call.',
      );
    const reason = check(p, p.rwy, runwayMargin(p, false));
    if (reason)
      return wait(
        p,
        reason + ' Wait for a departure gap on runway ' + p.rwy + '.',
        8,
      );
    return suggest(
      p,
      6,
      'takeoff',
      'Clear for takeoff',
      'The crew is ready and there is a departure gap on runway ' + p.rwy + '.',
    );
  }
  if (p.taxiHeld)
    return wait(
      p,
      'The pilot is holding position. Check the taxi route before resuming.',
    );
}

function choices(
  decision: Decision,
  options: CommandOption[],
  tower: Tower,
  state: Shift,
) {
  const p = decision.aircraft;
  const matches = options.filter((o) =>
    'action' in o
      ? o.action === decision.action
      : o.actions.length === 1 && o.actions[0].action === decision.action,
  );
  if (decision.action === 'exit')
    return matches.filter(
      (o) => 'actions' in o && o.actions[0].exit === p.exitName && !!p.exitName,
    );
  if (decision.action !== 'taxi') return matches;
  return taxiSuggestions(matches, p.id, {
    mission: tower.mission,
    previewTaxi: (id, route) => tower.previewTaxi(id, route, p),
    taxiTraffic: (id) => tower.taxiTraffic(id, Object.values(state.planes)),
  }).intents;
}

function controlledByPlayer(p: Aircraft, mode: Shift['controlMode']) {
  if (p.controller === 'ground' && p.manualGround) return mode !== 'tower';
  if (mode === 'ground') return false;
  return (
    p.controller === 'tower' ||
    (p.controller === 'ground' && !!p.crossingRequest)
  );
}

export function controllerHint(
  tower: Tower,
  state: Shift,
  channels: Channels,
  selected?: string | null,
): ControllerHint {
  if (!state.recording.activated || state.finished)
    return {
      title: 'No active shift',
      reason: 'Start a shift to request a hint.',
    };
  const planes = Object.values(state.planes)
    .filter(hasLivePosition)
    .sort(aircraftOrder);
  const check = runwayCheck(tower, state, planes);
  const decisions: Decision[] = [];
  for (const p of planes) {
    if (selected && p.id !== selected) continue;
    if (!controlledByPlayer(p, state.controlMode)) continue;
    const decision = advise(tower, state, p, check);
    if (decision) decisions.push(decision);
  }
  const order = (p: Aircraft) =>
    p.phase === 'final'
      ? tower.runwayTraffic.secondsToLanding(p)
      : (p.departureHoldAt ?? p.due);
  decisions.sort(
    (a, b) => a.priority - b.priority || order(a.aircraft) - order(b.aircraft),
  );
  for (const d of decisions) {
    const p = d.aircraft;
    const hint = { id: p.id, title: d.title, reason: d.reason };
    if (!d.action) return hint;
    for (const option of choices(
      d,
      tower.actionOptions(p, state),
      tower,
      state,
    )) {
      const frequency = frequencyOf(option);
      if (channels.transmitOn !== 'both' && channels.transmitOn !== frequency)
        return {
          id: p.id,
          title: 'Switch transmitters',
          reason:
            'Select ' +
            (frequency === 'tower' ? 'Tower' : 'Ground') +
            ' or Both to reach this pilot.',
        };
      const line = controllerIntentTransmission(p, option, tower.mission);
      if (line && channels.preview(line.text)?.id === p.id)
        return { ...hint, frequency, transmission: line.text };
    }
  }
  return {
    id: selected ?? undefined,
    title: 'Wait for now',
    reason: selected
      ? 'This aircraft needs no instruction from you right now.'
      : 'Monitor the frequency for the next call.',
  };
}
