import { missions, defaultMission } from '../game/missions.ts';
import { session } from '../game/session.ts';
import type { Shift } from '../game/types.ts';
import type { Appearance } from '../game/fleet.ts';
import {
  isScheduleWindow,
  MINUTES_PER_DAY,
  scheduleFlights,
  scheduleTime,
  scheduleWindowId,
  type Mission,
  type RecordedSchedule,
} from '../game/scenario.ts';
import { append, byId } from './dom.ts';

export function bindShiftSetup({
  canChoose,
  onChoose,
}: {
  canChoose: () => boolean;
  onChoose: (shift: Shift) => void;
}) {
  const airportSelect = byId<HTMLSelectElement>('shift-airport');
  const start = byId<HTMLButtonElement>('start');
  const panel = byId('shift-window');
  const startTime = byId<HTMLInputElement>('shift-start-time');
  const duration = byId<HTMLInputElement>('shift-duration');
  const presets = byId('traffic-presets');
  const histogram = byId('traffic-histogram');
  let selected = defaultMission;
  let current = selected.id;
  let request = 0;
  const createShift = () => session(current).fresh();

  const airports = new Map<string, Mission>([
    [selected.airport.code, selected],
  ]);
  for (const mission of missions.values()) {
    const code = mission.airport.code;
    const existing = airports.get(code);
    if (!existing || (mission.recordedSchedule && !existing.recordedSchedule))
      airports.set(code, mission);
  }
  airportSelect.replaceChildren(
    ...[...airports.values()].map(
      ({ airport }) => new Option(airport.name, airport.code),
    ),
  );
  airportSelect.addEventListener('change', () => choose(airportSelect.value));

  function show(tower: ReturnType<typeof session>) {
    const ticket = ++request;
    const mission = tower.mission;
    current = mission.id;
    const { airport, title, guide, brief, fleet } = mission;
    document.querySelector('.placard strong').textContent =
      airport.city.toUpperCase();
    byId('guide-station').textContent =
      airport.city.toUpperCase() + ' TOWER · ' + airport.frequency;
    document.querySelector('.frequency-box strong').textContent =
      airport.frequency;
    byId('shift-guide').textContent = guide;
    byId('shiftlabel').textContent = title.toUpperCase();
    airportSelect.value = airport.code;
    const assets = new Map<string, Appearance>();
    for (const { appearance } of Object.values(fleet))
      if (appearance)
        assets.set(
          appearance.equipment + '/' + (appearance.livery ?? ''),
          appearance,
        );
    start.disabled = assets.size > 0;
    byId('missionbrief').textContent =
      brief + (start.disabled ? ' · Loading aircraft…' : '');
    if (assets.size) {
      void import('../render/tower-3d.ts')
        .then((g) => g.prepareFleet([...assets.values()]))
        .catch(() => false)
        .then((ok) => {
          if (request !== ticket) return;
          start.disabled = !ok;
          byId('missionbrief').textContent =
            brief +
            (ok
              ? ''
              : ' · Aircraft unavailable. Reload or choose another shift.');
        });
    }
    onChoose(tower.fresh());
  }

  function adjustWindow() {
    const schedule = selected.recordedSchedule;
    if (!schedule || !canChoose()) return;
    const [hour, minute] = startTime.value.split(':').map(Number);
    const from = hour * 60 + minute;
    const minutes = duration.valueAsNumber;
    duration.max = String(
      Number.isFinite(from) ? MINUTES_PER_DAY - from : MINUTES_PER_DAY,
    );
    const valid = isScheduleWindow(from, minutes);
    [...presets.querySelectorAll('button')].forEach((button, index) => {
      const preset = schedule.presets[index];
      button.setAttribute(
        'aria-pressed',
        String(valid && preset.start === from && preset.minutes === minutes),
      );
    });
    const to = valid ? from + minutes : -1;
    [...histogram.children].forEach((bar, i) =>
      bar.classList.toggle('in-window', from < (i + 1) * 30 && to > i * 30),
    );
    if (!valid) {
      request++;
      start.disabled = true;
      byId('missionbrief').textContent =
        'Choose a start time and a duration that ends by midnight.';
      return;
    }
    show(session(scheduleWindowId(selected.id, from, minutes)));
  }

  function showSchedule(schedule: RecordedSchedule | undefined) {
    presets.replaceChildren();
    histogram.replaceChildren();
    panel.hidden = !schedule;
    if (!schedule) return;
    byId('shift-zone').textContent = schedule.timeZoneLabel;
    const counts = Array.from(
      { length: 48 },
      (_, i) => scheduleFlights(schedule, i * 30, 30).length,
    );
    const peak = Math.max(1, ...counts);
    for (const count of counts)
      append(histogram, 'span').style.setProperty(
        '--traffic',
        `${(100 * count) / peak}%`,
      );
    for (const preset of schedule.presets) {
      const count = scheduleFlights(
        schedule,
        preset.start,
        preset.minutes,
      ).length;
      const button = append(presets, 'button');
      button.type = 'button';
      append(button, 'strong', '', preset.label);
      append(
        button,
        'small',
        '',
        `${scheduleTime(preset.start)} · ${count} flights`,
      );
      button.onclick = () => {
        startTime.value = scheduleTime(preset.start);
        duration.value = String(preset.minutes);
        adjustWindow();
      };
    }
  }

  function choose(code = selected.airport.code) {
    const mission = airports.get(code);
    if (!mission || !canChoose()) return;
    const scope = selected === mission ? current : mission.id;
    selected = mission;
    showSchedule(mission.recordedSchedule);
    const tower = session(scope);
    const window = tower.mission.scheduleWindow;
    if (window) {
      startTime.value = scheduleTime(window.start);
      duration.value = String(window.minutes);
      adjustWindow();
    } else {
      show(tower);
    }
  }

  startTime.addEventListener('input', adjustWindow);
  duration.addEventListener('input', adjustWindow);
  return { choose, createShift };
}
