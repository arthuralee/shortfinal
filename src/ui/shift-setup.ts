import {BANK_MODE,bankAssets,bankModels} from '../game/sfo-bank.ts';
import type {Shift} from '../game/types.ts';
import { byId } from './dom.ts';
import { sfoFresh, sfoScenarios } from '../game/sfo.ts';

export function bindShiftSetup({ canChoose, onChoose }: { canChoose: () => boolean; onChoose: (shift: Shift) => void }) {
  const missionButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-mission]'));
  const start = byId<HTMLButtonElement>('start');
  const status = byId('missionbrief');
  const models = bankModels(bankAssets);
  let state = 'Loading aircraft…';
  let mission = BANK_MODE;
  function refresh() {
    const pending = mission === BANK_MODE && state;
    start.disabled = Boolean(pending);
    status.textContent = sfoScenarios[mission].brief + (pending ? ' ' + pending : '');
  }
  async function preload() {
    try {
      const graphics = await import('../render/tower-3d.ts');
      if (models && await graphics.prepareBank(models)) state = '';
    } finally {
      if (state) state = 'Aircraft unavailable. Reload or choose Practice.';
      refresh();
    }
  }
  void preload().catch(console.error);
  function choose(key = mission) {
    if (!canChoose() || !Object.hasOwn(sfoScenarios, key)) return;
    mission = key;
    const scenario = sfoScenarios[key];
    const historical = key === BANK_MODE;
    document.querySelector('.placard span').textContent = historical ? 'TOWER / RWY 01 · 28' : 'TOWER / RWY 28L · 28R';
    byId('sfo-guide').textContent = historical
      ? 'Use the assigned runway, for example “runway zero one right”. Wait for departures to reach the hold. Check intersecting traffic before takeoff or crossing. Strip times show recorded movements in PDT. Your clearances determine outcomes.'
      : 'Try “Singapore three two, runway two eight right, cleared to land” or select SIA32 and Clear to land. Departures use 28L.';
    byId('missiontitle').textContent = scenario.title;
    byId('shiftlabel').textContent = scenario.title.toUpperCase();
    for (const button of missionButtons) button.setAttribute('aria-pressed', String(button.dataset.mission === key));

    refresh();
    onChoose(sfoFresh(mission));
  }

  for (const button of missionButtons) button.onclick = () => choose(button.dataset.mission);
  return { choose, createShift: () => sfoFresh(mission) };
}
