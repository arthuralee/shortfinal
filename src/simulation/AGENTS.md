# Scenarios and simulation

Keep scenario IDs independent of airport codes. Reserve `@start+minutes` for recorded windows. Use the same admission rules at startup and on later ticks. Include a non-SFO fixture when changing airport-dependent parsing or traffic behavior.

Read other aircraft from the tick snapshot when choosing movement or resolving contention. Use a stable tie-break for simultaneous requests. Verify changes against reversed aircraft order and replay. Route player actions through `tower.execute` once. Deferred actions and automated Ground movement must not add a second player command. A transfer changes responsibility without authorizing a crossing. With a player on Ground, use pavement activity to assign crossings to Tower or Ground. Keep both seats manual in combined shifts. Test the same crossing in Ground and combined modes, including the wait for taxi after transfer and any deferred handoff. Record the position and accepted player commands so replay can reproduce simulated decisions without recording them as player actions.

Preserve player agency. Distinguish invalid instructions from valid but unsafe clearances. Exercise the consequences of the latter, including replay and debrief. For command changes follow the add-instruction skill.

Read back the complete accepted instruction once on the acceptance tick. Keep pending actions separate from that readback. Test a revised clearance before execution, a rejected revision, and a later inability to comply. A new frequency check-in belongs at the actual transfer.
