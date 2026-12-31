import { buildScheduleWindow, type Mission } from '../scenarios/scenario.ts';
import { MINUTES_PER_DAY } from '../scenarios/window.ts';
import type { RadioFlight, RadioManifest } from '../scenarios/radio.ts';

export function radioManifests(
  missions: ReadonlyMap<string, Mission>,
): [string, string][] {
  const voices = new Map<string, number>();
  for (const mission of missions.values())
    for (const flight of mission.recordedSchedule?.flights ??
      Object.values(mission.fleet)) {
      const name =
        'id' in flight ? (flight.callsign ?? flight.id) : flight.callsign;
      if (!voices.has(name)) voices.set(name, voices.size);
    }
  function rows(mission: Mission): RadioFlight[] {
    return mission.seeds.map(([id, runway]): RadioFlight => {
      const { callsign, arrival } = mission.fleet[id]!;
      const crossings =
        mission.groundRoutes.get(id)?.crossings.map((c) => c.runway) ?? [];
      const ground = mission.groundRadio.get(id);
      const row: RadioFlight = [
        id,
        callsign,
        voices.get(callsign) ?? 0,
        runway,
        !!arrival,
        crossings,
      ];
      if (ground) row[7] = ground;
      return row;
    });
  }
  return [...missions.values()].map((m) => {
    const {
      code,
      city,
      departure,
      departureAliases,
      arrivalTaxiTarget,
      directions,
    } = m.airport;
    const manifest: RadioManifest = {
      airport: {
        code,
        city,
        departure,
        departureAliases,
        arrivalTaxiTarget,
        directions: Object.fromEntries(
          Object.entries(directions).map(([name, d]) => {
            const exits = Object.entries(d.routes?.exits ?? {}).map(
              ([exit, route]) => [
                exit,
                {
                  crossings: route.crossings?.map(({ runway }) => ({ runway })),
                },
              ],
            );
            return [
              name,
              {
                visualApproach: d.visualApproach,
                routes: { exits: Object.fromEntries(exits) },
              },
            ];
          }),
        ),
      },
      arrivals: [...m.arrivalCrossings],
      intersections: [...m.runwayIntersections],
      base: rows(m),
    };
    if (m.recordedSchedule) {
      const times = new Map(
        m.recordedSchedule.flights.map((f) => [f.id, f.second]),
      );
      manifest.assignments = m.recordedSchedule.assignments?.map(
        ({ id, start, minutes }) => ({ id, start, minutes }),
      );
      manifest.schedule = rows(buildScheduleWindow(m, 0, MINUTES_PER_DAY));
      for (const row of manifest.schedule) row[6] = times.get(row[0]);
    }
    return [m.id, JSON.stringify(manifest)];
  });
}
