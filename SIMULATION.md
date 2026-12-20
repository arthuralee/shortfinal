# Short Final simulation boundaries

The world, pilot, and motion modules share one clock. Keep aircraft observations on the pre-step snapshot so runway reservations and event order remain independent of aircraft iteration order. The separation lets flight and taxi dynamics evolve independently of clearance and radio behavior.

## Reproducing a shift

For the same mission and simulation revision, `replayShift(tower, shift.recording)` reconstructs a playable Tower shift from its opening state. An optional third argument stops after the commands at a specified tick. The recording holds the scenario or window ID, changes to the simulation step size and accepted commands in order. It omits microphone audio, transcripts and rejected calls. Tests that directly alter aircraft positions or remove queued traffic must reproduce those edits separately.

## Aircraft performance

Tower looks up the scheduled type in `src/game/aircraft-performance.ts`. Each type inherits representative dry-runway speeds and rates, with variant overrides and dimensions in metres. A missing type uses the mission's fallback approach speed and generic narrowbody handling. A substitute mesh or livery never supplies performance. Brookhaven keeps its authored training parameters.

A turnoff is reachable when the remaining distance is sufficient to brake to the lower of the aircraft's exit speed and the turn limit from the taxiway trace. The pilot can refuse an unreachable exit without replacing the active clearance. A reachable turnoff can still be blocked by traffic. If no turnoff remains, the aircraft brakes straight ahead.

ICAO wake categories are descriptive only. They have no effect on spacing, clearances, warnings or scores. The existing 45 m proximity test and runway occupancy rules are unchanged.

## Runway boundaries

Brookhaven permits line-up behind a rolling arrival because its departure entry lies upstream of the arrival rollout. Other runway operations still use the occupied-runway rules. The allowance depends on Brookhaven’s layout.

The simulator uses simplified clearance limits and separation distances. Operational rules also account for traffic, wake category, and facility procedures. [FAA departure and separation rules](https://www.faa.gov/air_traffic/publications/atpubs/atc_html/chap3_section_9.html)
