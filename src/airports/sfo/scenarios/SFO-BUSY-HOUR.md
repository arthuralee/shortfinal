# Short Final: SFO evening bank evidence

`sfo-busy-hour.json` is one measured clock hour, September 30, 2026, 17:00–18:00 PDT. Source: [San Francisco International Airport Flight Operations, DataSF](https://data.sf.gov/Transportation/SFO-Flight-Operations/43zc-xw3x), Open Data Commons Public Domain Dedication and License (ODC-PDDL-1.0). The manifest includes the exact query and raw daily response hash.

The source recorded 81 movements. The fixture retains 76 jet and regional airline movements and excludes five business jets. The source identifies the operating carrier and aircraft type. Regional carrier branding requires separate evidence.

Regenerate the checked-in hour with `node scripts/export-sfo-busy-hour.mjs`.

The hour and `sfo-bank-assets.json` serve as regression evidence for the 76 verified aircraft. The playable day selects equipment from the catalog with operation-specific exceptions in `day-appearance-overrides.json`. The regression checks every recorded assignment against that independent selection.
