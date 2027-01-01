# What makes a good shift

Short Final puts the player in charge of traffic. The interesting decisions are who moves next, which route to use and when a gap is safe. Favor realism that makes those decisions more convincing. A useful test for a feature is to name the decision it gives the controller, the information it makes easier to read or the part of the airport it brings to life.

## Leave the decisions with the controller

- **Separate ambiguity from risk.** A pilot should clarify a missing runway side or decline a turnoff the aircraft can no longer make. If a clear, feasible instruction creates a conflict with other traffic, let the player see and handle the consequences. Avoid silently choosing a safer clearance for them.
- **Allow different plans.** A longer taxi route can avoid a busy crossing. Keep every legal route and runway entry available by voice even when the menu shows a short list. A handoff changes who controls the flight. It never grants crossing permission.
- **Respect the position.** In a single position, simulate the other controller. In combined operation the player works both frequencies and both sets of decisions. Offer lighter traffic for a manageable workload. Avoid silently taking over a busy position.
- **Make waiting believable.** A departure lined up for two minutes while traffic clears an intersection needs a visible strip timer. Elapsed time alone gives the pilot no reason to call. A pilot still on Ground can legitimately miss a Tower radio check.

## Let players choose the challenge

Keep recorded traffic available as continuous operation, including across midnight. Use a window of that schedule when the traffic already creates an interesting problem. Describe deliberate changes such as a ramp hold in the scenario. Keep the underlying timetable reusable and document the source of a distinct recorded event.

Give beginners help on demand. A hint can suggest a next instruction when requested. Keep unsolicited coaching, optimal routes and predictions of future traffic decisions off the normal workstation. Favor information a controller could get from the view, radio, strips and scopes.

Keep scoring optional and reward completed movements and safe separation. Players should be able to work a quiet shift without chasing a rating. Wake categories describe aircraft today. Automatic wake spacing and penalties would change what players have to know and require a separate gameplay decision.

## Judge improvements in play

Try a change during a busy sequence. Can the player see the turnoff, hear the callsign and get a readback before the next decision? Prioritize pavement, markings, aircraft silhouettes, lighting and sound as experienced from the tower. Check the [workstation and visual references](DESIGN-REFERENCES.md) at normal playing size.

Try the same decision at another airport. A right turn should follow the reachable exits from the cockpit's perspective, even on a reciprocal runway. Keep airport facts in airport data and the general rule in shared code. See [simulation boundaries](SIMULATION.md) for how the game models these decisions.
