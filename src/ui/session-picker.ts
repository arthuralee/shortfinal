import type { MenuEntry, Timetable } from '../content/menu.ts';
import {
  scenarioChoices,
  type ScenarioChoice,
} from '../content/scenario-choices.ts';
import { scheduleTime } from '../scenarios/window.ts';
import { append, byId } from './dom.ts';
import { flightCount } from './custom-window.ts';

export function flightDuration(seconds: number) {
  const rounded = Math.ceil(seconds);
  const minutes = Math.floor(rounded / 60);
  const remainder = rounded % 60;
  return minutes
    ? `${minutes}m${remainder ? ' ' + remainder + 's' : ''}`
    : `${remainder}s`;
}

function scenarioButton(
  container: HTMLElement,
  option: ScenarioChoice,
  index: number,
) {
  const button = append(container, 'button');
  button.type = 'button';
  const name = append(button, 'strong', '', option.title);
  name.id = 'scenario-title-' + index;
  button.setAttribute('aria-labelledby', name.id);
  const detail = [
    option.window && scheduleTime(option.window.start),
    option.description,
    flightCount(option.flights),
  ]
    .filter(Boolean)
    .join(' · ');
  const subtitle = append(button, 'small', '', detail);
  subtitle.id = 'scenario-detail-' + index;
  const duration = append(
    button,
    'span',
    'scenario-duration',
    flightDuration(option.duration),
  );
  duration.id = 'scenario-duration-' + index;
  button.setAttribute('aria-describedby', subtitle.id + ' ' + duration.id);
  return button;
}

export function sessionPicker(
  update: () => void,
  changeSource: (entry: MenuEntry) => void,
) {
  const tabs = byId('setup-tabs');
  const scenarios = byId('shift-scenarios');
  const panel = byId('shift-window');
  const scenarioTab = byId<HTMLButtonElement>('scenarios-tab');
  const customTab = byId<HTMLButtonElement>('custom-tab');
  const source = byId<HTMLSelectElement>('shift-source');
  let selected: ScenarioChoice | undefined;
  let sources: MenuEntry[] = [];

  function switchTab(custom: boolean) {
    scenarios.hidden = custom;
    panel.hidden = !custom;
    scenarioTab.tabIndex = custom ? -1 : 0;
    customTab.tabIndex = custom ? 0 : -1;
    scenarioTab.setAttribute('aria-selected', String(!custom));
    customTab.setAttribute('aria-selected', String(custom));
    byId(custom ? 'custom-fields' : 'settings-fields').append(
      byId('weather-field'),
    );

    update();
  }
  scenarioTab.onclick = () => switchTab(false);
  customTab.onclick = () => switchTab(true);
  tabs.onkeydown = (event) => {
    const { key } = event;
    if (!['Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(key)) return;
    event.preventDefault();
    const custom = key === 'End' || (key !== 'Home' && panel.hidden);
    switchTab(custom);
    (custom ? customTab : scenarioTab).focus();
  };
  source.onchange = () => {
    changeSource(sources[source.selectedIndex]!);
    update();
  };

  function pick(choice: ScenarioChoice) {
    selected = choice;
    const index = String(options.indexOf(choice));
    for (const button of scenarios.querySelectorAll('button'))
      button.setAttribute('aria-pressed', String(button.value === index));
    update();
  }
  let options: ScenarioChoice[] = [];
  function populate(
    entries: MenuEntry[],
    preferred: MenuEntry,
    schedules: Map<MenuEntry, Timetable>,
  ) {
    sources = entries.filter((entry) => schedules.has(entry));
    tabs.hidden = !sources.length;
    source.replaceChildren(
      ...sources.map((entry) => new Option(entry.title, entry.id)),
    );
    byId('schedule-source').hidden = sources.length < 2;
    if (schedules.has(preferred)) source.value = preferred.id;
    if (sources.length) changeSource(sources[source.selectedIndex]!);
    const standalone = entries.filter((entry) => !entry.timing);
    options = [
      ...standalone.filter((entry) => !entry.scheduleWindow),
      ...sources,
      ...standalone.filter((entry) => entry.scheduleWindow),
    ].flatMap((entry) => scenarioChoices(entry, schedules.get(entry)));
    scenarios.replaceChildren();
    options.forEach((option, index) => {
      const button = scenarioButton(scenarios, option, index);
      button.value = String(index);
      button.onclick = () => pick(option);
    });
    const matches = options.filter((o) => o.entry === preferred);
    const window = preferred.scheduleWindow;
    selected =
      matches.find(
        (o) =>
          o.window?.start === window?.start &&
          o.window?.minutes === window?.minutes,
      ) ??
      matches[0] ??
      options[0];
    if (selected) pick(selected);
    switchTab(false);
  }
  return { populate, current: () => (panel.hidden ? selected : undefined) };
}
