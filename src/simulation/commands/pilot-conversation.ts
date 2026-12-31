import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Mission } from '../../scenarios/scenario.ts';
import {
  conversationMessage,
  positionTaxiways,
  type PilotPosition,
  type PilotQuery,
} from '../../radio/phraseology/pilot-conversation.ts';
import { deferPilotReminder } from '../pilot-reports.ts';
import type { Aircraft, Frequency, Shift, ShiftEvent } from '../types.ts';

function taxiwayAt(p: Aircraft, mission: Mission) {
  const ground = mission.airport.ground;
  if (!ground?.taxiways) return;
  const permitted = positionTaxiways(mission, p.id, p.rwy);
  const heading = [Math.cos(p.heading), Math.sin(p.heading)];
  let best = 12;
  let taxiway: string | undefined;
  for (const [id, names] of Object.entries(ground.taxiways)) {
    if (ground.crossings?.[id]) continue;
    const name = names.find((value) => permitted.has(value));
    if (!name) continue;
    const points = ground.segments[id];
    for (let i = 1; i < points.length; i++) {
      const [x, z] = points[i - 1];
      const dx = points[i][0] - x;
      const dz = points[i][1] - z;
      const length = Math.hypot(dx, dz);
      if (!length) continue;
      const offset = ((p.x - x) * dx + (p.z - z) * dz) / (length * length);
      const ratio = Math.max(0, Math.min(1, offset));
      const distance = Math.hypot(p.x - x - ratio * dx, p.z - z - ratio * dz);
      // At a junction the heading identifies the taxiway the aircraft is following.
      const alignment = Math.abs((heading[0] * dx + heading[1] * dz) / length);
      const score = distance + (1 - alignment);
      if (score < best) {
        best = score;
        taxiway = name;
      }
    }
  }
  return taxiway;
}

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
      query === 'standby'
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
