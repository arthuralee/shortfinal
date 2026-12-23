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
      radio.closeLog();
    }
  }
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if ($('game').requestFullscreen) await $('game').requestFullscreen();
      else
        $('fullscreen').title = 'Fullscreen is not available in this browser.';
    } catch {}
  }
  $<HTMLButtonElement>('pause').onclick = () => pause(!host()?.paused);
  $('resume').onclick = () => pause(false);
  const speedControls = $('simulation-speed');
  const speedButtons =
    speedControls.querySelectorAll<HTMLButtonElement>('button');
  function setSimulationSpeed(speed: number) {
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
  $('fullscreen').onclick = fullscreen;
  document.addEventListener('fullscreenchange', () => {
    $('fullscreen').setAttribute(
      'aria-label',
      document.fullscreenElement ? 'Exit fullscreen' : 'Enter fullscreen',
    );
  });
  let wasPaused = false;
  $('help').onclick = () => {
    wasPaused = !!host()?.paused;
    if (host()?.started && !host()?.paused) pause(true);
    $<HTMLDialogElement>('guide').showModal();
  };
  requiredElement<HTMLButtonElement>('.close', $('guide')).onclick = () =>
    $<HTMLDialogElement>('guide').close();
  $<HTMLDialogElement>('guide').addEventListener('close', () => {
    if (host()?.started && !wasPaused && !host()?.view.finished) pause(false);
  });
  $<HTMLDialogElement>('debrief').addEventListener('cancel', (e) =>
    e.preventDefault(),
  );
  window.addEventListener('keydown', (e) => {
    if (
      $<HTMLDialogElement>('guide').open ||
      $<HTMLDialogElement>('debrief').open ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      /INPUT|TEXTAREA|SELECT/.test(
        e.target instanceof HTMLElement ? e.target.tagName : '',
      )
    )
      return;
    if (!host()?.started && e.code !== 'KeyF') return;
    if (
      e.code === 'Space' &&
      !host()?.paused &&
      e.target !== $('log-toggle') &&
      !$('communications').contains(document.activeElement) &&
      !speedControls.contains(document.activeElement)
    ) {
      e.preventDefault();
      if (!e.repeat) radio.start();
    } else if (!e.repeat && e.code === 'KeyF') {
      e.preventDefault();
      void fullscreen();
    } else if (!e.repeat && e.code === 'KeyD') {
      toggleDesk();
    } else if (!e.repeat && e.code === 'KeyR') {
      view.centerView();
    } else if (!e.repeat && e.code === 'KeyT') {
      view.trackSelected();
    } else if (!e.repeat && e.code === 'KeyG') {
      view.toggleTags();
    } else if (
      !e.repeat &&
      e.code === 'Escape' &&
      !host()?.view.finished &&
      !document.fullscreenElement &&
      !$('flight-actions').matches(':popover-open')
    ) {
      pause(!host()?.paused);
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
    get speed() {
      return simulationSpeed;
    },
  };
}
