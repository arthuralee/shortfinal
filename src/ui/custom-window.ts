import {
  windowPreview,
  type Timetable,
  type MenuEntry,
} from '../content/menu.ts';
import { initialWindow } from '../content/scenario-choices.ts';
import {
  isScheduleWindow,
  MINUTES_PER_DAY,
  scheduleTime,
} from '../scenarios/window.ts';
import { append, byId } from './dom.ts';

const TRAFFIC_BIN_MINUTES = 30;
export const flightCount = (count: number) =>
  `${count.toLocaleString('en-US')} ${count === 1 ? 'flight' : 'flights'}`;

export function customWindow(canChoose: () => boolean, update: () => void) {
  const startTime = byId<HTMLInputElement>('shift-start-time');
  const choice = byId<HTMLSelectElement>('duration-choice');
  const duration = byId<HTMLInputElement>('shift-duration');
  const saved = new Map<
    string,
    { start: number; minutes: number; choice: string }
  >();
  let entryId: string;
  const histogram = byId('traffic-histogram');
  const trafficInstructions = byId('traffic-instructions');
  let trafficBars: HTMLButtonElement[] = [];
  let tabStop = 0;
  let drag: { pointerId: number; anchor: number; end: number } | undefined;
  function setTrafficTabStop(index: number) {
    trafficBars[tabStop]!.tabIndex = -1;
    trafficBars[index]!.tabIndex = 0;
    tabStop = index;
  }

  function setWindow(from: number, minutes: number) {
    startTime.value = scheduleTime(from);
    if (choice.value !== 'continuous') {
      duration.value = String(minutes);
      choice.value = String(minutes);
      if (choice.selectedIndex < 0) choice.value = 'custom';
    }
    update();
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
    if (event.button !== 0 || drag || !canChoose()) return;
    const index = trafficBinAt(event.clientX);
    event.preventDefault();
    histogram.setPointerCapture(event.pointerId);
    trafficBars[index]!.focus({ preventScroll: true });
    drag = { pointerId: event.pointerId, anchor: index, end: index };
    selectTrafficBins(index, index);
  });
  function extendTrafficDrag(event: PointerEvent) {
    if (drag?.pointerId !== event.pointerId || !canChoose()) return;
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

  function current() {
    const from = startTime.valueAsNumber / 60000;
    const minutes = duration.valueAsNumber;
    duration.max = String(
      Number.isFinite(from) ? MINUTES_PER_DAY - from : MINUTES_PER_DAY,
    );
    const live = choice.value === 'continuous';
    byId('duration-field').hidden = choice.value !== 'custom';
    trafficInstructions.textContent = live
      ? 'Select a bar to set the start time.'
      : 'Select a bar or drag to set the time range.';
    const valid = isScheduleWindow(from, live ? 1 : minutes);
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

    if (!valid) return;
    saved.set(entryId, { start: from, minutes, choice: choice.value });
    return live ? { start: from } : { start: from, minutes };
  }
  function load(entry: MenuEntry, schedule: Timetable) {
    entryId = entry.id;
    const savedWindow = saved.get(entryId);
    const { start, minutes } = savedWindow ?? initialWindow(entry, schedule);
    startTime.value = scheduleTime(start);
    duration.value = String(minutes);
    choice.value = savedWindow?.choice ?? String(minutes);
    if (choice.selectedIndex < 0) choice.value = 'custom';
    histogram.replaceChildren();
    tabStop = 0;
    drag = undefined;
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
  }
  startTime.oninput = duration.oninput = update;
  choice.onchange = () => {
    if (choice.value !== 'continuous' && choice.value !== 'custom')
      duration.value = choice.value;
    update();
    if (choice.value === 'custom') {
      duration.focus();
      duration.select();
    }
  };
  function next(start: number) {
    setWindow(start, Math.min(duration.valueAsNumber, MINUTES_PER_DAY - start));
    startTime.focus();
  }
  return { load, current, next };
}
