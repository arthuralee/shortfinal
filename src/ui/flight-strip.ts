import type {
  Aircraft,
  ControlMode,
  FlightStrip,
} from '../simulation/types.ts';
import { clock } from './hud.ts';
import { append } from './dom.ts';
import type { StripGroup } from './flight-board.ts';

interface StripOptions {
  menu: HTMLElement;
  aircraft: Aircraft | undefined;
  mode: ControlMode;
  selected: string | null;
  kind: StripGroup;
  onSelect(id: string): void;
}

const phases: Record<string, [string, string]> = {
  holding: ['HOLD SHORT', 'HOLD'],
  holdingCross: ['HOLD SHORT', 'HOLD'],
  lined: ['LINED UP AND WAITING', 'LUW'],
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

export function groundStatus(aircraft: Aircraft) {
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

export function stripRunway(
  aircraft: FlightStrip,
  live?: Pick<Aircraft, 'crossingRunway'>,
) {
  if (aircraft.phase === 'crossing')
    return live?.crossingRunway ?? aircraft.nextCrossingRunway ?? aircraft.rwy;
  if (aircraft.phase === 'holdingCross')
    return (
      aircraft.holdShortRunway ?? aircraft.nextCrossingRunway ?? aircraft.rwy
    );
  return aircraft.rwy;
}

export function pendingStripMark(
  p?: Pick<
    Aircraft,
    | 'controller'
    | 'phase'
    | 'clear'
    | 'arrival'
    | 'nextCrossingRunway'
    | 'surfacePlan'
  >,
) {
  if (p?.controller !== 'tower') return;
  if (p.phase === 'final' && p.clear !== 'land')
    return 'Landing clearance pending';
  if (p.phase === 'airborne' && !p.arrival) return 'Departure handoff pending';
  if (
    p.phase === 'vacated' &&
    p.arrival &&
    !p.nextCrossingRunway &&
    !p.surfacePlan
  )
    return 'Ground handoff pending';
}

function stripDetails(
  aircraft: FlightStrip,
  { aircraft: live, mode, kind }: StripOptions,
) {
  const [label, state] = stripPhase(aircraft, !!live);
  const callsign = aircraft.callsign ?? aircraft.id;
  const type = aircraft.type ?? '';
  const route = kind === 'arrival' ? aircraft.from : aircraft.to;
  const runway = stripRunway(aircraft, live);
  const departure =
    !aircraft.arrival && runway !== aircraft.rwy ? aircraft.rwy : undefined;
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
  const pending = pendingStripMark(live);
  return {
    label,
    state,
    callsign,
    type,
    route,
    runway,
    departure,
    assignment,
    gateLabel,
    responsibility,
    notice,
    pending,
    accessibleLabel: [
      callsign,
      type,
      route,
      aircraft.scheduledLocal,
      runway && 'runway ' + runway,
      departure && 'departing runway ' + departure,
      gateLabel,
      label,
      pending,
      responsibility && 'with ' + responsibility,
      notice,
    ]
      .filter(Boolean)
      .join(', '),
  };
}

export function renderStrip(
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
    departure,
    assignment,
    gateLabel,
    responsibility,
    notice,
    pending,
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
  if (departure) {
    const target = append(
      runwayCell,
      'small',
      'strip-departure',
      '→' + departure,
    );
    target.title = 'Departing runway ' + departure;
  } else if (assignment) {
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
  status.title = pending ?? label;
  if (pending) status.dataset.pending = 'true';
  status.dataset.state = state;
  if (responsibility)
    append(status, 'small', 'strip-controller', responsibility);
  if (notice) append(strip, 'span', 'strip-request', notice);
  if (live?.lineupAt === undefined || live.clear !== 'lineup') return;
  const start = live.lineupAt;
  const timer = append(status, 'small', 'strip-elapsed');
  timer.title = 'Elapsed since line up and wait clearance';
  return (now: number) => {
    const value = clock(Math.max(0, now - start));
    if (timer.textContent !== value) timer.textContent = value;
  };
}
