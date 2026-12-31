import type { ShiftHost } from '../session/shift-host.ts';
import type { ControllerHint } from '../session/controller-hint.ts';
import { byId as $ } from './dom.ts';
import { hasFlightStrip } from './flight-board.ts';

export function bindHints(
  current: () => ShiftHost,
  selected: () => string | null,
) {
  const panel = $('hint-panel');
  const trigger = $<HTMLButtonElement>('hint');
  const select = $('hint-select');
  const all = $('hint-all');
  const refresh = $('hint-refresh');
  let scope: string | null = null;
  let suggestion: ControllerHint | undefined;
  let nextCheck = 0;
  function show(id: string | null) {
    scope = id;
    const host = current();
    const hint = host.hint(id);
    const aircraft = hint.id && host.view.planes[hint.id];
    const station = hint.frequency?.toUpperCase();
    $('hint-flight').textContent =
      [station, aircraft && (aircraft.flight ?? aircraft.callsign)]
        .filter(Boolean)
        .join(' · ') || 'Controller hint';
    $('hint-title').textContent = hint.title;
    $('hint-reason').textContent = hint.reason;
    $('hint-words').textContent = hint.transmission ?? '';
    select.hidden =
      !aircraft ||
      !hint.transmission ||
      !hasFlightStrip(aircraft, host.view.controlMode);
    all.hidden = !scope;
    refresh.hidden = !!hint.transmission;
    suggestion = hint;
    nextCheck = host.view.t + 1;
  }
  // Pointer users need Space for push-to-talk while reading the hint.
  trigger.onclick = (event) => {
    if (event.detail) trigger.blur();
  };
  panel.addEventListener('click', (event) => {
    if (event.detail && event.target instanceof HTMLButtonElement)
      event.target.blur();
  });
  panel.addEventListener('beforetoggle', (event) => {
    if (event.newState === 'open') show(selected());
    else suggestion = undefined;
  });
  all.onclick = () => show(null);
  refresh.onclick = () => show(scope);
  select.onclick = () => {
    if (!suggestion?.id) return;
    const id = suggestion.id;
    const strip = Array.from(
      $('strips').querySelectorAll<HTMLElement>('.strip-row'),
    )
      .find((row) => row.dataset.flight === id)
      ?.querySelector<HTMLButtonElement>('.strip');
    if (!strip || strip.disabled) return;
    panel.hidePopover();
    strip.scrollIntoView({ block: 'nearest' });
    strip.click();
  };
  return function update(host: ShiftHost) {
    if (trigger.disabled === host.playing) {
      trigger.disabled = !host.playing;
      if (trigger.disabled) panel.hidePopover();
    }
    if (!suggestion) return;
    // Never replace a recommendation with another clearance without a request.
    if (!suggestion.transmission || host.view.t < nextCheck) return;
    nextCheck = host.view.t + 1;
    const fresh = host.hint(suggestion.id);
    if (fresh.transmission === suggestion.transmission) return;
    suggestion = undefined;
    $('hint-title').textContent = 'Traffic changed';
    $('hint-reason').textContent = 'Check for a new hint before transmitting.';
    $('hint-words').textContent = '';
    select.hidden = true;
    refresh.hidden = false;
  };
}
