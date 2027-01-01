# Short Final simulation boundaries

The world, pilot, and motion modules share one clock. Keep aircraft observations on the pre-step snapshot so runway reservations and event order remain independent of aircraft iteration order. The separation lets flight and taxi dynamics evolve independently of clearance and radio behavior.

## Reproducing a shift

For the same mission and simulation revision, `replayShift(tower, shift.recording)` reconstructs a shift from its opening state. An optional third argument stops after the commands at a specified tick. The recording preserves the position, seed, shift options, changes to the simulation step size, accepted commands and relevant pilot exchanges. It omits microphone audio and the controller's original words. Use the separate transcript and radio diagnostics to investigate rejected calls or what the player heard. Tests that directly alter aircraft positions or remove queued traffic must reproduce those edits separately.

## From clearance to movement

Consider “Exit at Delta, cross runway 28 left, contact Ground.” The player needs to know immediately that the pilot understood all three parts. The aircraft may still be rolling when the pilot finishes speaking.

1. **Acceptance.** Validate the whole instruction against the current aircraft and traffic. Record one command and queue one complete readback. Repeating the same instruction while the readback is pending leaves that reply in place. An accepted revision replaces it. A rejected revision leaves it intact.
2. **Delivery.** With pilot audio enabled, the aircraft continues under its previous clearance until the readback finishes or the radio falls back to text. Recheck feasibility before applying the change. The aircraft may already have turned onto Delta, missed the exit or encountered a blockage. Only a matching turn can satisfy the exit clause. Report an inability to comply if needed. Text-only play can apply the command immediately. “Disregard last transmission” and “cancel takeoff clearance” take effect immediately when accepted.
3. **Execution.** Start the crossing at the appropriate hold point and transfer after clearing the runway. Keep the remaining actions available for amendment. A later step never adds a player command or repeats the original readback.

For replay, `tick` records acceptance and `readbackTick` records when a deferred instruction can take effect. An omitted readback tick means immediate execution. A null value can also belong to a superseded command. Check `pendingReadbacks` at the tick in question before diagnosing a stuck aircraft. Replay reproduces the timing of movement without replaying sound.

## Continuous traffic

Recorded movements use local schedule time. Check-in and taxi start times can precede the recorded day. Continuous operation repeats these spawn times on a linear 24-hour clock, including on daylight saving dates. The day in a flight ID refers to its scheduled movement. The simulation clock and replay ticks never reset at midnight.

Only the next hour of new traffic, unresolved flights and returning missed approaches need live strip state. The simulator trims recent events separately from the full transcript and replay inputs retained for download. The timetable and radio permissions keep a single day of templates. A scheduled assignment can delay departure admission without changing the recorded movement time or introducing a second source of flight data.

## Aircraft performance

Tower looks up the scheduled type in `src/aircraft/performance.ts`. Each type inherits representative dry-runway speeds and rates, with variant overrides and dimensions in metres. A missing type uses the mission's fallback approach speed and generic narrowbody handling. A substitute mesh or livery never supplies performance.

A turnoff is reachable when the remaining distance is sufficient to brake to the lower of the aircraft's exit speed and the turn limit from the taxiway trace. The pilot can refuse an unreachable exit without replacing the active clearance. A reachable turnoff can still be blocked by traffic. If no turnoff remains, the aircraft brakes straight ahead.

ICAO wake categories are descriptive only. They have no effect on spacing, clearances, warnings or scores.

## Runway boundaries

While two aircraft occupy the same protected runway area, the simulator checks their remaining paths under the current clearances. Lineup ends at the waiting point. Takeoff extends down the runway. An arrival follows its selected exit or brakes to a stop if none is reachable. Paths that come within the 80 m surface spacing buffer before leaving the runway area count as a potential conflict, even if one aircraft may clear first. A close pass for scoring requires less than 65 m of actual 3D separation and at least one aircraft moving at 15 m/s or faster. The pair must separate by 90 m before it can incur another close-pass penalty. Actual separation below 45 m in three dimensions ends the shift anywhere on the field.

Runway occupancy and crossing authority use the active airport geometry and the aircraft’s current clearance. A departure may receive several consecutive crossings in one clearance. Each must follow the route in order, and any final hold must name the next runway. The pilot reads back the full instruction once. Each crossing becomes active when the aircraft reaches that hold point. An arrival handed to Ground before a required crossing returns to Tower at the hold line. The pilot waits for explicit crossing clearance and a new Ground handoff, which Tower can combine in one instruction.

The simulator uses simplified clearance limits and separation distances. Operational rules also account for traffic, wake category, and facility procedures. [FAA departure and separation rules](https://www.faa.gov/air_traffic/publications/atpubs/atc_html/chap3_section_9.html)

## Shift ownership

The browser submits click intents and final speech to the same local [shift host](src/session/shift-host.ts). It advances the simulation at 20 Hz, keeps the fractional remainder and ignores elapsed time while paused. The Tower seat handles runway clearances. In Tower mode, Ground is simulated. In Ground mode, the player handles surface movement and transfers active runway crossings to simulated Tower. Combined mode leaves both positions manual, with separate frequencies and a simultaneous transmit option. Disconnecting Ground releases outstanding pushback holds in stable order.

Each submission carries a seat connection, increasing command ID and expected tick. Reconnecting invalidates the old connection. Accepting a handoff transfers the seat and preserves pending aircraft instructions. The host sequences accepted changes and exposes a detached snapshot for a reconnect. Its replay uses the same mission and rules, tick cadence and accepted intents, including automated releases. Speech playback, rejected inputs and controller identity are outside the physical replay. Actor names are local labels. The host has no network transport or account authentication.
