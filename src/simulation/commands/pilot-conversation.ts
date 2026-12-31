import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Mission } from '../../scenarios/scenario.ts';
import {
  conversationMessage,
  type PilotPosition,
  type PilotQuery,
} from '../../radio/phraseology/pilot-conversation.ts';
import { taxiwayAt } from '../ground/taxi-position.ts';
import { deferPilotReminder } from '../pilot-reports.ts';
import type { Aircraft, Frequency, Shift, ShiftEvent } from '../types.ts';

export function applyPilotExchange(s: Shift, event: ShiftEvent) {
  if (!event.id || !s.planes[event.id]) return;
  if (event.radio === 'standingBy' && !event.repeated)
    deferPilotReminder(s, s.planes[event.id]);
  s.events.push(event);
  (s.recording.pilotExchanges ??= []).push({
    tick: s.recording.ticks,
    afterCommands: s.recording.commands.length,
    afterReadyPromises: s.recording.readyPromises?.length ?? 0,
    event,
  });
}

export function createPilotConversation(
  mission: Mission,
  lane: ReturnType<typeof createAirportGeometry>['lane'],
) {
  function position(p: Aircraft): PilotPosition {
    if (p.phase === 'final')
      return {
        final:
          Math.round(
            (Math.max(0, p.motion.x - lane(p.rwy).threshold) / 1852) * 10,
          ) / 10,
      };
    if (p.phase === 'airborne' || p.phase === 'goaround') return 'airborne';
    if (p.phase === 'gate') return 'gate';
    if (p.crossingRunway) return { runway: p.crossingRunway };
    if (p.holdShortRunway || p.phase === 'holding')
      return { holdingShort: p.holdShortRunway ?? p.rwy };
    if (['lined', 'rolling', 'runwaystop'].includes(p.phase))
      return { runway: p.rwy };
    if (p.controller === 'ramp') return 'ramp';
    const taxiway =
      taxiwayAt(p, mission) ??
      (['exiting', 'vacated'].includes(p.phase) ? p.exitName : undefined);
    return taxiway ? { taxiway } : 'ground';
  }

  function respond(
    s: Shift,
    p: Aircraft,
    station: Frequency,
    query: PilotQuery,
  ) {
    if (query === 'sayAgain') {
      const prior = s.events.findLast(
        (event) =>
          event.id === p.id &&
          event.radio &&
          !event.repeated &&
          (event.frequency ?? 'tower') === station &&
          ![
            'again',
            'goAhead',
            'confirmLineup',
            'verifyRunway',
            'verifyTaxiRoute',
            'dialogue',
          ].includes(event.radio),
      );
      if (prior) {
        const event: ShiftEvent = {
          ...prior,
          kind: 'reply',
          repeated: true,
          t: s.t,
        };
        applyPilotExchange(s, event);
        return { text: event.text };
      }
      return { error: 'No previous pilot transmission on this frequency.' };
    }
    if (query === 'readyImmediate' && p.arrival)
      return { error: 'Immediate departure applies to departing aircraft.' };
    const radio =
      query === 'radioCheck'
        ? query
        : query === 'standby'
          ? 'standingBy'
          : query === 'sayPosition'
            ? 'sayPosition'
            : !p.holdShortRunway &&
                (p.phase === 'holding' || p.phase === 'lined') &&
                p.readyAt === undefined
              ? 'readyImmediate'
              : 'unableImmediate';
    const message = conversationMessage(
      mission,
      p.id,
      radio,
      p.rwy,
      query === 'sayPosition' ? position(p) : undefined,
    );
    if (!message) return { error: 'Unable to report position.' };
    const event: ShiftEvent = {
      ...message,
      t: s.t,
      ...(station === 'ground' ? { frequency: station } : {}),
    };
    applyPilotExchange(s, event);
    return { text: event.text };
  }
  return respond;
}
