import { towerCanAddress } from './authority.ts';
import { isCancellation, pendingFor } from './amendments.ts';
import { newRecording } from '../replay/recording.ts';
import type { createAirportGeometry } from '../../airports/geometry.ts';
import type {
  Aircraft,
  CommandResult,
  Frequency,
  ParsedClearance,
  Shift,
} from '../types.ts';
import type { Mission } from '../../scenarios/scenario.ts';
import { parsePilotQuery } from '../../radio/phraseology/pilot-conversation.ts';
import { groundAddress } from '../ground-radio.ts';
import { createPilotConversation } from './pilot-conversation.ts';
import type { PilotDialogue, PilotSituation } from '../../radio/types.ts';
import type { createTowerEvents } from '../tower-events.ts';
import type { createRunwayExits } from '../runway-operations/exits.ts';
import { onExitTaxiway } from '../runway-operations/exits.ts';
import type { createRunwayOccupancy } from '../runway-operations/occupancy.ts';
import type { createClearances } from './clearances.ts';
import { parseSurface } from '../../radio/phraseology/surface-clearance.ts';
import { embeddedInstruction } from '../../radio/phraseology/embedded-instruction.ts';
import { isGroundDispatch } from '../ground/dispatch.ts';
import {
  parseTowerClearance,
  pilotClarification,
  resolveRadioCorrection,
  normalizeTowerAddress,
  radioAddress,
} from '../../radio/phraseology/tower-clearance.ts';

export function createTowerTransmissions(
  mission: Mission,
  lane: ReturnType<typeof createAirportGeometry>['lane'],
  {
    feasibleExits,
    directionalExit,
  }: Pick<
    ReturnType<typeof createRunwayExits>,
    'feasibleExits' | 'directionalExit'
  >,
  reservation: ReturnType<typeof createRunwayOccupancy>['reservation'],
  issue: ReturnType<typeof createClearances>['issue'],
  events: Pick<ReturnType<typeof createTowerEvents>, 'info' | 'radioCue'>,
) {
  const { airport } = mission;
  const { info, radioCue } = events;
  const respond = createPilotConversation(mission, lane);
  function canRespond(p: Aircraft, station: Frequency) {
    if (station === 'ground')
      return (
        p.manualGround &&
        (p.controller === 'ground' ||
          (p.controller === 'ramp' && p.phase === 'gate'))
      );
    return (
      towerCanAddress(p) && (p.controller === 'tower' || !!p.crossingRequest)
    );
  }
  function pilotSituation(
    p: Aircraft | undefined,
    station: Frequency = 'tower',
  ): PilotSituation | null {
    if (!p || !canRespond(p, station)) return null;
    const nextExit =
      p.phase === 'rolling' && p.arrival
        ? feasibleExits(p.rwy, p.motion).find((route) => route.name)?.name
        : null;
    return {
      ...(station === 'ground' ? { station } : {}),
      phase: p.phase,
      ...(!p.arrival && p.phase === 'holding'
        ? { readyForDeparture: p.readyAt === undefined }
        : {}),
      clearance: p.clear ?? null,
      altitudeAgl: Math.max(0, Math.round(p.y * 3.281)),
      speedKnots: Math.max(0, Math.round(p.spd * 1.944)),
      onRunway: p.crossingRunway ?? (reservation(p, p.rwy) ? p.rwy : null),
      holdingShort: p.holdShortRunway ?? (p.phase === 'holding' ? p.rwy : null),
      nextExit: nextExit ?? null,
      exitTaxiway: onExitTaxiway(p) ? (p.exitName ?? null) : null,
      destination: p.to ?? null,
      distanceFinalNm:
        p.phase === 'final'
          ? Math.round(
              (Math.max(0, p.motion.x - lane(p.rwy).threshold) / 1852) * 10,
            ) / 10
          : null,
    };
  }
  const address = [airport.city, airport.code];
  const departureNames = [
    airport.departure,
    ...(airport.departureAliases ?? []),
  ].map((name) =>
    name
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/ departure$/i, '(?: departures?)?'),
  );
  const handoff = new RegExp(
    '\\b(contact|switch to) +(?:' + departureNames.join('|') + ')\\b',
    'gi',
  );
  const directAddress = (text: string, planes: Record<string, Aircraft>) =>
    radioAddress(normalizeTowerAddress(text, planes, address), planes);
  const recover = (text: string, planes: Record<string, Aircraft>) =>
    embeddedInstruction(text, planes, (candidate) =>
      parseWhole(candidate, planes),
    );
  const addressedPilot = (text: string, planes: Record<string, Aircraft>) =>
    directAddress(text, planes) ?? recover(text, planes)?.id;
  function parse(text: string, planes: Record<string, Aircraft>) {
    const conversation = parsePilotQuery(text, (line) =>
      groundAddress(line, planes, mission, 'tower'),
    );
    if (conversation) return conversation;
    const result = parseWhole(text, planes);
    return result.error ? (recover(text, planes) ?? result) : result;
  }
  function parseWhole(
    text: string,
    planes: Record<string, Aircraft>,
  ): ParsedClearance {
    const corrected = resolveRadioCorrection(
      normalizeTowerAddress(text, planes, address),
      planes,
    );
    if (corrected.text === undefined) return { error: corrected.error };
    text = normalizeTowerAddress(corrected.text, planes, address);
    const surface = parseSurface(
      text,
      planes,
      airport.groundFrequency,
      directionalExit,
    );
    if (surface) return surface;
    const c = parseTowerClearance(
      text.replace(handoff, '$1 departure'),
      planes,
      mission,
      airport.departureFrequency,
    );
    if (c.error) return c;
    if (!c.id || directAddress(text, planes) !== c.id)
      return { error: 'Say again, with the full callsign.' };
    const p = planes[c.id];
    if (!p) return { error: 'Say again, with the full callsign.' };
    const needsRunway =
      c.action && ['land', 'lineup', 'takeoff'].includes(c.action);
    if (c.runway && c.action !== 'expediteCrossing' && c.runway !== p.rwy) {
      return {
        id: c.id,
        error: p.callsign + ' is assigned runway ' + p.rwy + '.',
        clarification: needsRunway ? 'verifyRunway' : undefined,
      };
    }
    if (needsRunway && !c.runway)
      return {
        id: c.id,
        clarification: 'verifyRunway',
        error: 'Say again with runway ' + p.rwy + '.',
      };
    return c;
  }
  function previewReadback(
    s: Shift,
    text: string,
    parsed = parse(text, s.planes),
  ) {
    const { id } = parsed;
    if (parsed.error || parsed.pilotQuery || !id || !s.planes[id]) return;
    // Surface clearances can depend on opposing traffic or another flight.
    const aircraft = structuredClone(s.planes[id]);
    const checkTraffic =
      (parsed.action !== undefined &&
        isGroundDispatch({ action: parsed.action })) ||
      (aircraft.arrival &&
        parsed.actions?.some((step) => step.action === 'cross'));
    const recording = newRecording(s.mode);
    const pending =
      parsed.action && isCancellation({ action: parsed.action })
        ? pendingFor(s, id)
        : undefined;
    if (pending) recording.commands.push(s.recording.commands[pending.command]);
    const preview: Shift = {
      mode: s.mode,
      controlMode: s.controlMode,
      t: s.t,
      moved: s.moved,
      score: s.score,
      evaluation: { ...s.evaluation },
      conflicts: s.conflicts,
      activeConflict: s.activeConflict,
      finished: s.finished,
      airport: s.airport,
      shiftDuration: s.shiftDuration,
      scheduleDate: s.scheduleDate,
      clockStart: s.clockStart,
      total: s.total,
      schedule: [],
      queue: [],
      recording,
      ...(pending ? { pendingReadbacks: [{ ...pending, command: 0 }] } : {}),
      planes: checkTraffic
        ? { ...s.planes, [id]: aircraft }
        : { [id]: aircraft },
      events: [],
      lastPilotCallAt: s.lastPilotCallAt,
    };
    if (!transmit(preview, text, parsed).error)
      return preview.events.find(
        (e) => e.radio && e.id === id && e.kind === 'clearance',
      );
  }
  function localPilotReply(
    s: Shift,
    text: string,
    p: Aircraft,
  ): CommandResult | undefined {
    const clarification = pilotClarification(
      normalizeTowerAddress(text, s.planes, address),
      s.planes,
    );
    if (clarification?.id !== p.id || !canRespond(p, 'tower')) return;
    if (clarification.radio === 'readiness') {
      if (
        p.arrival ||
        !['holding', 'lined'].includes(p.phase) ||
        p.controller !== 'tower'
      )
        return;
      const reply =
        p.readyAt === undefined
          ? radioCue(s, p, 'checksComplete', 'reply', 'checks-complete')
          : radioCue(s, p, 'needTime', 'reply', 'finishing-checks');
      if (reply) return { text: reply.text };
      return;
    }
    if (clarification.radio === 'confirmLineup') {
      if (
        p.arrival ||
        p.phase !== 'holding' ||
        p.holdShortRunway ||
        p.controller !== 'tower'
      )
        return;
      if (clarification.runway && clarification.runway !== p.rwy) {
        const error = p.callsign + ' is assigned runway ' + p.rwy + '.';
        info(s, error, p.id, 'advisory');
        return { error };
      }
    }
    const reply = radioCue(s, p, clarification.radio, 'reply');
    if (reply) return { text: reply.text };
  }

  function repeatedLineup(p: Aircraft, parsed: ParsedClearance) {
    return (
      parsed.action === 'lineup' &&
      parsed.runway === p.rwy &&
      p.phase === 'lined' &&
      p.clear === 'lineup' &&
      !p.arrival &&
      p.controller === 'tower' &&
      canRespond(p, 'tower')
    );
  }

  function askPilotOrClarify(
    s: Shift,
    text: string,
    parsed: ParsedClearance,
    error: string,
  ) {
    const id = parsed.dialogue
      ? directAddress(text, s.planes)
      : (parsed.id ?? directAddress(text, s.planes));
    const p = id ? s.planes[id] : undefined;
    if (parsed.dialogue && p) {
      const reply = localPilotReply(s, text, p);
      if (reply) return { parsed, id, ...reply };
    }
    const situation = pilotSituation(p);
    if (parsed.dialogue && situation)
      return { parsed, id, dialogue: { transmission: text, situation } };
    if (
      parsed.clarification &&
      p &&
      situation &&
      p.controller === 'tower' &&
      ['final', 'holding', 'lined'].includes(p.phase)
    ) {
      const reply = radioCue(s, p, parsed.clarification, 'reply');
      if (reply)
        return { parsed, id, error, text: reply.text, pilotRefusal: true };
    }
    info(s, error, id, 'advisory');
    if (parsed.id && situation) radioCue(s, s.planes[parsed.id], 'again');
    return { parsed, id, error };
  }

  function transmit(
    s: Shift,
    text: string,
    parsed = parse(text, s.planes),
    waitForReadback = false,
    station: Frequency = 'tower',
  ): CommandResult & {
    parsed: ParsedClearance;
    id?: string;
    dialogue?: PilotDialogue;
  } {
    if (parsed.pilotQuery && parsed.id) {
      const p = s.planes[parsed.id];
      if (p && !canRespond(p, station) && parsed.pilotQuery === 'radioCheck')
        return { parsed, id: p.id };
      const result =
        p && canRespond(p, station)
          ? respond(s, p, station, parsed.pilotQuery)
          : { error: 'The pilot is on another frequency.' };
      if (result.error) info(s, result.error, parsed.id, 'advisory');
      return { parsed, id: parsed.id, ...result };
    }
    if (parsed.error) return askPilotOrClarify(s, text, parsed, parsed.error);
    const { id } = parsed;
    if (!id) return { parsed, error: 'Say again, with the full callsign.' };
    const p = s.planes[id];
    if (p && repeatedLineup(p, parsed)) {
      const reply = radioCue(s, p, 'alreadyLined', 'reply');
      if (reply) return { parsed, id, text: reply.text };
    }
    const intent = parsed.actions
      ? { actions: parsed.actions }
      : parsed.action
        ? {
            action: parsed.action,
            ...(parsed.trafficId ? { trafficId: parsed.trafficId } : {}),
            destination: parsed.destination,
            runway: parsed.runway,
            ...(parsed.pace ? { pace: parsed.pace } : {}),
          }
        : undefined;
    if (!intent)
      return { parsed, id, error: 'Say again the full instruction.' };
    const result = issue(s, id, intent, waitForReadback);
    return { parsed, id, ...result };
  }

  return { parse, previewReadback, transmit, addressedPilot, pilotSituation };
}
