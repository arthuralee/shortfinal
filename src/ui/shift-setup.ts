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

const flightCount = (count: number) =>
  `${count.toLocaleString('en-US')} ${count === 1 ? 'flight' : 'flights'}`;

function flightDuration(seconds: number) {
  const rounded = Math.ceil(seconds);
  const minutes = Math.floor(rounded / 60);
  const remainder = rounded % 60;
  return minutes
    ? `${minutes}m${remainder ? ' ' + remainder + 's' : ''}`
    : `${remainder}s`;
}

export function bindShiftSetup({
  canChoose,
  onChoose,
}: {
  canChoose: () => boolean;
  onChoose: (shift: Shift) => void;
}) {
  const airportSelect = byId<HTMLSelectElement>('shift-airport');
  const scenarios = byId('shift-scenarios');
  const start = byId<HTMLButtonElement>('start');
  const brief = byId('missionbrief');
  const timing = byId('shift-timing');
  const nextTraffic = byId<HTMLButtonElement>('next-traffic');
  const panel = byId('shift-window');
  const startTime = byId<HTMLInputElement>('shift-start-time');
  const duration = byId<HTMLInputElement>('shift-duration');
  const presets = byId('traffic-presets');
  const histogram = byId('traffic-histogram');
  let selected = defaultMission;
  let current = selected.id;
  let request = 0;
  let nextStart: number | undefined;
  const pickedWindows = new Map<
    string,
    NonNullable<Mission['scheduleWindow']>
  >();
  const createShift = () => session(current).fresh();

  const airports = new Map<string, Mission[]>([[selected.airport.code, []]]);
  for (const mission of missions.values()) {
    const code = mission.airport.code;
    const choices = airports.get(code);
    if (choices) choices.push(mission);
    else airports.set(code, [mission]);
  }
  airportSelect.replaceChildren(
    ...[...airports.values()].map(
      ([{ airport }]) => new Option(airport.name, airport.code),
    ),
  );
  airportSelect.addEventListener('change', () => {
    const choices = airports.get(airportSelect.value);
    if (!choices || !canChoose()) return;
    selected =
      choices.find((mission) => mission.default) ??
      choices.find((mission) => mission.recordedSchedule) ??
      choices[0];
    choose();
  });

  function show(tower: ReturnType<typeof session>) {
    const ticket = ++request;
    const mission = tower.mission;
    current = mission.id;
    const { airport, title, guide, brief: description, fleet } = mission;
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
    brief.textContent =
      description + (start.disabled ? ' · Loading aircraft…' : '');
    if (assets.size) {
      void import('../render/tower-3d.ts')
        .then((g) => g.prepareFleet([...assets.values()]))
        .catch(() => false)
        .then((ok) => {
          if (request !== ticket) return;
          start.disabled = !ok;
          brief.textContent =
            description +
            (ok
              ? ''
              : ' · Aircraft unavailable. Reload or choose another shift.');
        });
    }
    onChoose(tower.fresh());
  }

  function notice(message: string, detail = '', next?: number) {
    request++;
    start.disabled = true;
    brief.textContent = message;
    timing.textContent = detail;
    nextStart = next;
    nextTraffic.hidden = next === undefined;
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
      notice('Choose a start time and a duration that ends by midnight.');
      return;
    }
    pickedWindows.set(selected.id, { start: from, minutes });
    if (!scheduleFlights(schedule, from, minutes).length) {
      const second = schedule.flights.reduce(
        (next, flight) =>
          flight.second >= to * 60 ? Math.min(next, flight.second) : next,
        Infinity,
      );
      const next = Number.isFinite(second)
        ? Math.floor(second / 60)
        : undefined;
      notice(
        'No recorded traffic in this window.',
        next === undefined
          ? 'No later traffic today. Choose an earlier time or a preset.'
          : `Next scheduled movement at ${scheduleTime(next)} ${schedule.timeZoneLabel}.`,
        next,
      );
      return;
    }
    nextStart = undefined;
    nextTraffic.hidden = true;
    const tower = session(scheduleWindowId(selected.id, from, minutes));
    const { seeds, fleet } = tower.mission;
    const firstArrival = seeds.find(([id]) => fleet[id].arrival);
    timing.textContent = firstArrival
      ? firstArrival[2] < 1
        ? 'First arrival checks in at opening.'
        : `First arrival checks in about ${flightDuration(firstArrival[2])} after opening.`
      : 'Departures call Tower at their first runway hold point.';
    show(tower);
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
        `${scheduleTime(preset.start)} · ${flightCount(count)}`,
      );
      button.onclick = () => {
        startTime.value = scheduleTime(preset.start);
        duration.value = String(preset.minutes);
        adjustWindow();
      };
    }
  }

  function chooseScenario(mission: Mission) {
    selected = mission;
    for (const button of scenarios.querySelectorAll('button'))
      button.setAttribute('aria-pressed', String(button.value === mission.id));
    nextTraffic.hidden = true;
    nextStart = undefined;
    timing.textContent = '';
    showSchedule(mission.recordedSchedule);
    if (mission.recordedSchedule) {
      const window = pickedWindows.get(mission.id) ??
        mission.scheduleWindow ??
        mission.recordedSchedule.presets[0] ?? {
          start: 0,
          minutes: MINUTES_PER_DAY,
        };
      startTime.value = scheduleTime(window.start);
      duration.value = String(window.minutes);
      adjustWindow();
    } else {
      show(session(mission.id));
    }
  }

  function choose() {
    if (!canChoose()) return;
    const code = selected.airport.code;
    airportSelect.value = code;
    scenarios.replaceChildren();
    for (const mission of airports.get(code)) {
      const { id, title, recordedSchedule, objective } = mission;
      const button = append(scenarios, 'button');
      button.type = 'button';
      button.value = id;
      const name = append(button, 'strong', '', title);
      name.id = `scenario-title-${id}`;
      button.setAttribute('aria-labelledby', name.id);
      const details = append(
        button,
        'small',
        '',
        recordedSchedule
          ? `${flightCount(recordedSchedule.flights.length)} · Custom`
          : `${flightCount(mission.seeds.length)} · Up to ${flightDuration(mission.duration)}`,
      );
      details.id = `scenario-traffic-${id}`;
      const goal = append(button, 'span', '', objective ?? mission.intro);
      goal.id = `scenario-objective-${id}`;
      button.setAttribute('aria-describedby', `${details.id} ${goal.id}`);
      button.onclick = () => {
        if (mission !== selected && canChoose()) chooseScenario(mission);
      };
    }
    chooseScenario(selected);
  }

  nextTraffic.addEventListener('click', () => {
    if (nextStart === undefined || !canChoose()) return;
    startTime.value = scheduleTime(nextStart);
    duration.value = String(
      Math.min(duration.valueAsNumber, MINUTES_PER_DAY - nextStart),
    );
    startTime.focus();
    adjustWindow();
  });
  startTime.addEventListener('input', adjustWindow);
  duration.addEventListener('input', adjustWindow);
  return { choose, createShift };
}
