import type {Shift} from '../game/types.ts';
import { byId } from './dom.ts';
import { fresh, scenarios } from '../game/sim.ts';
import { sfoFresh, sfoScenarios } from '../game/sfo.ts';
import { sfoClockLabel, sfoLocalStart } from '../game/sfo-roster.ts';

const missions = { ...scenarios, ...sfoScenarios };

export function bindShiftSetup({ canChoose, onChoose }: { canChoose: () => boolean; onChoose: (shift: Shift) => void }) {
  const missionButtons = document.querySelectorAll<HTMLButtonElement>('[data-mission]');
  const placard = document.querySelector('.placard');
  const duration = byId<HTMLSelectElement>('sfo-duration');
  const startTime = byId<HTMLInputElement>('sfo-start-time');
  const randomize = byId<HTMLButtonElement>('sfo-random');
  const timeNote = byId('sfo-time-note');
  const starts = Object.fromEntries(Object.keys(sfoScenarios).map(key => [key, sfoLocalStart(key)]));
  let mission = 'evening';
  let practice = true;

  function createShift() {
    return Object.hasOwn(sfoScenarios, mission) ? sfoFresh(mission, { practice, start: starts[mission] }) : fresh(mission);
  }

  function choose(key = mission) {
    if (!canChoose() || !Object.hasOwn(missions, key)) return;
    mission = key;

    const sfo = Object.hasOwn(sfoScenarios, mission);
    const scenario = missions[mission];
    placard.querySelector('strong').textContent = sfo ? 'SAN FRANCISCO' : 'BROOKHAVEN';
    placard.querySelector('span').textContent = sfo ? 'TOWER / RWY 28L · 28R' : 'TOWER / RWY 27';
    placard.setAttribute('aria-label', sfo ? 'San Francisco tower, runways 28 left and right' : 'Brookhaven tower, runway 27');
    byId('brief-airport').textContent = sfo ? 'SAN FRANCISCO INTERNATIONAL' : 'BROOKHAVEN FIELD';
    byId('guide-station').textContent = sfo ? 'SAN FRANCISCO · SIMULATION' : 'BROOKHAVEN TOWER · 118.700';
    byId('sfo-guide').hidden = !sfo;
    byId('brook-guide').hidden = sfo;
    byId('missiontitle').textContent = scenario.title;
    byId('missionbrief').textContent = scenario.brief;
    byId('shiftlabel').textContent = scenario.title.toUpperCase();
    for (const button of missionButtons) button.setAttribute('aria-pressed', String(button.dataset.mission === key));

    byId('sfo-session').hidden = !sfo;
    if (sfo) {
      duration.value = practice ? 'hour' : 'short';
      startTime.value = practice ? starts[mission] : sfoLocalStart(mission);
      startTime.disabled = randomize.disabled = !practice;
      timeNote.textContent = practice ? 'Traffic is simulated for the selected hour.' : 'Original published roster with compressed timing.';
      if (practice) byId('missionbrief').textContent = mission === 'sfoPacific'
        ? 'Runway 28R arrivals and 28L departures. Run a full shift with rolling traffic.'
        : 'Sequence arrivals and departures on 28L, with some relief traffic on 28R.';
    }

    onChoose(createShift());
  }

  for (const button of missionButtons) button.onclick = () => choose(button.dataset.mission);
  duration.onchange = () => {
    practice = duration.value === 'hour';
    choose();
  };
  startTime.onchange = () => {
    if (!startTime.value) return;
    starts[mission] = startTime.value;
    choose();
  };
  randomize.onclick = () => {
    const minute = Math.floor(Math.random() * 1440);
    const time = sfoClockLabel(minute * 60);
    starts[mission] = time === starts[mission] ? sfoClockLabel((minute + 1) * 60) : time;
    choose();
    timeNote.textContent = 'Start randomized to ' + starts[mission] + ' SFO local.';
  };
  return { choose, createShift };
}
