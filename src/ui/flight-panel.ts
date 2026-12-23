import {
  taxiSuggestions,
  type TaxiSuggestionHost,
} from './taxi-suggestions.ts';
import type {
  Aircraft,
  CommandIntent,
  ControlMode,
  FlightStrip,
  Point,
  Shift,
} from '../simulation/types.ts';
import { spokenTaxiway } from '../radio/phraseology/radio-performance.ts';
import { append } from './dom.ts';
import {
  flightBoard,
  hasFlightStrip,
  type StripGroup,
} from './flight-board.ts';
import type { ShiftHost } from '../session/shift-host.ts';

interface StripOptions {
  menu: HTMLElement;
  aircraft: Aircraft | undefined;
  mode: ControlMode;
  selected: string | null;
  kind: StripGroup;
  onSelect(id: string): void;
}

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
  onPreview(path?: readonly Point[]): void;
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

const phases: Record<string, [string, string]> = {
  holding: ['HOLD SHORT', 'HOLD'],
  holdingCross: ['HOLD SHORT', 'HOLD'],
  lined: ['LINE UP', 'LUW'],
  final: ['ON FINAL', 'FIN'],
  gate: ['AT GATE', 'GATE'],
  turning: ['ENTERING RWY', 'ENTR'],
  rolling: ['ON RUNWAY', 'ROLL'],
  exiting: ['EXITING RWY', 'EXIT'],
  airborne: ['AIRBORNE', 'AIR'],
  vacated: ['RWY VACATED', 'CLR'],
  pushing: ['PUSHBACK', 'PUSH'],
  parked: ['AT PARKING', 'PARK'],
  taxi: ['TAXIING', 'TAXI'],
  taxiIn: ['TAXIING', 'TAXI'],
  goaround: ['GO-AROUND', 'G/A'],
  departed: ['HANDED OFF', '—'],
  crossing: ['CROSSING', 'XING'],
  runwaystop: ['STOPPED ON RWY', 'STOP'],
};

function stripPhase(aircraft: FlightStrip, active: boolean): [string, string] {
  if (!active) return ['Scheduled', 'SCH'];
  const hold =
    aircraft.holdShortRunway ??
    (aircraft.phase === 'holdingCross'
      ? aircraft.nextCrossingRunway
      : undefined);
  if (hold) return ['HOLD SHORT OF ' + hold, 'HOLD'];
  if (aircraft.phase === 'final' && aircraft.clear === 'land')
    return ['Land cleared', 'LAND'];
  if (aircraft.phase === 'rolling' && !aircraft.arrival)
    return ['ON RUNWAY', 'T/O'];
  const phase = aircraft.phase ?? '';
  return phases[phase] ?? [phase, '—'];
}

function groundStatus(aircraft: Aircraft) {
  if (aircraft.pushbackHeld) return 'Pushback held';
  if (aircraft.taxiHeld) return 'Taxi held';
  if (aircraft.groundRequest === 'taxi') return 'Requests taxi';
  if (aircraft.groundRequest === 'crossing')
    return (
      'Hold short ' +
      (aircraft.holdShortRunway ?? aircraft.nextCrossingRunway ?? '') +
      ' · crossing requested'
    );
  if (aircraft.groundRequest === 'tower') return 'Ready to contact Tower';
}

function stripDetails(
  aircraft: FlightStrip,
  { aircraft: live, mode, kind }: StripOptions,
) {
  const [label, state] = stripPhase(aircraft, !!live);
  const callsign = aircraft.callsign ?? aircraft.id;
  const type = aircraft.type ?? '';
  const route = kind === 'arrival' ? aircraft.from : aircraft.to;
  const crossing =
    aircraft.phase === 'holdingCross' || aircraft.phase === 'crossing';
  const runway = (crossing && aircraft.nextCrossingRunway) || aircraft.rwy;
  const request = live && mode !== 'tower' ? groundStatus(live) : undefined;
  const responsibility = mode !== 'tower' ? live?.controller : undefined;
  const assignment = aircraft.arrival
    ? aircraft.arrivalGate
    : aircraft.departureGate;
  const gateLabel = assignment?.gate
    ? (assignment.match === 'carrier-time-inferred'
        ? 'Inferred gate '
        : 'Recorded gate ') + assignment.gate
    : assignment
      ? 'Simulated stand (no recorded gate)'
      : undefined;
  const crossingRequest =
    aircraft.arrival && aircraft.crossingRequest
      ? 'Back on Tower · Request crossing ' + aircraft.crossingRequest
      : undefined;
  const notice = request ?? crossingRequest;
  return {
    label,
    state,
    callsign,
    type,
    route,
    runway,
    assignment,
    gateLabel,
    responsibility,
    notice,
    accessibleLabel: [
      callsign,
      type,
      route,
      aircraft.scheduledLocal,
      runway && 'runway ' + runway,
      gateLabel,
      label,
      responsibility && 'with ' + responsibility,
      notice,
    ]
      .filter(Boolean)
      .join(', '),
  };
}

function renderStrip(
  group: HTMLElement,
  aircraft: FlightStrip,
  options: StripOptions,
) {
  const { aircraft: live, selected, kind, onSelect, menu } = options;
  const strip = append(group, 'button', 'strip');
  strip.type = 'button';
  strip.setAttribute('aria-pressed', String(selected === aircraft.id));
  strip.dataset.done = String(aircraft.phase === 'parked');
  strip.dataset.kind = kind;
  strip.dataset.queued = String(!live);
  strip.disabled = !live;
  if (selected === aircraft.id) strip.setAttribute('popovertarget', menu.id);
  strip.onclick = (event) => {
    event.preventDefault();
    const open = selected !== aircraft.id || !menu.matches(':popover-open');
    onSelect(aircraft.id);
    menu.togglePopover(open);
    if (open && !event.detail)
      menu
        .querySelector<HTMLElement>('button:enabled, summary')
        ?.focus({ preventScroll: true });
  };
  const {
    label,
    state,
    callsign,
    type,
    route,
    runway,
    assignment,
    gateLabel,
    responsibility,
    notice,
    accessibleLabel,
  } = stripDetails(aircraft, options);
  strip.setAttribute('aria-label', accessibleLabel);
  const idCell = append(strip, 'span', 'strip-cell strip-ident');
  append(
    idCell,
    'strong',
    '',
    aircraft.stripIdent ?? aircraft.flight ?? callsign,
  );
  append(idCell, 'small', '', type);
  const tripCell = append(strip, 'span', 'strip-cell strip-trip');
  if (route) append(tripCell, 'strong', '', route);
  if (aircraft.scheduledLocal) {
    const time = append(
      tripCell,
      'time',
      'strip-time',
      aircraft.scheduledLocal,
    );
    time.dateTime = aircraft.scheduledLocal;
    time.title = aircraft.operation
      ? 'Recorded operation, local time'
      : 'Scheduled local time';
  }
  const runwayCell = append(
    strip,
    'span',
    'strip-cell strip-runway',
    runway ?? '',
  );
  if (assignment) {
    const gate = append(
      runwayCell,
      'small',
      '',
      assignment.gate
        ? (assignment.match === 'carrier-time-inferred' ? '≈' : '') +
            assignment.gate
        : 'SIM',
    );
    gate.title =
      (gateLabel ?? '') + ' · Representative simulated stand position';
  }
  const status = append(strip, 'span', 'strip-cell strip-state', state);
  status.title = label;
  status.dataset.state = state;
  if (responsibility)
    append(status, 'small', 'strip-controller', responsibility);
  if (notice) append(strip, 'span', 'strip-request', notice);
}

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
  return (aircraft.callsign ?? aircraft.id) + ' · ' + status;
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
  route: NonNullable<ReturnType<ShiftHost['previewTaxi']>>,
  preview: FlightPanelActions['onPreview'],
) {
  const detail = route.crossings.length
    ? 'Crossings · ' + route.crossings.join(' / ')
    : 'No runway crossings';
  append(button, 'small', 'taxi-crossings', detail);
  button.onpointerenter = button.onfocus = () => preview(route.taxi);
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
  let previousSignature: { shift: Shift; value: string } | undefined;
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
        p.controller,
        p.holdShortRunway,
        p.nextCrossingRunway,
        p.groundHandoff,
        p.crossingRequest,
        p.groundRequest,
        p.taxiHeld,
        p.pushbackHeld,
      ]),
    ]);
    if (
      previousSignature?.shift === shift &&
      previousSignature.value === signature
    )
      return;
    const compoundWasOpen =
      previousSignature?.shift === shift &&
      commands.dataset.selected === selected &&
      commands.querySelector('details')?.open;
    previousSignature = { shift, value: signature };

    const board = flightBoard(shift);
    strips.replaceChildren();
    boardDate.textContent = tower.mission.boardDate;
    for (const [kind, title] of [
      ['arrival', 'Arrivals'],
      ['departure', 'Departures'],
    ] as const) {
      const group = append(strips, 'section', 'strip-group');
      group.dataset.kind = kind;
      append(group, 'h3', 'strip-heading', title);
      for (const row of board[kind]) {
        renderStrip(group, row, {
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
      }
      if (!board[kind].length) append(group, 'p', 'strip-empty', 'None');
    }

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
