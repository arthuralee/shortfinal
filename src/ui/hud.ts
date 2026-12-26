import { append, byId as $, requiredElement } from './dom.ts';
import type { ShiftHost } from '../session/shift-host.ts';
export const clock = (t = 0) =>
  Math.floor(t / 60)
    .toString()
    .padStart(2, '0') +
  ':' +
  Math.floor(t % 60)
    .toString()
    .padStart(2, '0');

export function createHud() {
  let lastHUD = -1,
    moved = -1,
    conflicts = -1,
    activeConflict = false,
    previous: ShiftHost | undefined;
  return (tower: ShiftHost) => {
    const s = tower.view;
    if (
      previous !== tower ||
      lastHUD !== Math.floor(s.t) ||
      s.moved !== moved ||
      s.conflicts !== conflicts ||
      s.activeConflict !== activeConflict
    ) {
      moved = s.moved;
      conflicts = s.conflicts;
      activeConflict = s.activeConflict;
      const { active, guide } = tower.mission;
      if (previous !== tower) {
        const mode = s.controlMode ?? 'tower';
        const station = {
          tower: 'TOWER',
          ground: 'GROUND',
          combined: 'TOWER + GROUND',
        }[mode];
        $('position-label').textContent = station;
        const instructions =
          mode === 'tower'
            ? guide
            : 'Select a flight strip to issue a clearance. Ground works taxi and inactive runway crossings. Tower clears takeoffs, landings and active runway crossings. Use the surface presets to focus on runway ends. On smaller screens tap Air or Surface to switch maps.' +
              (mode === 'combined'
                ? ' The Transmit selector determines which position can issue clearances. Both positions remain audible.'
                : '');
        $('shift-guide').textContent = [
          instructions,
          'Use the full callsign with “say again”, “say position” or “stand by”.',
          'Disregard last transmission withdraws an instruction still awaiting readback.',
          mode !== 'ground' &&
            'If a pilot offers another exit, name it and say “approved”. “Expedite crossing” speeds up a crossing already in progress. “Cancel takeoff clearance” stops a departure if there is room to brake.',
          mode !== 'tower' &&
            'During taxi, try “hold short of taxiway Bravo”, “continue taxi”, “turn right on Charlie” or “revised taxi instructions, taxi via Bravo Delta”. Use the other aircraft’s full callsign after “follow” or “give way to”. Reply “approved” to accept a pilot’s proposed taxi route.',
        ]
          .filter(Boolean)
          .join(' ');
      }
      const busy = active.filter((r) => tower.occupied(r)),
        occupied = busy.length > 0;
      const runwayNumbers = [...new Set(active.map((r) => r.slice(0, 2)))];
      $('runwayread').textContent =
        active.length > 2
          ? occupied
            ? 'BUSY ' + busy.join(' ')
            : runwayNumbers.join(' / ') + ' CLEAR'
          : active
              .map((r) => r + ' ' + (busy.includes(r) ? 'BUSY' : 'CLR'))
              .join(' / ');
      $('runwaylamp').className = s.activeConflict
        ? 'conflict'
        : occupied
          ? 'occupied'
          : '';
      previous = tower;
      lastHUD = Math.floor(s.t);
      const day = 24 * 3600;
      const timestamp = (s.clockStart ?? tower.mission.start) + s.t;
      const secs = ((timestamp % day) + day) % day;
      $('viewclock').textContent =
        String(Math.floor(secs / 3600) % 24).padStart(2, '0') +
        ':' +
        clock(secs % 3600) +
        ' LOCAL';
      $('moves').textContent = String(s.moved).padStart(2, '0');
      $('alerts').textContent = String(s.conflicts).padStart(2, '0');
      $('alerts').classList.toggle('alert', s.conflicts > 0);
    }
  };
}
export function debrief(
  tower: ShiftHost,
  addRadio: (root: HTMLElement) => void,
) {
  const s = tower.view;
  $<HTMLButtonElement>('ptt').disabled = true;
  $<HTMLButtonElement>('pause').disabled = true;
  const root = $('summary');
  root.replaceChildren();
  requiredElement('h2', $('debrief')).textContent = s.separationFailure
    ? 'Shift failed: loss of separation'
    : 'Frequency closed';
  if (tower.mission.summary) append(root, 'p', '', tower.mission.summary);
  append(
    root,
    'p',
    '',
    s.moved +
      (s.moved === 1 ? ' movement completed · ' : ' movements completed · ') +
      s.conflicts +
      ' conflicts · ' +
      Math.max(0, s.score) +
      ' points',
  );
  const alerts = s.events
    .filter((e) => e.kind === 'alert' || e.kind === 'advisory')
    .slice(-5);
  if (alerts.length) {
    const ul = append(root, 'ul');
    for (const e of alerts) append(ul, 'li', '', clock(e.t) + ' · ' + e.text);
  } else
    append(
      root,
      'p',
      '',
      'No separation alerts were recorded. Try a different sequence on the next shift.',
    );

  addRadio(root);
  $<HTMLDialogElement>('debrief').showModal();
}
