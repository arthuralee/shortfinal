import { scoringPreference } from './evaluation.ts';
import { sessionPicker } from './session-picker.ts';
import entries from '#content/menu';
import {
  windowPreview,
  type Timetable,
  type MenuEntry,
} from '../content/menu.ts';
import {
  isScheduleWindow,
  MINUTES_PER_DAY,
  scheduleTime,
} from '../scenarios/window.ts';
import { append, byId, requiredElement } from './dom.ts';
import type { ControlMode } from '../simulation/types.ts';

const TRAFFIC_BIN_MINUTES = 30;

const positions: Record<ControlMode, { button: string; brief: string }> = {
  tower: {
    button: 'Take the tower',
    brief: 'Manage approaches, the active runways and departures.',
  },
  ground: {
    button: 'Take ground',
    brief:
      'Handle taxi and inactive runway crossings. Tower works the active runways.',
  },
  combined: {
    button: 'Take both positions',
    brief:
      'Work Tower and Ground together. Start with Practice or a quieter traffic window.',
  },
};

function controlMode(value: string): ControlMode {
  if (value === 'ground' || value === 'combined') return value;
  return 'tower';
}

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

export function bindShiftSetup(
  onStart: (
    entry: MenuEntry,
    window:
      { start: number; minutes?: number } | { assignment: string } | undefined,
    mode: ControlMode,
  ) => Promise<void>,
) {
  const screen = byId('startscreen');
  const game = byId('game');
  const airportSelect = byId<HTMLSelectElement>('shift-airport');
  const roleChoices = byId<HTMLFieldSetElement>('shift-role');
  const scenarios = byId('shift-scenarios');
  const start = byId<HTMLButtonElement>('start');
  const brief = byId('missionbrief');
  const timing = byId('shift-timing');
  const nextTraffic = byId<HTMLButtonElement>('next-traffic');
  const panel = byId('shift-window');
  const customWindow = byId<HTMLDetailsElement>('custom-window');
  const startTime = byId<HTMLInputElement>('shift-start-time');
  const goal = scoringPreference();
  const picker = sessionPicker();
  const session = picker.select;
  session.onchange = adjustWindow;
  const duration = byId<HTMLInputElement>('shift-duration');
  const presets = byId('traffic-presets');
  const histogram = byId('traffic-histogram');
  const trafficInstructions = byId('traffic-instructions');
  let trafficBars: HTMLButtonElement[] = [];
  let tabStop = 0;
  let drag: { pointerId: number; anchor: number; end: number } | undefined;
  let selected = entries.find((entry) => entry.default) ?? entries[0]!;
  let schedule: Timetable | undefined;
  let nextStart: number | undefined;
  let loading = false;
  const canChoose = () => !loading && !screen.hidden;
  const mode = () =>
    controlMode(roleChoices.querySelector<HTMLInputElement>(':checked')!.value);
  const pickedWindows = new Map<
    string,
    NonNullable<MenuEntry['scheduleWindow']>
  >();

  const airports = new Map<string, MenuEntry[]>([[selected.airport.code, []]]);
  for (const mission of entries) {
    const code = mission.airport.code;
    const choices = airports.get(code);
    if (choices) choices.push(mission);
    else airports.set(code, [mission]);
  }
  byId('airport-picker').hidden = airports.size < 2;
  byId('setup-airport-name').hidden = airports.size > 1;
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
      choices.find((mission) => mission.timing) ??
      choices[0]!;
    choose();
  });

  function showPosition() {
    const { button, brief } = positions[mode()];
    byId('role-brief').textContent = brief;
    byId('start-position').textContent = button;
    presets.dataset.position = byId('guide').dataset.position = mode();
    if (schedule) adjustWindow();
  }
  roleChoices.addEventListener('change', showPosition);
  showPosition();

  function show(mission: MenuEntry, description = mission.brief) {
    const { airport, title, guide } = mission;
    requiredElement('.placard strong').textContent = airport.city.toUpperCase();
    byId('guide-station').textContent =
      airport.city.toUpperCase() + ' TOWER · ' + airport.frequency;
    requiredElement('.frequency-box strong').textContent = airport.frequency;
    byId('shift-guide').textContent = guide;
    byId('shiftlabel').textContent = title.toUpperCase();
    airportSelect.value = airport.code;
    brief.textContent = description;
    start.disabled = false;
  }
  function notice(message: string, detail = '', next?: number) {
    byId('scoring-guide').hidden = true;
    start.disabled = true;
    brief.textContent = message;
    timing.textContent = detail;
    nextStart = next;
    nextTraffic.hidden = next === undefined;
  }

  function setTrafficTabStop(index: number) {
    trafficBars[tabStop]!.tabIndex = -1;
    trafficBars[index]!.tabIndex = 0;
    tabStop = index;
  }

  function setWindow(from: number, minutes: number) {
    startTime.value = scheduleTime(from);
    duration.value = String(minutes);
    adjustWindow();
  }

  function selectTrafficBins(anchor: number, end: number) {
    setWindow(
      Math.min(anchor, end) * TRAFFIC_BIN_MINUTES,
      (Math.abs(end - anchor) + 1) * TRAFFIC_BIN_MINUTES,
    );
  }

  function trafficBinAt(clientX: number) {
    const { left, width } = histogram.getBoundingClientRect();
    const index = Math.floor(((clientX - left) / width) * trafficBars.length);
    return Math.max(0, Math.min(index, trafficBars.length - 1));
  }

  histogram.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || drag || !schedule || !canChoose()) return;
    const index = trafficBinAt(event.clientX);
    event.preventDefault();
    histogram.setPointerCapture(event.pointerId);
    trafficBars[index]!.focus({ preventScroll: true });
    drag = { pointerId: event.pointerId, anchor: index, end: index };
    selectTrafficBins(index, index);
  });
  function extendTrafficDrag(event: PointerEvent) {
    if (drag?.pointerId !== event.pointerId || !schedule || !canChoose())
      return;
    const end = trafficBinAt(event.clientX);
    if (end === drag.end) return;
    drag.end = end;
    selectTrafficBins(drag.anchor, end);
  }
  histogram.addEventListener('pointermove', extendTrafficDrag);
  histogram.addEventListener('pointerup', extendTrafficDrag);
  histogram.addEventListener('lostpointercapture', (event) => {
    if (drag?.pointerId === event.pointerId) drag = undefined;
  });

  function adjustWindow() {
    if (!schedule || !canChoose()) return;
    const assignment = picker.assignment(schedule);
    if (assignment) {
      nextTraffic.hidden = true;
      timing.textContent = assignment.brief;
      const { brief, count } = windowPreview(
        schedule,
        assignment.start,
        assignment.minutes,
      );
      goal(count);
      show(selected, brief);
      return;
    }
    const activeSchedule = schedule;
    const [hour, minute] = startTime.value.split(':').map(Number);
    const from = hour * 60 + minute;
    const minutes = duration.valueAsNumber;
    duration.max = String(
      Number.isFinite(from) ? MINUTES_PER_DAY - from : MINUTES_PER_DAY,
    );
    const live = session.value === 'continuous';
    duration.parentElement!.hidden = live;
    trafficInstructions.textContent = live
      ? 'Select a bar to set the start time.'
      : 'Select a bar or drag across several to choose a time window.';
    const valid = isScheduleWindow(from, live ? 1 : minutes);
    [...presets.querySelectorAll('button')].forEach((button, index) => {
      const preset = activeSchedule.presets[index]!;
      button.setAttribute(
        'aria-pressed',
        String(
          valid &&
            preset.start === from &&
            (live || preset.minutes === minutes),
        ),
      );
    });
    const to = valid ? from + (live ? 1 : minutes) : -1;
    trafficBars.forEach((bar, index) =>
      bar.setAttribute(
        'aria-pressed',
        String(
          from < (index + 1) * TRAFFIC_BIN_MINUTES &&
            to > index * TRAFFIC_BIN_MINUTES,
        ),
      ),
    );
    if (Number.isFinite(from) && !histogram.contains(document.activeElement))
      setTrafficTabStop(Math.floor(from / TRAFFIC_BIN_MINUTES));
    if (live) {
      if (!valid) return notice('Choose a valid start time.');
      nextTraffic.hidden = true;
      goal();
      timing.textContent = 'Traffic repeats daily. Pause to end your session.';
      show(
        selected,
        'Continuous · ' + scheduleTime(from) + ' ' + schedule.timeZoneLabel,
      );
      return;
    }
    if (!valid) {
      notice('Choose a start time and a duration that ends by midnight.');
      return;
    }
    pickedWindows.set(selected.id, { start: from, minutes });
    const {
      count,
      first,
      brief: description,
      next,
    } = windowPreview(schedule, from, minutes);
    if (!count) {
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

    timing.textContent =
      first === undefined
        ? mode() === 'tower'
          ? 'Departures call Tower at their first runway hold point.'
          : 'Departures call Ground for taxi after pushback.'
        : first < 1
          ? 'First arrival checks in at opening.'
          : 'First arrival checks in about ' +
            flightDuration(first) +
            ' after opening.';
    goal(count);
    show(selected, description);
  }
  function showSchedule(schedule: Timetable | undefined) {
    presets.replaceChildren();
    histogram.replaceChildren();
    trafficBars = [];
    tabStop = 0;
    drag = undefined;
    panel.hidden = !schedule;
    if (!schedule) return;
    picker.populate(schedule);
    byId('shift-zone').textContent = schedule.timeZoneLabel;
    const counts = Array.from(
      { length: MINUTES_PER_DAY / TRAFFIC_BIN_MINUTES },
      (_, index) =>
        windowPreview(
          schedule,
          index * TRAFFIC_BIN_MINUTES,
          TRAFFIC_BIN_MINUTES,
        ).count,
    );
    const peak = Math.max(1, ...counts);
    trafficBars = counts.map((count, index) => {
      const button = append(histogram, 'button');
      button.type = 'button';
      button.tabIndex = -1;
      button.style.setProperty('--traffic', `${(100 * count) / peak}%`);
      button.setAttribute(
        'aria-label',
        `${scheduleTime(index * TRAFFIC_BIN_MINUTES)}–${scheduleTime((index + 1) * TRAFFIC_BIN_MINUTES)}, ${flightCount(count)}`,
      );
      button.onfocus = () => setTrafficTabStop(index);
      button.onclick = (event) => {
        if (event.detail === 0 && canChoose()) selectTrafficBins(index, index);
      };
      button.onkeydown = (event) => {
        let next: number;
        switch (event.key) {
          case 'ArrowLeft':
            next = Math.max(0, index - 1);
            break;
          case 'ArrowRight':
            next = Math.min(trafficBars.length - 1, index + 1);
            break;
          case 'Home':
            next = 0;
            break;
          case 'End':
            next = trafficBars.length - 1;
            break;
          default:
            return;
        }
        event.preventDefault();
        trafficBars[next]!.focus();
      };
      return button;
    });
    const choices = schedule.presets.map((preset) => ({
      ...preset,
      count: windowPreview(schedule, preset.start, preset.minutes).count,
    }));
    const quietest = choices
      .filter(({ count }) => count > 0)
      .reduce<(typeof choices)[number] | undefined>(
        (best, choice) =>
          !best || choice.count / choice.minutes < best.count / best.minutes
            ? choice
            : best,
        undefined,
      );
    for (const preset of choices) {
      const { count } = preset;
      const button = append(presets, 'button');
      button.type = 'button';
      append(button, 'strong', '', preset.label);
      append(
        button,
        'small',
        '',
        `${scheduleTime(preset.start)} · ${flightCount(count)}`,
      );
      if (preset === quietest)
        append(button, 'small', 'preset-recommendation', 'Lighter traffic');
      button.onclick = () => setWindow(preset.start, preset.minutes);
    }
  }

  async function chooseScenario(mission: MenuEntry) {
    selected = mission;
    for (const button of scenarios.querySelectorAll('button'))
      button.setAttribute('aria-pressed', String(button.value === mission.id));
    nextTraffic.hidden = true;
    nextStart = undefined;
    timing.textContent = '';
    schedule = undefined;
    showSchedule(undefined);
    if (mission.timing) {
      notice('Loading timetable…');
      try {
        const result = await mission.timing();
        if (selected !== mission || !canChoose()) return;
        schedule = result;
        showSchedule(result);
      } catch {
        if (selected === mission)
          notice('Timetable unavailable. Select the scenario to retry.');
        return;
      }

      const window = pickedWindows.get(mission.id) ??
        mission.scheduleWindow ??
        schedule.presets[0] ?? {
          start: 0,
          minutes: MINUTES_PER_DAY,
        };
      setWindow(window.start, window.minutes);
    } else {
      goal(mission.flights);
      timing.textContent = mission.objective ?? mission.intro;
      show(mission);
    }
  }

  function choose() {
    if (!canChoose()) return;
    const { code, name, menuImage } = selected.airport;
    game.style.setProperty(
      '--menu-image',
      menuImage ? 'url(' + JSON.stringify(menuImage) + ')' : '',
    );
    byId('setup-airport-code').textContent = code;
    byId('setup-airport-name').textContent = name;

    airportSelect.value = code;
    scenarios.replaceChildren();
    for (const mission of airports.get(code) ?? []) {
      const { id, title, timing: recordedSchedule, objective } = mission;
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
          ? flightCount(mission.flights)
          : `${flightCount(mission.flights)} · Up to ${flightDuration(mission.duration)}`,
      );
      details.id = `scenario-traffic-${id}`;
      const goal = append(
        button,
        'span',
        'sr-only',
        objective ?? mission.intro,
      );
      goal.id = `scenario-objective-${id}`;
      button.setAttribute('aria-describedby', `${details.id} ${goal.id}`);
      button.onclick = () => {
        if (
          canChoose() &&
          (mission !== selected || (mission.timing && !schedule))
        )
          chooseScenario(mission);
      };
    }
    chooseScenario(selected);
  }

  nextTraffic.addEventListener('click', () => {
    if (nextStart === undefined || !canChoose()) return;
    setWindow(
      nextStart,
      Math.min(duration.valueAsNumber, MINUTES_PER_DAY - nextStart),
    );
    customWindow.open = true;
    startTime.focus();
  });
  startTime.addEventListener('input', adjustWindow);
  duration.addEventListener('input', adjustWindow);
  start.onclick = async () => {
    if (!canChoose() || start.disabled) return;
    loading = true;
    screen.setAttribute('aria-busy', 'true');
    const controls = screen.querySelectorAll<
      HTMLButtonElement | HTMLInputElement | HTMLSelectElement
    >('input,select,button');
    for (const control of controls) control.disabled = true;
    brief.textContent = 'Loading ' + selected.airport.name + '…';
    try {
      const assignment = schedule && picker.assignment(schedule);
      await onStart(
        selected,
        assignment
          ? { assignment: assignment.id }
          : schedule && session.value === 'continuous'
            ? { start: startTime.valueAsNumber / 60000 }
            : pickedWindows.get(selected.id),
        mode(),
      );
    } catch (error) {
      console.error('Unable to start shift', error);
      brief.textContent =
        'Could not load this shift. Try again or choose a different scenario.';
    } finally {
      loading = false;
      for (const control of controls) control.disabled = false;
      screen.removeAttribute('aria-busy');
    }
  };
  return { choose };
}
