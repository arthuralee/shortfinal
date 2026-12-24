import {
  taxiSuggestions,
  type TaxiSuggestionHost,
} from './taxi-suggestions.ts';
import type {
  Aircraft,
  CommandIntent,
  ControlMode,
  TaxiPreview,
  Shift,
} from '../simulation/types.ts';
import { spokenTaxiway } from '../radio/phraseology/radio-performance.ts';
import {
  groundStatus,
  renderStrip,
  stripDepartureEntry,
} from './flight-strip.ts';
import { append, requiredElement } from './dom.ts';
import { hasFlightStrip, stripGroups } from './flight-board.ts';
import type { ShiftHost } from '../session/shift-host.ts';

interface FlightPanelElements {
  menu: HTMLElement;
  strips: HTMLElement;
  commands: HTMLElement;
  selectedLabel: HTMLElement;
  boardDate: HTMLElement;
  trafficCount: HTMLElement;
}

interface FlightPanelActions {
  onSelect(id: string | null): void;
  onIssue(id: string, intent: CommandIntent): void;
  onPreview(route?: TaxiPreview): void;
}

const labels: Record<string, string> = {
  land: 'Clear to land',
  continue: 'Continue approach',
  takeoff: 'Clear for takeoff',
  lineup: 'Line up & wait',
  around: 'Go around',
  cross: 'Cross runway',
  hold: 'Hold short',
  handoff: 'Contact departure',
  handoffGround: 'Contact ground',
  taxi: 'Taxi',
  holdTaxi: 'Hold position',
  resumeTaxi: 'Resume taxi',
  contactTower: 'Contact tower',
  crossInactive: 'Cross runway',
  holdPushback: 'Hold pushback',
  releasePushback: 'Release pushback',
};

function selectedFlightLabel(
  aircraft: Aircraft | undefined,
  mode: ControlMode,
) {
  if (!aircraft) return '';
  let status = mode === 'tower' ? 'Tower' : aircraft.controller;
  if (aircraft.crossingRequest) {
    status =
      (aircraft.arrival ? 'Pilot' : 'Ground') +
      ' requests crossing runway ' +
      aircraft.crossingRequest;
  }
  const entry = stripDepartureEntry(aircraft);
  const assignment = entry ? ' · ' + aircraft.rwy + ' at ' + entry : '';
  return (aircraft.callsign ?? aircraft.id) + ' · ' + status + assignment;
}

function taxiTarget(aircraft: Aircraft | undefined, arrivalTarget?: string) {
  if (!aircraft) return '';
  if (!aircraft.arrival) return ' to runway ' + aircraft.rwy;
  if (arrivalTarget) return ' to ' + arrivalTarget;
  if (aircraft.arrivalGate?.gate)
    return ' to gate ' + aircraft.arrivalGate.gate;
  if (aircraft.arrivalStand)
    return ' to ' + aircraft.arrivalStand.replaceAll('-', ' ');
  return ' to parking';
}

function clearanceStatus(aircraft: Aircraft, mode: ControlMode) {
  if (mode !== 'tower' && aircraft.controller === 'ground')
    return groundStatus(aircraft) ?? 'With Ground';
  if (aircraft.controller === 'ramp') return 'With Ramp';
  if (aircraft.controller !== 'ground')
    return aircraft.phase === 'goaround'
      ? 'Contact departure once clear of the runway'
      : 'No clearance available';
  if (!aircraft.groundHandoff || !aircraft.nextCrossingRunway)
    return 'With Ground';
  return (
    'With Ground · Will return to Tower for runway ' +
    aircraft.nextCrossingRunway
  );
}

function setupTaxiPreview(
  button: HTMLButtonElement,
  route: TaxiPreview,
  preview: FlightPanelActions['onPreview'],
) {
  const detail = route.crossings.length
    ? 'Crossings · ' + route.crossings.join(' / ')
    : 'No runway crossings';
  const entry = route.entry ? 'Entry ' + route.entry + ' · ' : '';
  append(button, 'small', 'taxi-crossings', entry + detail);
  button.onpointerenter = button.onfocus = () => preview(route);
  button.onpointerleave = button.onblur = () => preview();
}

function canFanOut(intents: CommandIntent[], compound: CommandIntent[]) {
  return !compound.length && intents.length > 0 && intents.length <= 3;
}

export function createFlightPanel(
  {
    strips,
    menu,
    commands,
    selectedLabel,
    boardDate,
    trafficCount,
  }: FlightPanelElements,
  { onSelect, onIssue, onPreview }: FlightPanelActions,
) {
  requiredElement<HTMLButtonElement>('.close-actions', menu).onclick = (e) => {
    e.preventDefault();
    menu.hidePopover();
    onSelect(null);
  };
  menu.addEventListener('beforetoggle', (e) => {
    if (e.newState === 'closed') {
      onPreview();
      commands.querySelector('details')?.removeAttribute('open');
      commands.scrollTop = 0;
      if (menu.contains(document.activeElement))
        strips
          .querySelector<HTMLElement>('.strip[aria-pressed="true"]')
          ?.focus({ preventScroll: true });
    }
  });
  const active = append(strips, 'div', 'strip-active');
  const groups = {
    arrival: append(active, 'section', 'strip-group'),
    departure: append(active, 'section', 'strip-group'),
  };
  const upcoming = append(strips, 'details', 'strip-upcoming');
  const summary = append(upcoming, 'summary');
  append(summary, 'span', 'strip-upcoming-label', 'Upcoming');
  const upcomingCounts = append(summary, 'span', 'strip-count');
  const upcomingRows = append(upcoming, 'div', 'strip-upcoming-rows');
  const footer = append(strips, 'div', 'strip-footer');
  append(footer, 'span', '', '◇ Manual mark');
  const markedCount = append(footer, 'span');
  const marks = new Set<string>();
  let visibleMarks = 0;
  const count = (value: number) => String(value).padStart(2, '0');
  function showMarkCount() {
    markedCount.textContent = count(visibleMarks) + ' marked';
  }
  const clocks: ((now: number) => void)[] = [];
  let previousSignature: { shift: Shift; value: string } | undefined;
  function renderGroups(
    shift: Shift,
    mode: ControlMode,
    selected: string | null,
    aircraft?: Aircraft,
  ) {
    const focused = document.activeElement;
    const focusId = focused?.closest<HTMLElement>('.strip-row')?.dataset.flight;
    clocks.length = 0;
    upcomingRows.replaceChildren();
    visibleMarks = 0;
    const counts = [];
    for (const { kind, active: flights, upcoming: scheduled } of stripGroups(
      shift,
    )) {
      const title = kind === 'arrival' ? 'Arrivals' : 'Departures';
      const group = groups[kind];
      group.replaceChildren();
      group.dataset.kind = kind;
      const heading = append(group, 'h3', 'strip-heading', title);
      append(heading, 'span', 'strip-count', count(flights.length));
      const scheduledGroup = append(upcomingRows, 'section');
      if (scheduled.length)
        append(scheduledGroup, 'h3', 'strip-heading', title);
      counts.push(
        count(scheduled.length) + ' ' + (kind === 'arrival' ? 'ARR' : 'DEP'),
      );
      for (const row of [...flights, ...scheduled]) {
        const live = Object.hasOwn(shift.planes, row.id)
          ? shift.planes[row.id]
          : undefined;
        const marked = !!live && marks.has(row.id);
        if (marked) visibleMarks++;
        const tick = renderStrip(live ? group : scheduledGroup, row, {
          menu,
          aircraft: live,
          mode,
          selected,
          kind,
          marked,
          onMark: (id, next) => {
            if (next) marks.add(id);
            else marks.delete(id);
            visibleMarks += next ? 1 : -1;
            showMarkCount();
          },
          onSelect: (id) => {
            if (
              id === selected &&
              aircraft?.groundRequest === 'taxi' &&
              previousSignature
            )
              previousSignature.value = '';
            onSelect(id);
          },
        });
        if (tick) {
          tick(shift.t);
          clocks.push(tick);
        }
      }
      if (!flights.length) append(group, 'p', 'strip-empty', 'None');
    }
    upcomingCounts.textContent = counts.join(' ');
    upcoming.hidden = !upcomingRows.querySelector('.strip');
    showMarkCount();
    if (focusId !== undefined) {
      const row = Array.from(
        active.querySelectorAll<HTMLElement>('.strip-row'),
      ).find((element) => element.dataset.flight === focusId);
      row
        ?.querySelector<HTMLElement>(
          focused?.classList.contains('strip-mark') ? '.strip-mark' : '.strip',
        )
        ?.focus({ preventScroll: true });
    }
  }

  function commandLabel(
    intent: CommandIntent,
    aircraft: Aircraft | undefined,
    arrivalTarget?: string,
  ) {
    if ('action' in intent) {
      const label = labels[intent.action] ?? intent.action;
      if (intent.action === 'taxi') {
        const route = intent.destination ? ' via ' + intent.destination : '';
        return label + taxiTarget(aircraft, arrivalTarget) + route;
      }
      if (intent.action === 'crossInactive')
        return (
          label + ' ' + (intent.runway ?? aircraft?.nextCrossingRunway ?? '')
        );
      return label;
    }
    const line = intent.actions
      .map(({ action, runway, exit }) => {
        if (action === 'exit')
          return exit === 'when able'
            ? 'exit when able'
            : 'exit at ' + spokenTaxiway(exit);
        if (action === 'cross') return 'cross runway ' + runway;
        if (action === 'hold') return 'hold short of runway ' + runway;
        return labels[action].toLowerCase();
      })
      .join(', ');
    return line[0].toUpperCase() + line.slice(1);
  }
  return function render(
    shift: Shift,
    {
      selected,
      started,
      paused,
      tower,
    }: {
      selected: string | null;
      started: boolean;
      paused: boolean;
      tower: TaxiSuggestionHost & Pick<ShiftHost, 'actionOptions'>;
    },
  ) {
    const planes = Object.values(shift.planes);
    const mode = shift.controlMode ?? 'tower';
    const aircraft = selected ? shift.planes[selected] : undefined;
    const options = aircraft ? tower.actionOptions(aircraft) : [];
    const signature = JSON.stringify([
      selected,
      started,
      paused,
      shift.finished,
      options,
      planes.map((p) => [
        p.id,
        p.phase,
        p.clear,
        p.lineupAt,
        !!p.surfacePlan,
        p.controller,
        p.holdShortRunway,
        p.crossingRunway,
        p.nextCrossingRunway,
        p.groundHandoff,
        p.crossingRequest,
        p.groundRequest,
        p.departureEntry,
        p.rwy,
        p.taxiHeld,
        p.pushbackHeld,
      ]),
    ]);
    if (
      previousSignature?.shift === shift &&
      previousSignature.value === signature
    ) {
      for (const tick of clocks) tick(shift.t);
      return;
    }
    const compoundWasOpen =
      previousSignature?.shift === shift &&
      commands.dataset.selected === selected &&
      commands.querySelector('details')?.open;
    if (previousSignature?.shift !== shift) {
      marks.clear();
      upcoming.open = false;
    }
    previousSignature = { shift, value: signature };

    boardDate.textContent = tower.mission.boardDate;
    renderGroups(shift, mode, selected, aircraft);

    if (commands.dataset.selected !== selected || shift.finished)
      menu.hidePopover();
    commands.dataset.selected = selected ?? '';
    onPreview();
    commands.replaceChildren();
    selectedLabel.textContent = selectedFlightLabel(aircraft, mode);
    const disabled = !started || paused || shift.finished;
    const { intents, preview } = taxiSuggestions(options, aircraft?.id, tower);
    function commandButton(
      parent: HTMLElement,
      intent: CommandIntent,
      label = commandLabel(
        intent,
        aircraft,
        tower.mission.airport.arrivalTaxiTarget,
      ),
    ) {
      const button = append(parent, 'button', '', label);
      if (aircraft && 'action' in intent && intent.action === 'taxi') {
        const route = preview(intent.destination);
        if (route) setupTaxiPreview(button, route, onPreview);
      }
      button.disabled = disabled;
      button.type = 'button';
      button.onclick = () => {
        if (!aircraft) return;
        menu.hidePopover();
        onIssue(aircraft.id, intent);
      };
    }
    const compound = intents.filter(
      (intent) => 'actions' in intent && intent.actions.length > 1,
    );
    menu.classList.toggle('fan', canFanOut(intents, compound));
    for (const intent of intents)
      if (!compound.includes(intent)) commandButton(commands, intent);
    if (compound.length) {
      const group = append(commands, 'details', 'compound-clearances');
      group.open = !!compoundWasOpen;
      append(group, 'summary', '', 'Compound clearances');
      const choices = append(group, 'div', 'compound-choices');
      for (const intent of compound) commandButton(choices, intent);
    }
    if (aircraft && !intents.length)
      append(commands, 'span', 'unit', clearanceStatus(aircraft, mode));
    trafficCount.textContent =
      planes.filter(
        (p) =>
          !['parked', 'departed'].includes(p.phase) &&
          (mode !== 'ground' || hasFlightStrip(p, mode)),
      ).length + ' ACTIVE';
  };
}
