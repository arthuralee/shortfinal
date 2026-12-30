import type { ShiftHost } from '../session/shift-host.ts';
import type { createRadioStats } from '../radio/scheduling/stats.ts';
import type { ShiftEvent } from '../simulation/types.ts';
import { clock } from './hud.ts';

type LogContext = Pick<ShiftHost, 'mission' | 'view'>;
export type RadioDiagnostics = ReturnType<
  ReturnType<typeof createRadioStats>['export']
>;

declare const __SHORT_FINAL_BUILD__: {
  revision: string | null;
  source: string;
};

function dataVersion(data: unknown) {
  const json = JSON.stringify(data);
  let hash = 0x811c9dc5;
  for (let i = 0; i < json.length; i++)
    hash = Math.imul(hash ^ json.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function missionVersions(mission: LogContext['mission']) {
  return [
    'Airport data ' +
      mission.airport.code +
      ' · ' +
      dataVersion(mission.airport),
    'Scenario data ' +
      mission.id +
      ' · ' +
      dataVersion({
        start: mission.start,
        duration: mission.duration,
        fullDuration: mission.fullDuration,
        parkingGrace: mission.parkingGrace,
        approach: mission.approach,
        checkIn: mission.checkIn,
        active: mission.active,
        bounds: mission.bounds,
        seeds: mission.seeds,
        fleet: mission.fleet,
      }),
  ];
}
export function logMessage({ mission }: LogContext, e: ShiftEvent) {
  const keyed = e.kind === 'tx' && /^(YOU|TOWER|GROUND) · /.exec(e.text);
  if (keyed) {
    const names: Record<string, string> = {
      YOU: 'You',
      TOWER: 'Tower',
      GROUND: 'Ground',
    };
    return { speaker: names[keyed[1]], text: e.text.slice(keyed[0].length) };
  }
  const speaker = e.radio
    ? (mission.fleet[e.id ?? '']?.callsign ?? e.id ?? 'Pilot')
    : e.kind === 'radio-error'
      ? 'Radio'
      : 'Sim';
  return { speaker, text: e.text };
}

export function shiftLog(
  host: LogContext,
  entries: readonly ShiftEvent[],
  diagnostics?: RadioDiagnostics,
) {
  const s = host.view;
  const { mission } = host;
  const build =
    typeof __SHORT_FINAL_BUILD__ === 'undefined'
      ? undefined
      : __SHORT_FINAL_BUILD__;
  const role = s.controlMode ?? 'tower';
  const lines = [
    'Short Final · ' + s.airport + ' · ' + role + ' · ' + s.mode,
    'Schedule date ' +
      s.scheduleDate +
      ' · elapsed ' +
      clock(s.t) +
      ' · ' +
      (s.finished ? 'finished' : 'in progress'),
    s.moved +
      ' movements · ' +
      s.conflicts +
      ' conflicts · ' +
      Math.max(0, s.score) +
      ' points',
    '',
    'Revision ' + (build?.revision ?? 'unavailable'),
    'Source version ' + (build?.source ?? 'unavailable'),
    ...missionVersions(mission),
    '',
    'Shift transcript · ' + entries.length + ' entries',
  ];
  for (const e of entries) {
    const { speaker, text } = logMessage(host, e);
    const channel = e.frequency ?? (e.radio ? 'tower' : undefined);
    const station = channel ? ' [' + channel + ']' : '';
    const id = e.id && e.id !== speaker ? ' (' + e.id + ')' : '';
    lines.push(
      clock(e.t) +
        station +
        ' ' +
        speaker +
        id +
        ' · ' +
        (text || '[Reply pending]'),
    );
  }
  if (diagnostics) {
    lines.push('', 'Radio diagnostics (JSON)', JSON.stringify(diagnostics));
  }
  // Replay inputs preserve exact command timing, including separate flights
  // with the same callsign. Failed calls and dialogue live in the transcript.
  lines.push('', 'Simulation replay (JSON)', JSON.stringify(s.recording), '');
  const name = ['short-final', s.airport, s.mode, role, Math.floor(s.t) + 's']
    .join('-')
    .replace(/[^a-z0-9@+_-]/gi, '-');
  return { name: name + '.txt', text: lines.join('\n') };
}

export function downloadShiftLog(
  host: LogContext,
  entries: readonly ShiftEvent[],
  diagnostics?: RadioDiagnostics,
) {
  const { name, text } = shiftLog(host, entries, diagnostics);
  const url = URL.createObjectURL(
    new Blob([text], { type: 'text/plain;charset=utf-8' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
