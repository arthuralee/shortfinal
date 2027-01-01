# Scenarios and simulation

Keep scenario IDs independent of airport codes. Reserve `@start+minutes` for recorded windows. Use the same admission rules at startup and on later ticks. Include a non-SFO fixture when changing airport-dependent parsing or traffic behavior.

Read other aircraft from the tick snapshot when choosing movement or resolving contention. Use a stable tie-break for simultaneous requests. Verify changes against reversed aircraft order and replay. Route player actions through `tower.execute` once. Deferred actions and automated Ground movement must not add a second player command. A transfer changes responsibility without authorizing a crossing. With a player on Ground, use pavement activity to assign crossings to Tower or Ground. Keep both seats manual in combined shifts. Test the same crossing in Ground and combined modes, including the wait for taxi after transfer and any deferred handoff. Record the position and accepted player commands so replay can reproduce simulated decisions without recording them as player actions.

Preserve player agency. Distinguish invalid instructions from valid but unsafe clearances. Exercise the consequences of the latter, including replay and debrief. For command changes follow the add-instruction skill.

Follow the [clearance lifecycle](../../SIMULATION.md#from-clearance-to-movement). Test movement before and after readback, including an identical repeat, an accepted amendment, a rejected revision and a later inability to comply. Check that an older reply cannot release a replacement command. A new frequency check-in belongs at the actual transfer.

Base pilot calls on what the crew can hear and what it needs. A pilot still on Ground may miss a Tower hail. A departure lined up for intersecting traffic can wait quietly for minutes. Keep the elapsed timer on the strip and distinguish this wait from an unanswered initial check-in or an overdue handoff.
