---
name: add-airport
description: Add or refresh an airport, its operations, scenarios and radio permissions.
---

# Add or refresh an airport, its operations, scenarios and radio permissions.

1. Read src/airports/AGENTS.md and the airport-surface-scenery skill. Record source dates and licensing. Identify physical pavements before declaring directional ends. Sketch controller ownership at each crossing.

2. Use the discovery paths in DEVELOPING.md. Start with airport.ts, then a minimal playable .scenario.ts, registered scenery and a plan view. Keep a new timetable off the menu bundle. Verify time zone, sunrise and cross-midnight windows.

3. Test the discovered mission, menu and authorized radio data together. Exercise both arrival and departure, spoken routing, occupied exits and alternating crossing orders. Check Lake and Valley before making new shared rules. Run npm run test:e2e:certification and visual-review.
