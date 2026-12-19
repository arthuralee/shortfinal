# Short Final simulation boundaries

The browser advances one shared clock with 50 ms steps. Each tick adds scheduled traffic, derives observations from one pre-step snapshot, asks each pilot for a motion target, integrates a private aircraft draft, then commits all drafts and evaluates world events. The aircraft map's insertion order has no effect on the result.

- `src/game/sim.ts` owns the world and commit: scenario seeding, runway reservations, neighboring traffic, time, score, and event history. Same-tick runway contenders are resolved from the shared snapshot, with the closer arrival first.
- `src/game/pilot.ts` owns decisions: accept or decline a typed clearance, produce a readback, and translate phase and current observations into motion targets. It can choose a route or a go-around, but it does not write position, heading, or speed.
- `src/game/aircraft-dynamics.ts` owns motion: consume a target, advance the private draft, report motion outcomes, and apply motion transitions (for example, entering ground-motion mode at an exit). It does not read command names or choose which runway/exit to use.
- `src/airports/brookhaven/layout.ts` and `src/game/phraseology.ts` are supporting data and input normalization, not extra tick stages. Typed and voice-derived commands enter the same world command boundary.

There are no separate timers for the three layers. This is still a simplified procedural motion model. The separation supports better flight and taxi dynamics without changing clearance or radio behavior.

## Radio performance
A clearance still belongs to the pilot rules. The radio formatter spells the callsign separately from the runway or frequency. United 2083 is read as “United twenty eighty-three”; the controller parser accepts both that and the digit-by-digit form. The server selects a bounded delivery direction (check-in, readback, clarification, unable or go-around) from the approved transmission, then adds pauses without changing its words. The existing OpenAI voice renders it and the VHF filter runs afterward. The provider transcript is checked for the content of the readback, not proof of its prosody.

## Routine traffic sequences
- In Sequence starts two appearances on the same visual approach. Follow names a specific visible lead and adjusts approach speed gradually within bounds. It does not clear the follower to land. Only a distinct clearance or the combined follow-and-land call does so. The same short-final runway reservation still applies. Loss of traffic is reported, not silently converted to a different lead.
- One supported compound taxi clearance takes a ramp or vacated aircraft to North Parking via Alpha and the Charlie crossing. Taxi to the south hold line, arbitrate runway access there, then physically cross and park. The first aircraft on short final takes priority. No teleport, generic taxi scripting, or arbitrary multi-command grammar.

### Line up and wait behind a landed arrival
The departure can enter the runway to line up behind a single arrival that is on the ground, rolling or exiting, and has passed the game’s touchdown threshold. Brookhaven's entry path remains upstream of the rollout. The overlap applies only to that arrival/departure pair; the runway remains occupied for takeoff, crossing, and other arrivals. A lined-up departure waits for an explicit takeoff clearance. This is a rule for Brookhaven's simulated geometry, not general operational authorization.

Mic diagnostics log only a coarse classifier outcome using a reference fleet (empty, known intent, missing known callsign, callsign conflict, or unsupported instruction). It does not decide gameplay and does not log words or audio. The browser separately validates actual aircraft availability before carrying out a command. A pre-catalog radio client receives a refresh-required response instead of sending text for synthesis.

After an arrival fully vacates, `Contact ground` (optional 121.7 or point seven) hands it to simulated ground control. Ground taxis it to its assigned stand under the existing routing and traffic spacing rules. It remains visible and earns credit at parking, not at the handoff. Players can instead retain the arrival and give it taxi instructions directly. The arrival cannot be handed off while on the landing roll or merely beginning to exit.

### SFO surface transmissions

SFO surface language generates an ordered action list from each exact addressed
transmission, not a lookup table of approved command pairs. Each clause must be
consumed before a plan can execute; an unresolved clause, callsign, runway, or
restriction cannot silently drop out. Spoken runway numbers, optional "runway,"
and ordinary connectors such as "and then" map to the same structured actions.
This is bounded deterministic language, not an LLM authorizing movements.

SFO validates each action's projected position and hold limits before sending
the first action to the simulator. The aircraft traverses the existing taxi
path and resumes the plan when it reaches the required point. Runway occupancy
is checked at execution time, including after a deferred exit. A ground handoff
waits for the end of a crossing. 28R arrivals can hold short of and cross 28L.
Arrivals prefer an available exit. A controller can assign Tango or Delta on
either 28, or Echo on 28L. Aircraft sharing an exit keep their spacing and wait
for the traffic ahead to move.

### Line-up and crossing intent

An aircraft can receive line up and wait behind a same-direction departure
after the lead has started moving. It waits outside the runway if the lead
has not yet opened the entry zone. A distinct crossing can be used while an
aircraft is turning into or holding at the threshold under line-up authority,
as long as the modeled routes do not overlap. An overlapping crossing, cleared
takeoff, or arrival on short final still blocks the crossing. Takeoff is
separate from line-up and stays blocked while the crossing remains reserved.
Once an arrival rolls beyond the protected intersection, the intersecting
departure runway is available for takeoff clearance.
Distances here are game-envelope buffers, not operational minima. Real
[FAA departure and separation rules](https://www.faa.gov/air_traffic/publications/atpubs/atc_html/chap3_section_9.html)
also depend on traffic, wake category, and facility procedures.

### One clearance, one radio readback

On the modeled SFO 28R → 28L taxi corridor, a validated crossing followed by a ground handoff is read back as one transmission at acceptance. The crossing reservation and the frequency change are still separate state transitions: Ground takes the aircraft after the far-side boundary is clear, without a duplicate readback.

For push-to-talk, the completed recording is uploaded on key-up. OpenAI streams transcription text as it processes that recording. A partial text can prepare one fixed voice cue against a disposable copy of the current simulation; it cannot speak, log a clearance, or affect traffic. The final transcript is parsed and validated against the live simulation. Only an identical cue is reused; a changed or canceled result cancels speculation. Tests cover delta/final ordering, not provider latency on live radio.

A controller can repair a single transmission with “correction” or “make that” followed by a complete replacement instruction. A clear replacement callsign can change the addressee; if omitted, it is carried over only from an unambiguous initial address. The abandoned part is not an extra instruction. A separately transmitted follow-up is evaluated against the aircraft's current state; there is no rewind.
