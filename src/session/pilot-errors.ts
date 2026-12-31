import {
  conversationMessage,
  parallelRunway,
  pilotErrorCue,
} from '../radio/phraseology/pilot-conversation.ts';
import { pendingFor } from '../simulation/commands/amendments.ts';
import { applyPilotExchange } from '../simulation/commands/pilot-conversation.ts';
import { crewSample } from '../simulation/crew.ts';
import type { createTower } from '../simulation/tower.ts';
import type {
  Aircraft,
  ParsedClearance,
  Shift,
  ShiftEvent,
} from '../simulation/types.ts';
import type { Input } from './shift-host.ts';

type Tower = ReturnType<typeof createTower>;

// Only routine clearances are eligible. Never delay an urgent instruction,
// a change to an outstanding readback, or an automatic controller.
export function createPilotErrors(tower: Tower, state: Shift) {
  const log = state.recording;
  const asked = new Map<
    string,
    { event: ShiftEvent; commands: number; phase: Aircraft['phase'] }
  >();
  function response(p: Aircraft, radio: string) {
    if (
      asked.has(p.id) ||
      pendingFor(state, p.id) ||
      crewSample(state, p, 'repeat-' + radio) >= 0.05
    )
      return;
    if (
      ['groundContactTower', 'groundMonitorTower', 'departure'].includes(radio)
    )
      return 'repeatTransfer';
    if (radio === 'groundTaxi') return 'repeatTaxi';
    if (!['land', 'lineup', 'takeoff'].includes(radio)) return;
    if (
      radio === 'land' &&
      (tower.pilotSituation(p)?.distanceFinalNm ?? 0) < 1.5
    )
      return;
    if (
      parallelRunway(tower.mission, p.rwy) &&
      crewSample(state, p, 'parallel') < 0.5
    )
      return 'confirmParallel';
    return 'callCutOff';
  }
  function preview(event?: ShiftEvent) {
    if (!log.pilotErrors || !event?.id || !event.radio) return event;
    const p = state.planes[event.id];
    const key = response(p, event.radio);
    if (!key) return event;
    const message = conversationMessage(tower.mission, p.id, key, p.rwy);
    return message
      ? { ...message, frequency: event.frequency ?? 'tower', t: state.t }
      : event;
  }
  function ask(input: Input, parsed?: ParsedClearance) {
    if (!log.pilotErrors) return;
    const text = 'transcript' in input ? input.transcript : '';
    const instruction =
      'intent' in input ? { id: input.id, ...input.intent } : parsed;
    const event = preview(tower.previewReadback(state, text, instruction));
    if (!event?.id || !pilotErrorCue(event.radio)) return;
    const id = event.id;
    asked.set(id, {
      event,
      commands: log.commands.length,
      phase: state.planes[id].phase,
    });
    applyPilotExchange(state, event);
    return { id, text: event.text };
  }
  function current(event: ShiftEvent) {
    const id = event.id!;
    const request = asked.get(id);
    const p = state.planes[id];
    return (
      request?.event === event &&
      p?.controller === event.frequency &&
      p.phase === request.phase &&
      state.t - (event.t ?? 0) <= 25 &&
      !log.commands.slice(request.commands).some((command) => command.id === id)
    );
  }
  return { ask, preview, current };
}
