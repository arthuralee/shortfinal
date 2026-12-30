import { airports } from '../airports/catalog.ts';
import { defaultMission, missions } from '../scenarios/missions.ts';
import { session } from '../session/registry.ts';
import type { FlightStrip, Shift } from '../simulation/types.ts';
import { $, element, setFacts } from './dom.ts';

const day = 24 * 60 * 60;
const directions = [
  ['arrival', 'Arrival'],
  ['departure', 'Departure'],
];
const pad = (value: number) => String(value).padStart(2, '0');
function elapsed(seconds: number) {
  const tenths = Math.round(seconds * 10);
  return `${pad(Math.floor(tenths / 600))}:${pad(Math.floor(tenths / 10) % 60)}${tenths % 10 ? '.' + (tenths % 10) : ''}`;
}
const clock = (seconds: number) =>
  `${pad(Math.floor(seconds / 3600) % 24)}:${elapsed(seconds % 3600)}`;
const movement = (flight: FlightStrip) =>
  flight.arrival ? 'arrival' : 'departure';
type ScheduledFlight = FlightStrip & {
  local: string;
  gap: string;
  rowId: string;
};

export function createScenarioInspector(onChange: () => void) {
  const scenario = $<HTMLSelectElement>('scenario-mode');
  const directionFilter = $<HTMLSelectElement>('scenario-movement');
  const runwayFilter = $<HTMLSelectElement>('scenario-runway');
  const timeline = $('scenario-timeline');
  const rows = $('scenario-flights');
  const detail = $('scenario-flight');
  let requestedRunway: string | null;
  scenario.replaceChildren(
    ...[...missions.values()].map(
      ({ title, id, airport }) =>
        new Option(
          airports.size > 1 ? `${title} (${airport.code})` : title,
          id,
        ),
    ),
  );

  function drawTimeline(
    state: Shift,
    runways: string[],
    visibleFlights: ScheduledFlight[],
  ) {
    timeline.replaceChildren();
    const interval = state.shiftDuration > 600 ? 900 : 60;
    const ticks = [
      0,
      ...Array.from({ length: 4 }, (_, index) => interval * (index + 1)).filter(
        (tick) => tick < state.shiftDuration - interval / 2,
      ),
      state.shiftDuration,
    ];
    const position = (due: number) => `${(100 * due) / state.shiftDuration}%`;
    const axis = element('div', null, 'timeline-row');
    const scale = element('div', null, 'timeline-scale');
    for (const tick of ticks) {
      const label = element('span', `+${elapsed(tick)}`, 'timeline-tick');
      label.style.left = position(tick);
      scale.append(label);
    }
    axis.append(element('span', 'Elapsed', 'timeline-label'), scale);
    timeline.append(axis);

    for (const runway of runways) {
      const group = element('div', null, 'timeline-runway');
      for (const [kind, label] of directions) {
        const lane = element('div', null, 'timeline-row');
        const track = element('div', null, 'timeline-track');
        const flights = visibleFlights.filter(
          (flight) => flight.rwy === runway && movement(flight) === kind,
        );
        for (const tick of ticks) {
          const guide = element('span', null, 'timeline-guide');
          guide.style.left = position(tick);
          track.append(guide);
        }
        for (const flight of flights) {
          const info = `${flight.callsign ?? flight.id} · ${label} · ${flight.rwy} · +${elapsed(flight.due ?? 0)} · ${flight.local}`;
          const marker = element('button', null, `timeline-marker ${kind}`);
          marker.type = 'button';
          marker.style.left = position(flight.due ?? 0);
          marker.title = info;
          marker.setAttribute('aria-label', info);
          marker.setAttribute('aria-pressed', 'false');
          marker.addEventListener('click', () => {
            timeline
              .querySelector('[aria-pressed="true"]')
              ?.setAttribute('aria-pressed', 'false');
            marker.setAttribute('aria-pressed', 'true');
            rows
              .querySelector('.selected-flight')
              ?.classList.remove('selected-flight');
            document
              .getElementById(flight.rowId)
              ?.classList.add('selected-flight');
            detail.textContent = info;
          });
          track.append(marker);
        }
        lane.append(
          element('span', `${runway} ${label}`, 'timeline-label'),
          track,
        );
        group.append(lane);
      }
      timeline.append(group);
    }
  }

  function render() {
    const mission = missions.get(scenario.value) ?? defaultMission;
    const state = session(mission.id).fresh();
    const previous = new Map();
    const flights = state.schedule
      .map((flight) => ({ ...flight, due: flight.due ?? 0 }))
      .sort((a, b) => a.due - b.due)
      .map((flight, index) => {
        const seconds = state.clockStart + flight.due;
        const before = previous.get(flight.rwy);
        previous.set(flight.rwy, flight.due);
        return {
          ...flight,
          local: clock(seconds) + (seconds >= day ? ' next day' : ''),
          gap: before === undefined ? '—' : elapsed(flight.due - before),
          rowId: `scheduled-flight-${index}`,
        };
      });
    const runways = [...previous.keys()].sort();
    const runway = requestedRunway ?? runwayFilter.value;
    requestedRunway = null;
    runwayFilter.replaceChildren(
      new Option('All runways', 'all'),
      ...runways.map((name) => new Option(name, name)),
    );
    runwayFilter.value = runways.includes(runway) ? runway : 'all';
    const matching = flights.filter(
      (flight) =>
        (directionFilter.value === 'all' ||
          directionFilter.value === movement(flight)) &&
        (runwayFilter.value === 'all' || runwayFilter.value === flight.rwy),
    );

    const arrivals = flights.filter((flight) => flight.arrival).length;
    setFacts('scenario-counts', [
      ['Arrivals', String(arrivals)],
      ['Departures', String(flights.length - arrivals)],
      ['Active at start', String(Object.keys(state.planes).length)],
    ]);
    $('scenario-airport').textContent =
      mission.airport.city + ' · ' + mission.airport.code;
    const end = state.clockStart + state.shiftDuration;
    $('scenario-period').textContent =
      `${clock(state.clockStart)}–${clock(end)} ${mission.airport.code} local${end >= day ? ' (ends next day)' : ''}`;
    const note = $('scenario-note');
    note.textContent = mission.scheduleNote ?? '';
    note.hidden = !mission.scheduleNote;
    $('scenario-visible').textContent =
      `${matching.length} of ${flights.length} flights · in spawn order`;
    detail.textContent = matching.length
      ? 'Select a marker to see its flight and spawn time.'
      : 'No flights match these filters.';
    drawTimeline(state, runways, matching);

    rows.replaceChildren(
      ...matching.map((flight) => {
        const row = element('tr');
        row.id = flight.rowId;
        const callsign = element('th', flight.callsign ?? flight.id);
        callsign.scope = 'row';
        if (!flight.due)
          callsign.append(element('small', 'At start', 'subtle'));
        const kind = movement(flight);
        row.append(
          callsign,
          element(
            'td',
            flight.arrival ? 'Arrival' : 'Departure',
            `movement ${kind}`,
          ),
          element('td', `${flight.from} → ${flight.to}`),
          element('td', flight.type),
          element('td', flight.rwy),
          element('td', `+${elapsed(flight.due)}`),
          element('td', flight.local),
        );
        row.append(
          element(
            'td',
            flight.second === undefined
              ? (flight.scheduledLocal ?? '—')
              : clock(flight.second),
          ),
        );
        row.append(element('td', flight.gap));
        return row;
      }),
    );
  }

  for (const control of [scenario, directionFilter, runwayFilter]) {
    control.addEventListener('change', () => {
      render();
      onChange();
    });
  }

  return {
    render,
    readParams(params: URLSearchParams) {
      const mode = params.get('scenario');
      scenario.value = mode && missions.has(mode) ? mode : defaultMission.id;
      const kind = params.get('movement') ?? 'all';
      directionFilter.value = directions.some(([value]) => value === kind)
        ? kind
        : 'all';
      requestedRunway = params.get('runway') ?? 'all';
    },
    writeParams(params: URLSearchParams) {
      params.set('scenario', scenario.value);
      if (directionFilter.value !== 'all')
        params.set('movement', directionFilter.value);
      if (runwayFilter.value !== 'all')
        params.set('runway', runwayFilter.value);
    },
  };
}
