# Short Final simulation boundaries

The world, pilot, and motion modules share one clock. Keep aircraft observations on the pre-step snapshot so runway reservations and event order remain independent of aircraft iteration order. The separation lets flight and taxi dynamics evolve independently of clearance and radio behavior.

## Reproducing a shift

For the same mission and simulation revision, `replayShift(tower, shift.recording)` reconstructs a playable Tower shift from its opening state. An optional third argument stops after the commands at a specified tick. The recording holds the scenario or window ID, changes to the simulation step size and accepted commands in order. It omits microphone audio, transcripts and rejected calls. Tests that directly alter aircraft positions or remove queued traffic must reproduce those edits separately.

## Runway boundaries

Brookhaven permits line-up behind a rolling arrival because its departure entry lies upstream of the arrival rollout. Other runway operations still use the occupied-runway rules. The allowance depends on Brookhaven’s layout.

The simulator uses simplified clearance limits and separation distances. Operational rules also account for traffic, wake category, and facility procedures. [FAA departure and separation rules](https://www.faa.gov/air_traffic/publications/atpubs/atc_html/chap3_section_9.html)
