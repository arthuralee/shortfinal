import type {
  Aircraft,
  CommandIntent,
  FlightStrip,
  Shift,
} from '../game/types.ts';
import { spokenTaxiway } from '../radio/radio-performance.ts';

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
import { append } from './dom.ts';
import { flightBoard, type StripGroup } from '../game/flight-board.ts';
import { available, followChoices, labels, OPS } from '../game/sim.ts';
import { session } from '../game/session.ts';

const airlines = {
  UNITED: ['UAL', 'B738', 'DEPARTURE'],
  JETBLUE: ['JBU', 'A320', 'ARRIVAL'],
  DELTA: ['DAL', 'BCS1', 'DEPARTURE'],
  AMERICAN: ['AAL', 'A319', 'ARRIVAL'],
  SINGAPORE: ['SIA'],
  AIRPORT: ['OPS', 'OPS', 'FIELD VEHICLE'],
};

export function aircraftDescription(aircraft: FlightStrip) {
  const [, type, role] =
    airlines[(aircraft.callsign ?? aircraft.id).split(' ')[0]] ?? [];
  return aircraft.strip || (type ? type + ' · ' + role : '');
}

const phases = {
  taxiIn: ['TAXI TO HOLD', 'TAXI'],
  lineupwait: ['LINE-UP CLEARED', 'LUW'],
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
  ramp: ['ON APRON', 'RAMP'],
  parked: ['AT PARKING', 'PARK'],
  taxi: ['TAXIING', 'TAXI'],
  goaround: ['GO-AROUND', 'G/A'],
  departed: ['HANDED OFF', '—'],
  crossing: ['CROSSING', 'XING'],
  crossed: ['CLEAR', 'CLR'],
  stopped: ['HELD', 'HOLD'],
  braking: ['STOPPING', 'BRAK'],
  runwaystop: ['STOPPED ON RWY', 'STOP'],
  vehiclehold: ['HOLD SHORT', 'HOLD'],
  taxicrosshold: ['HOLD SHORT · CHARLIE', 'HOLD'],
  resequence: ['RESEQUENCING', 'SEQ'],
};

function stripPhase(aircraft: FlightStrip, active: boolean) {
  if (!active) return ['Scheduled', 'SCH'];
  const hold =
    aircraft.holdShortRunway ??
    (aircraft.phase === 'holdingCross'
      ? aircraft.nextCrossingRunway
      : undefined);
  if (hold) return ['HOLD SHORT OF ' + hold, 'HOLD'];
  if (aircraft.phase === 'final' && aircraft.clear === 'land')
    return ['Land cleared', 'LAND'];
  if (aircraft.phase === 'rolling' && aircraft.kind !== 'landing')
    return ['ON RUNWAY', 'T/O'];
  return phases[aircraft.phase] || [aircraft.phase, '—'];
}

function renderStrip(
  group: HTMLElement,
  aircraft: FlightStrip,
  { active, selected, kind, onSelect }: StripOptions,
) {
  const strip = append(group, 'button', 'strip');
  strip.type = 'button';
  strip.setAttribute('aria-pressed', String(selected === aircraft.id));
  strip.dataset.done = String(['parked', 'crossed'].includes(aircraft.phase));
  strip.dataset.kind = kind;
  strip.dataset.queued = String(!active);
  strip.disabled = !active;
  strip.onclick = () => onSelect(aircraft.id);

  const [label, state] = stripPhase(aircraft, active);
  const callsign = aircraft.callsign ?? aircraft.id;
  const [carrier, flightNo] = callsign.split(' ');
  const [code = carrier, defaultType = ''] = airlines[carrier] ?? [];
  const type = aircraft.type || defaultType;
  const route = kind === 'arrival' ? aircraft.from : aircraft.to;
  const runway = aircraft.rwy || '27';
  const assignment = aircraft.departureGate;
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
      'runway ' + runway,
      gateLabel,
      label,
    ]
      .filter(Boolean)
      .join(', '),
  );

  const idCell = append(strip, 'span', 'strip-cell strip-ident');
  append(idCell, 'strong', '', code + flightNo);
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
  const runwayCell = append(strip, 'span', 'strip-cell strip-runway', runway);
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
    gate.title = gateLabel + ' · Representative simulated stand position';
  }
  const status = append(strip, 'span', 'strip-cell strip-state', state);
  status.title = label;
  status.dataset.state = state;
  if (aircraft.follow && aircraft.phase === 'final')
    append(strip, 'small', 'follow-note', 'Follow ' + aircraft.follow);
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
  let previousSignature;
  function commandLabel(intent: CommandIntent) {
    if ('action' in intent) return labels[intent.action];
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
    }: { selected: string | null; started: boolean; paused: boolean },
  ) {
    const tower = shift.airport ? session(shift.mode) : null;
    const planes = Object.values(shift.planes);
    const aircraft = shift.planes[selected];
    const leads = aircraft && !tower ? followChoices(shift, selected) : [];
    const intents: CommandIntent[] = !aircraft
      ? []
      : tower
        ? tower.actionOptions(aircraft)
        : available(aircraft)
            .filter((action) => action !== 'land' || aircraft.clear !== 'land')
            .map((action) => ({ action }));
    const signature = JSON.stringify([
      selected,
      started,
      paused,
      shift.finished,
      leads,
      intents,
      planes.map((p) => [
        p.id,
        p.phase,
        p.clear,
        p.follow,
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
    boardDate.textContent = tower?.mission.boardDate ?? '';
    for (const [kind, title] of [
      ['arrival', 'Arrivals'],
      ['departure', 'Departures'],
      ['vehicle', 'Ground'],
    ] as const) {
      if (kind === 'vehicle' && !board[kind].length) continue;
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
      ? (aircraft.callsign ?? selected) +
        (aircraft.controller === 'ground' && aircraft.crossingRequest
          ? ' · Ground requests crossing runway ' + aircraft.crossingRequest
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
      button.onclick = () => onIssue(selected, intent);
    }
    const compound = intents.filter(
      (intent) => 'actions' in intent && intent.actions.length > 1,
    );
    for (const intent of intents)
      if (!compound.includes(intent)) commandButton(commands, intent);
    for (const lead of leads) {
      for (const action of aircraft.clear === 'land'
        ? ['follow']
        : ['follow', 'followLand']) {
        commandButton(
          commands,
          { action, destination: lead },
          'Follow ' + lead + (action === 'follow' ? '' : ' & clear to land'),
        );
      }
    }
    if (started && aircraft && selected !== OPS && !shift.finished) {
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
    if (aircraft && !intents.length && !leads.length)
      append(
        commands,
        'span',
        'unit',
        aircraft.controller === 'ground'
          ? 'With Ground'
          : aircraft.phase === 'goaround'
            ? 'Contact departure once clear of the runway'
            : 'No clearance available',
      );
    trafficCount.textContent =
      planes.filter((p) => !['parked', 'crossed', 'departed'].includes(p.phase))
        .length + ' ACTIVE';
  };
}
