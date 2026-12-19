import { missions, defaultMission } from '../game/missions.ts';
import { session } from '../game/session.ts';
import type { Shift } from '../game/types.ts';
import { append, byId } from './dom.ts';

export function bindShiftSetup({
  canChoose,
  onChoose,
}: {
  canChoose: () => boolean;
  onChoose: (shift: Shift) => void;
}) {
  const group = document.querySelector('.mission-selector');
  const airportSelect = byId<HTMLSelectElement>('shift-airport');
  const start = byId<HTMLButtonElement>('start');
  const buttons = new Map<string, HTMLButtonElement>();
  const loading = new Map<string, Promise<boolean>>();
  let selected = defaultMission;
  const createShift = () => session(selected.id).fresh();

  const airports = new Map(
    [...missions.values()].map(({ airport }) => [airport.code, airport]),
  );
  airportSelect.replaceChildren(
    ...[...airports.values()].map(({ code, name }) => new Option(name, code)),
  );
  airportSelect.closest('label').hidden = airports.size < 2;
  airportSelect.addEventListener('change', () => {
    const mission = [...missions.values()].find(
      (entry) => entry.airport.code === airportSelect.value,
    );
    if (mission) choose(mission.id);
  });

  function choose(id = selected.id) {
    const mission = missions.get(id);
    if (!mission || !canChoose()) return;
    selected = mission;
    const { airport, active, title, guide, brief, fleet } = mission;
    const placard = document.querySelector('.placard');
    placard.setAttribute('aria-label', airport.city + ' Tower');
    placard.querySelector('strong').textContent = airport.city.toUpperCase();
    const axes = [...new Set(active.map((r) => airport.directions[r].axis))];
    placard.querySelector('span').textContent =
      'TOWER / RWY ' + (axes.length > 1 ? axes : active).join(' · ');
    byId('brief-airport').textContent = airport.name.toUpperCase();
    byId('guide-station').textContent =
      airport.city.toUpperCase() + ' TOWER · ' + airport.frequency;
    document.querySelector('.frequency-box strong').textContent =
      airport.frequency;
    byId('shift-guide').textContent = guide;
    byId('missiontitle').textContent = title;
    byId('shiftlabel').textContent = title.toUpperCase();
    airportSelect.value = airport.code;
    for (const [key, button] of buttons) {
      button.hidden = missions.get(key).airport !== airport;
      button.setAttribute('aria-pressed', String(id === key));
    }
    const assets = Object.values(fleet).flatMap((f) =>
      f.appearance ? [f.appearance] : [],
    );
    start.disabled = assets.length > 0;
    byId('missionbrief').textContent =
      brief + (start.disabled ? ' Loading aircraft…' : '');
    if (assets.length) {
      if (!loading.has(id))
        loading.set(
          id,
          import('../render/tower-3d.ts')
            .then((g) => g.prepareFleet(assets))
            .catch(() => false),
        );
      void loading.get(id).then((ok) => {
        if (selected !== mission) return;
        start.disabled = !ok;
        byId('missionbrief').textContent =
          brief +
          (ok ? '' : ' Aircraft unavailable. Reload or choose another shift.');
      });
    }
    onChoose(createShift());
  }
  for (const [id, mission] of missions) {
    const button = append(group, 'button', '', mission.title);
    button.dataset.mission = id;
    button.onclick = () => choose(id);
    buttons.set(id, button);
  }
  return { choose, createShift };
}
