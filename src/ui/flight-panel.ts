import type {
  Aircraft,
  CommandIntent,
  FlightStrip,
  Shift,
} from '../simulation/types.ts';
import { spokenTaxiway } from '../radio/phraseology/radio-performance.ts';
import { append } from './dom.ts';
import { flightBoard, type StripGroup } from './flight-board.ts';
import type { ShiftHost } from '../session/shift-host.ts';

interface StripOptions {
  active: boolean;
  selected: string | null;
  kind: StripGroup;
  onSelect(id: string): void;
}

interface FlightPanelElements {
  strips: HTMLElement;
  commands: HTMLElement;
  selectedLabel: HTMLElement;
  boardDate: HTMLElement;
  trafficCount: HTMLElement;
}

interface FlightPanelActions {
  onSelect(id: string): void;
  onIssue(id: string, intent: CommandIntent): void;
  onInspect(aircraft: Aircraft): void;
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
};

export function aircraftDescription(aircraft: FlightStrip) {
  return aircraft.strip || aircraft.type || '';
}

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

function stripRunway(aircraft: FlightStrip) {
  const request =
    aircraft.arrival && aircraft.crossingRequest
      ? 'Back on Tower · Request crossing ' + aircraft.crossingRequest
      : undefined;
  const runway =
    aircraft.arrival &&
    (aircraft.phase === 'holdingCross' || aircraft.phase === 'crossing')
      ? aircraft.nextCrossingRunway
      : aircraft.rwy;
  return { runway, request };
}

function renderStrip(
  group: HTMLElement,
  aircraft: FlightStrip,
  { active, selected, kind, onSelect }: StripOptions,
) {
  const strip = append(group, 'button', 'strip');
  strip.type = 'button';
  strip.setAttribute('aria-pressed', String(selected === aircraft.id));
  strip.dataset.done = String(aircraft.phase === 'parked');
  strip.dataset.kind = kind;
  strip.dataset.queued = String(!active);
  strip.disabled = !active;
  strip.onclick = () => onSelect(aircraft.id);

  const [label, state] = stripPhase(aircraft, active);
  const callsign = aircraft.callsign ?? aircraft.id;
  const type = aircraft.type ?? '';
  const route = kind === 'arrival' ? aircraft.from : aircraft.to;
  const { runway, request } = stripRunway(aircraft);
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
  strip.setAttribute(
    'aria-label',
    [
      callsign,
      type,
      route,
      aircraft.scheduledLocal,
      runway && 'runway ' + runway,
      gateLabel,
      label,
      request,
    ]
      .filter(Boolean)
      .join(', '),
  );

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
  if (request) append(strip, 'span', 'strip-request', request);
}

function clearanceStatus(aircraft: Aircraft) {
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

export function createFlightPanel(
  {
    strips,
    commands,
    selectedLabel,
    boardDate,
    trafficCount,
  }: FlightPanelElements,
  { onSelect, onIssue, onInspect }: FlightPanelActions,
) {
  let previousSignature: { shift: Shift; value: string } | undefined;
  function commandLabel(intent: CommandIntent) {
    if ('action' in intent) return labels[intent.action] ?? intent.action;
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
      tower: Pick<ShiftHost, 'mission' | 'actionOptions'>;
    },
  ) {
    const planes = Object.values(shift.planes);
    const aircraft = selected ? shift.planes[selected] : undefined;
    const intents = aircraft ? tower.actionOptions(aircraft) : [];
    const signature = JSON.stringify([
      selected,
      started,
      paused,
      shift.finished,
      intents,
      planes.map((p) => [
        p.id,
        p.phase,
        p.clear,
        p.controller,
        p.holdShortRunway,
        p.nextCrossingRunway,
        p.groundHandoff,
        p.crossingRequest,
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
          active: Boolean(shift.planes[row.id]),
          selected,
          kind,
          onSelect,
        });
      }
      if (!board[kind].length) append(group, 'p', 'strip-empty', 'None');
    }

    commands.dataset.selected = selected ?? '';
    commands.replaceChildren();
    selectedLabel.textContent = aircraft
      ? (aircraft.callsign ?? aircraft.id) +
        (aircraft.crossingRequest
          ? (aircraft.arrival
              ? ' · Pilot requests crossing runway '
              : ' · Ground requests crossing runway ') +
            aircraft.crossingRequest
          : ' · click controls')
      : '';
    const disabled = !started || paused || shift.finished;
    function commandButton(
      parent: HTMLElement,
      intent: CommandIntent,
      label = commandLabel(intent),
    ) {
      const button = append(parent, 'button', '', label);
      button.disabled = disabled;
      button.type = 'button';
      button.onclick = () => {
        if (aircraft) onIssue(aircraft.id, intent);
      };
    }
    const compound = intents.filter(
      (intent) => 'actions' in intent && intent.actions.length > 1,
    );
    for (const intent of intents)
      if (!compound.includes(intent)) commandButton(commands, intent);
    if (started && aircraft && !shift.finished) {
      append(commands, 'button', '', 'Inspect 3D').onclick = () =>
        onInspect(aircraft);
    }
    if (compound.length) {
      const menu = append(commands, 'details', 'compound-clearances');
      menu.open = !!compoundWasOpen;
      append(menu, 'summary', '', 'Compound clearances');
      const choices = append(menu, 'div', 'compound-choices');
      for (const intent of compound) commandButton(choices, intent);
    }
    if (aircraft && !intents.length)
      append(commands, 'span', 'unit', clearanceStatus(aircraft));
    trafficCount.textContent =
      planes.filter((p) => !['parked', 'departed'].includes(p.phase)).length +
      ' ACTIVE';
  };
}
