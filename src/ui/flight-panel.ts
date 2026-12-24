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
import { groundStatus, renderStrip } from './flight-strip.ts';
import { append } from './dom.ts';
import { flightBoard, hasFlightStrip } from './flight-board.ts';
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
  onSelect(id: string): void;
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
  const entry =
    aircraft.departureEntry &&
    aircraft.groundRequest !== 'taxi' &&
    !['gate', 'pushing', 'airborne'].includes(aircraft.phase)
      ? ' · ' + aircraft.rwy + ' at ' + aircraft.departureEntry
      : '';
  return (aircraft.callsign ?? aircraft.id) + ' · ' + status + entry;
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
  menu.addEventListener('beforetoggle', (e) => {
    if (e.newState === 'closed') {
      onPreview();
      commands.querySelector('details')?.removeAttribute('open');
      commands.scrollTop = 0;
      if (menu.contains(document.activeElement))
        strips
          .querySelector<HTMLElement>('[aria-pressed="true"]')
          ?.focus({ preventScroll: true });
    }
  });
  const groups = {
    arrival: append(strips, 'section', 'strip-group'),
    departure: append(strips, 'section', 'strip-group'),
  };
  const clocks: ((now: number) => void)[] = [];
  let previousSignature: { shift: Shift; value: string } | undefined;
  function renderGroups(
    shift: Shift,
    mode: ControlMode,
    selected: string | null,
    aircraft?: Aircraft,
  ) {
    clocks.length = 0;
    const board = flightBoard(shift);
    for (const [kind, title] of [
      ['arrival', 'Arrivals'],
      ['departure', 'Departures'],
    ] as const) {
      const group = groups[kind];
      group.replaceChildren();
      group.dataset.kind = kind;
      append(group, 'h3', 'strip-heading', title);
      for (const row of board[kind]) {
        const tick = renderStrip(group, row, {
          menu,
          aircraft: shift.planes[row.id],
          mode,
          selected,
          kind,
          onSelect: (id) => {
            if (id === selected && aircraft?.groundRequest === 'taxi')
              previousSignature = undefined;
            onSelect(id);
          },
        });
        if (tick) {
          tick(shift.t);
          clocks.push(tick);
        }
      }
      if (!board[kind].length) append(group, 'p', 'strip-empty', 'None');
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
