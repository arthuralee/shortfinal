import { scoringPreference } from './evaluation.ts';
import { sessionPicker, flightDuration } from './session-picker.ts';
import { customWindow } from './custom-window.ts';
import entries from '#content/menu';
import {
  windowPreview,
  type Timetable,
  type MenuEntry,
} from '../content/menu.ts';
import { scheduleTime } from '../scenarios/window.ts';
import { append, byId, requiredElement } from './dom.ts';
import type { ControlMode } from '../simulation/types.ts';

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
  const goal = scoringPreference();
  let selected = entries.find((entry) => entry.default) ?? entries[0]!;
  let window: Parameters<typeof onStart>[1];
  let source: MenuEntry;
  let nextStart: number | undefined;
  let loading = false;
  let request = 0;
  let ready = false;
  const canChoose = () => !loading && !screen.hidden;
  const mode = () =>
    controlMode(roleChoices.querySelector<HTMLInputElement>(':checked')!.value);
  const schedules = new Map<MenuEntry, Timetable>();
  const custom = customWindow(canChoose, update);
  const picker = sessionPicker(update, (entry) => {
    source = entry;
    custom.load(entry, schedules.get(entry)!);
  });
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
    populate();
  });

  function showPosition() {
    const { button, brief } = positions[mode()];
    byId('role-brief').textContent = brief;
    byId('start-position').textContent = button;
    byId('guide').dataset.position = mode();
    update();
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

  function update() {
    if (!ready || !canChoose()) return;
    nextTraffic.hidden = true;
    nextStart = undefined;
    const choice = picker.current();
    selected = choice?.entry ?? source;
    byId('weather-field').hidden = !!selected.fixedWeather;
    byId('settings-summary').textContent =
      !choice || selected.fixedWeather
        ? 'Radio, sound & scoring'
        : 'Radio, weather, sound & scoring';
    if (choice && !choice.window) {
      window = undefined;
      goal(choice.flights);
      timing.textContent = selected.objective ?? selected.intro;
      show(selected);
      return;
    }
    const schedule = schedules.get(selected)!;
    const period = choice ? choice.window : custom.current();
    if (!period)
      return notice(
        'Choose a start time and a duration that ends by midnight.',
      );
    window = choice?.assignment ? { assignment: choice.assignment } : period;
    const { start: from, minutes } = period;
    if (minutes === undefined) {
      goal();
      timing.textContent = 'Traffic repeats daily. Pause to end your session.';
      show(
        selected,
        'Continuous · ' + scheduleTime(from) + ' ' + schedule.timeZoneLabel,
      );
      return;
    }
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
          ? 'No later traffic today. Choose an earlier time.'
          : `Next scheduled movement at ${scheduleTime(next)} ${schedule.timeZoneLabel}.`,
        next,
      );
      return;
    }
    timing.textContent = choice?.brief ?? firstCall(first);
    goal(count);
    show(selected, description);
  }

  function firstCall(first: number | undefined) {
    if (first === undefined)
      return mode() === 'tower'
        ? 'Departures call Tower at their first runway hold point.'
        : 'Departures call Ground for taxi after pushback.';
    return first < 1
      ? 'First arrival checks in at opening.'
      : 'First arrival checks in about ' +
          flightDuration(first) +
          ' after opening.';
  }

  async function populate() {
    const version = ++request;
    ready = false;
    const preferred = selected;
    const { code, name, menuImage } = selected.airport;
    game.style.setProperty(
      '--menu-image',
      menuImage ? 'url(' + JSON.stringify(menuImage) + ')' : '',
    );
    byId('setup-airport-code').textContent = code;
    byId('setup-airport-name').textContent = name;

    airportSelect.value = code;
    scenarios.replaceChildren();
    byId('setup-tabs').hidden = true;
    byId('shift-window').hidden = true;
    scenarios.hidden = false;
    notice('Loading shifts…');
    const choices = airports.get(code)!;
    const results = await Promise.allSettled(
      choices.map((entry) => entry.timing?.()),
    );
    if (version !== request || !canChoose()) return;
    schedules.clear();
    results.forEach((result, i) => {
      if (result.status === 'fulfilled' && result.value)
        schedules.set(choices[i]!, result.value);
    });
    picker.populate(choices, preferred, schedules);
    ready = true;
    if (results.some((result) => result.status === 'rejected')) {
      const retry = append(
        scenarios,
        'button',
        '',
        'Timetable unavailable. Retry',
      );
      retry.onclick = () => populate();
      notice('Timetable unavailable.');
    }
    if (picker.current()) update();
  }
  function choose() {
    if (!canChoose()) return;
    if (ready) update();
    else populate();
  }
  nextTraffic.onclick = () => {
    if (nextStart !== undefined && canChoose()) custom.next(nextStart);
  };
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
      await onStart(selected, window, mode());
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
