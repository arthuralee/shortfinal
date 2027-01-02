import { describeExitRefusal } from '../radio/phraseology/exit-refusal.ts';
import { conversationMessage } from '../radio/phraseology/pilot-conversation.ts';
import { applyPilotExchange } from './commands/pilot-conversation.ts';
import { explicitHold } from './pilot-reports.ts';
import type { createRouteRequest } from './ground/route-request.ts';
import { awaitingChecks } from './commands/authority.ts';
import type { CommandResult } from './types.ts';
import { surfacePilotMessage } from '../radio/phraseology/surface-radio.ts';
import { choosePhrasing } from '../radio/phraseology/variations.ts';
import { crossingPosition } from '../radio/phraseology/reports.ts';
import type { Mission } from '../scenarios/scenario.ts';
import {
  groundCheckIn as checkIn,
  groundReadback as readback,
} from './ground-radio.ts';
import type { Aircraft, Shift, CommandIntent, SurfaceAction } from './types.ts';
import { pilotMessage } from '../radio/phraseology/pilot-radio.ts';
import { activeDepartureEntry } from '../radio/phraseology/departure-entry.ts';
import { aircraftOrder, type AircraftSnapshot } from './movement/snapshot.ts';

export function createTowerEvents(
  mission: Mission,
  routeRequest: ReturnType<typeof createRouteRequest>,
) {
  const info = (s: Shift, text: string, id?: string, kind = 'info') =>
    s.events.push({ kind, text, t: s.t, id });
  function radioCue(
    s: Shift,
    p: Aircraft,
    key: string,
    kind = 'request',
    cause?: string,
    rwy = p.rwy,
    holdRunway?: string,
    crossingRunways?: string[],
  ) {
    const busy = s.lastPilotCallAt !== undefined && s.t - s.lastPilotCallAt < 8;
    const phrasing = choosePhrasing(
      p.id,
      key,
      busy,
      mission.airport.directions[rwy]?.visualApproach,
      s.recording.weather,
    );
    const m = pilotMessage(
      p.id,
      key,
      cause,
      rwy,
      mission,
      holdRunway,
      phrasing,
      crossingRunways,
      activeDepartureEntry(p, mission, key, rwy),
      crossingPosition(p, key),
    );
    if (m) {
      if (key === 'needTime' && !p.willCallReady) {
        p.willCallReady = true;
        (s.recording.readyPromises ??= []).push({
          tick: s.recording.ticks,
          id: p.id,
        });
      }
      const groundReply =
        kind === 'reply' && p.manualGround && p.controller !== 'tower';
      s.events.push({
        ...m,
        kind,
        t: s.t,
        ...(groundReply ? { frequency: 'ground' } : {}),
      });
      if (kind !== 'reply' && key !== 'again' && key !== 'unableExit')
        s.lastPilotCallAt = s.t;
    }
    return m;
  }
  function refusal(
    s: Shift,
    id: string,
    intent: CommandIntent,
    result: CommandResult,
  ) {
    const p = s.planes[id];
    if (
      p?.taxiReadyAt !== undefined &&
      'action' in intent &&
      intent.action === 'taxi'
    ) {
      const message = conversationMessage(mission, id, 'waitingWeights', p.rwy);
      if (message) {
        applyPilotExchange(s, { ...message, frequency: 'ground', t: s.t });
        return { ...result, pilotRefusal: true };
      }
    }
    if (
      'action' in intent &&
      awaitingChecks(p, intent.action) &&
      (intent.runway === undefined || intent.runway === p.rwy)
    ) {
      radioCue(s, p, 'needTime', 'reply', 'finishing-checks');
      return { ...result, pilotRefusal: true };
    }
    if (result.exitRefusal) {
      const reply = describeExitRefusal(
        mission,
        pilotMessage(id, 'unableExit', 'exit-unreachable', p.rwy, mission),
        result.exitRefusal,
      );
      if (reply) {
        s.events.push({ ...reply, kind: 'reply', t: s.t });
        return { ...result, pilotRefusal: true };
      }
    }
    if (result.error) info(s, result.error, id, 'advisory');
    return result;
  }
  function surfaceReadback(s: Shift, p: Aircraft, actions: SurfaceAction[]) {
    const [first, next] = actions;
    if (
      first.action === 'exit' ||
      (p.arrival && next?.action === 'cross') ||
      actions.some(({ expedite }) => expedite)
    ) {
      const message = surfacePilotMessage(mission, p.id, p.rwy, actions);
      if (message) {
        s.events.push({ ...message, t: s.t });
        s.lastPilotCallAt = s.t;
      }
      return message;
    }
    if (first.action === 'handoffGround')
      return radioCue(s, p, 'ground', 'clearance');
    if (!next)
      return radioCue(s, p, first.action, 'clearance', undefined, first.runway);
    if (next.action === 'handoffGround')
      return radioCue(
        s,
        p,
        'crossGround',
        'clearance',
        undefined,
        first.runway,
      );
    if (next.action === 'hold')
      return radioCue(
        s,
        p,
        'crossHold',
        'clearance',
        undefined,
        first.runway,
        next.runway,
      );
    const last = actions.at(-1);
    return radioCue(
      s,
      p,
      'crossSequence',
      'clearance',
      undefined,
      p.rwy,
      last?.action === 'hold' ? last.runway : undefined,
      actions.flatMap((step) => (step.action === 'cross' ? [step.runway] : [])),
    );
  }
  function groundReadback(s: Shift, p: Aircraft, intent: CommandIntent) {
    const event = readback(p, intent, mission);
    if (event) s.events.push({ ...event, kind: 'clearance', t: s.t });
    return event;
  }
  function departureHandoff(s: Shift, p: Aircraft) {
    if (mission.airport.departureHandoff === 'monitor') explicitHold(p, p.rwy);
    else radioCue(s, p, 'departureCheckIn');
  }
  function groundCheckIn(
    s: Shift,
    p: Aircraft,
    snapshot?: readonly AircraftSnapshot[],
  ) {
    const event = checkIn(p, mission, routeRequest(s, p, snapshot));
    if (event) s.events.push({ ...event, kind: 'request', t: s.t });
  }
  function activate(s: Shift) {
    s.recording.activated = true;
    info(
      s,
      s.controlMode === 'ground'
        ? mission.airport.city +
            ' Ground. Coordinate taxi and handoffs with Tower.'
        : mission.intro,
    );
    for (const p of Object.values(s.planes).sort(aircraftOrder))
      if (p.groundRequest) groundCheckIn(s, p);
      else if (p.controller === 'tower' && p.phase !== 'taxiIn')
        radioCue(s, p, p.arrival ? 'visual' : 'departureCheckIn');
  }
  function startGoAround(
    s: Shift,
    p: Aircraft,
    cause: string,
    readBack = true,
  ) {
    p.phase = 'goaround';
    p.clear = null;
    delete p.keepApproachSpeed;
    if (!readBack) return;
    return radioCue(
      s,
      p,
      'goAround',
      cause === 'ordered' ? 'clearance' : 'request',
      cause,
    );
  }

  return {
    info,
    radioCue,
    departureHandoff,
    activate,
    startGoAround,
    surfaceReadback,
    refusal,
    groundReadback,
    groundCheckIn,
  };
}
