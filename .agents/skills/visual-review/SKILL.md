---
name: visual-review
description: Compare tower, aircraft and UI changes using reproducible browser captures.
---

# Compare tower, aircraft and UI changes using reproducible browser captures.

1. Run npm run visual -- --out DIR for the base and again with a separate directory and --compare BASE for the candidate. Use identical Chromium versions, graphics settings and viewport sizes. Review the comparison report and inspect at native size.

2. Check daylight turns, hold bars, sign clearance, ramp shadows and livery identity. Inspect night and fog for legibility. Check mobile chrome, traffic labels, selection and overlays. Look at the normal player camera before debug or extreme zoom.

3. Review every large difference. Explain intended changes and investigate unintended shifts. Do not replace baselines to hide changes. Do not commit scratch captures. Use shortfinal-testing for interaction checks.
