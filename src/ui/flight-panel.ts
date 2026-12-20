import type { Aircraft, FlightStrip, Shift } from '../game/types.ts';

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
  onIssue(id: string, action: string, lead?: string): void;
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
  return function render(
    shift: Shift,
    {
      selected,
      started,
      paused,
    }: { selected: string | null; started: boolean; paused: boolean },
  ) {
    const tower = shift.airport ? session(shift.mode) : null;
    const controls = tower ? tower.available : available;
    const planes = Object.values(shift.planes);
    const aircraft = shift.planes[selected];
    const leads = aircraft && !tower ? followChoices(shift, selected) : [];
    const signature = JSON.stringify([
      selected,
      started,
      paused,
      shift.finished,
      leads,
      planes.map((p) => [
        p.id,
        p.phase,
        p.clear,
        p.follow,
        p.controller,
        p.holdShortRunway,
        p.nextCrossingRunway,
        p.groundHandoff,
        p.phase === 'rolling' && p.kind === 'landing' ? controls(p) : null,
      ]),
    ]);
    if (
      previousSignature?.shift === shift &&
      previousSignature.value === signature
    )
      return;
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

    commands.replaceChildren();
    selectedLabel.textContent = aircraft
      ? (aircraft.callsign ?? selected) + ' · click controls'
      : '';
    const actions = aircraft
      ? controls(aircraft).filter(
          (action) => action !== 'land' || aircraft.clear !== 'land',
        )
      : [];
    const disabled = !started || paused || shift.finished;
    for (const action of actions) {
      const button = append(
        commands,
        'button',
        '',
        tower && action === 'cross'
          ? 'Cross runway ' +
              (aircraft.holdShortRunway ?? aircraft.nextCrossingRunway)
          : labels[action],
      );
      button.disabled = disabled;
      button.onclick = () => onIssue(selected, action);
    }
    for (const lead of leads) {
      for (const action of aircraft.clear === 'land'
        ? ['follow']
        : ['follow', 'followLand']) {
        const button = append(
          commands,
          'button',
          '',
          'Follow ' + lead + (action === 'follow' ? '' : ' & clear to land'),
        );
        button.disabled = disabled;
        button.onclick = () => onIssue(selected, action, lead);
      }
    }
    if (started && aircraft && selected !== OPS && !shift.finished) {
      append(commands, 'button', '', 'Inspect 3D').onclick = () =>
        onInspect(aircraft);
    }
    if (aircraft && !actions.length && !leads.length)
      append(
        commands,
        'span',
        'unit',
        aircraft.controller === 'ground'
          ? 'With Ground'
          : 'No clearance available',
      );
    trafficCount.textContent =
      planes.filter((p) => !['parked', 'crossed', 'departed'].includes(p.phase))
        .length + ' ACTIVE';
  };
}
