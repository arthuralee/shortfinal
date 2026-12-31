import { byId as $, requiredElement } from './dom.ts';
import type { ShiftHost } from '../session/shift-host.ts';

import type { createTowerView } from './tower-view.ts';
import type { bindRadio } from './radio-panel.ts';
export function bindWorkstation(
  host: () => ShiftHost | undefined,
  view: ReturnType<typeof createTowerView>,
  radio: ReturnType<typeof bindRadio>,
  pause: (value: boolean) => void,
) {
  let simulationSpeed = 1;
  function toggleDesk() {
    if (!host()?.started || host()?.view.finished) return;
    const hidden = document.body.classList.toggle('desk-off');
    const desk = requiredElement('.desk');
    if (
      desk.contains(document.activeElement) ||
      requiredElement('.radio').contains(document.activeElement)
    )
      $<HTMLButtonElement>('pause').focus();
    desk.inert = hidden;
    requiredElement('.radio').inert = hidden;
    if (hidden) {
      $('flight-actions').hidePopover();
      $('hint-panel').hidePopover();
      radio.closeLog();
    }
  }
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if ($('game').requestFullscreen) await $('game').requestFullscreen();
    } catch {}
  }
  $('pause').onclick = () => pause(true);
  $('paused-banner').addEventListener('cancel', (event) => {
    event.preventDefault();
    pause(false);
  });
  $('resume').onclick = () => pause(false);
  const speedControls = $('simulation-speed');
  const speedButtons =
    speedControls.querySelectorAll<HTMLButtonElement>('button[data-speed]');
  const advanceButton = $<HTMLButtonElement>('advance-time');
  let skipping: ShiftHost['quietTime'];
  const option = (shift: ShiftHost) =>
    radio.busy() ? undefined : shift.quietTime;
  advanceButton.onclick = () => {
    const shift = host();
    if (!shift) return;
    const target = option(shift);
    if (skipping || !target) skipping = undefined;
    else if (target === advanceButton.dataset.option) {
      setSimulationSpeed(1);
      skipping = target;
    }
    advanceButton.blur();
  };
  function advanceTime(shift: ShiftHost, dt: number) {
    if (skipping) {
      if (radio.busy() || !shift.advanceQuietTime(skipping))
        skipping = undefined;
    } else shift.advance(dt * simulationSpeed);
  }
  function updateTimeControl(shift: ShiftHost) {
    const target = option(shift);
    if (target !== skipping) skipping = undefined;
    advanceButton.hidden = !target;
    if (!target) return;
    advanceButton.dataset.option = target;
    const label = skipping
      ? 'Stop'
      : target === 'next'
        ? 'Next call'
        : 'Finish shift';
    if (advanceButton.textContent !== label) advanceButton.textContent = label;
  }
  function setSimulationSpeed(speed: number) {
    skipping = undefined;
    simulationSpeed = speed;
    radio.setSpeed(speed);
    for (const button of speedButtons)
      button.setAttribute(
        'aria-pressed',
        String(Number(button.dataset.speed) === speed),
      );
  }
  for (const button of speedButtons) {
    button.onclick = (e) => {
      const speed = Number(button.dataset.speed);
      setSimulationSpeed(simulationSpeed === speed ? 1 : speed);
      if (e.detail) button.blur();
    };
  }
  const guide = $<HTMLDialogElement>('guide');
  $('help').onclick = () => {
    guide.showModal();
    pause(true);
  };
  requiredElement<HTMLButtonElement>('.close', guide).onclick = () =>
    guide.close();
  guide.addEventListener('close', () => {
    if (host()?.paused) pause(document.hidden);
  });
  $<HTMLDialogElement>('debrief').addEventListener('cancel', (e) =>
    e.preventDefault(),
  );
  function canUseShortcut(e: KeyboardEvent) {
    return (
      !document.querySelector('dialog:modal') &&
      !host()?.paused &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !(
        e.target instanceof HTMLElement &&
        e.target.matches('input,textarea,select')
      ) &&
      (host()?.started || e.code === 'KeyF')
    );
  }
  window.addEventListener('keydown', (e) => {
    if (!canUseShortcut(e)) return;
    if (e.code === 'Space') {
      if (
        document.activeElement?.closest(
          '#log-toggle, #hint, #hint-panel, #communications, .strip-upcoming',
        ) ||
        speedControls.contains(document.activeElement)
      )
        return;
      e.preventDefault();
      if (!e.repeat) radio.start();
      return;
    }
    if (e.repeat) return;
    switch (e.code) {
      case 'KeyF':
        e.preventDefault();
        void fullscreen();
        break;
      case 'KeyD':
        toggleDesk();
        break;
      case 'KeyR':
        view.centerView();
        break;
      case 'KeyT':
        view.trackSelected();
        break;
      case 'KeyG':
        view.toggleTags();
        break;
      case 'Escape':
        if (
          document.fullscreenElement ||
          document.querySelector(':popover-open')
        )
          return;
        e.preventDefault();
        pause(true);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (
      document.hidden &&
      host()?.started &&
      !host()?.paused &&
      !host()?.view.finished
    )
      pause(true);
  });
  return {
    setSimulationSpeed,
    advanceTime,
    updateTimeControl,
  };
}
