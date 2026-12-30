---
name: add-instruction
description: Implement or change a spoken or clicked clearance, including amendments and replay.
---

# Implement or change a spoken or clicked clearance, including amendments and replay.

1. Read the simulation, radio and server instructions. Define the intent, controller, eligibility, restrictions and completion point. Decide which mistakes a player is allowed to make and which requests a pilot must decline.

2. Trace parsing and menu actions through the seat in src/session/shift-host.ts. Match the same intent, readback and deferred motion. Share permission and pronunciation with the server. AI must preserve the actual words and must be rechecked against live state.

3. Extend the instruction lifecycle cases in src/session/__tests__. Include a valid variant, a dangerously similar wrong variant, a stale result, a revision and a duplicate. Check the aircraft path and replay after readback. Run the relevant browser group and follow shortfinal-testing for live checks.
