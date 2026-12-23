import type { ShiftHost } from '../session/shift-host.ts';
import type { ShiftEvent } from '../simulation/types.ts';
import { clock } from './hud.ts';

type LogContext = Pick<ShiftHost, 'mission' | 'view'>;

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

export function shiftLog(host: LogContext, entries: readonly ShiftEvent[]) {
  const s = host.view;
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
      s.score +
      ' points',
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
) {
  const { name, text } = shiftLog(host, entries);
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
