# Short Final: SFO evening bank evidence

`sfo-busy-hour.json` is one measured clock hour, September 30, 2026, 17:00–18:00 PDT. Source: [San Francisco International Airport Flight Operations, DataSF](https://data.sf.gov/Transportation/SFO-Flight-Operations/43zc-xw3x), Open Data Commons Public Domain Dedication and License (ODC-PDDL-1.0). The manifest includes the exact query and raw daily response hash.

The source recorded 81 movements in the window. The game baseline includes all 76 identified J/R-category movements (41 arrivals and 35 departures) for this first airline-traffic scenario. The other five were business jets; they are out of scope, not missing airline flights. There are 17 operating ICAO codes, 22 aircraft types, and 35 unique operator/type pairs. The callsigns include the observed alphanumeric suffixes; none were replaced with invented numbers.

| Recorded runway | Arrivals | Departures |
| --- | ---: | ---: |
| 01L | 0 | 11 |
| 01R | 0 | 16 |
| 28L | 19 | 5 |
| 28R | 22 | 3 |

The full list is a fleet requirement, **not** approval that the models or skins exist. Operators and branding can differ, especially on regional flights; the source does not identify paint. Keep documented runway assignments, allow an explicit pre-roll so first-minute movements are not lost, and let player instructions drive aircraft movement. Treat the source times as reference operations, not prerecorded outcomes. This branch is data only; it does not expose a partial playable shift.

Regenerate the checked-in hour with `node scripts/export-sfo-busy-hour.mjs`. Pass `--input FILE` to use a saved DataSF response and `--output FILE` to write a comparison copy. To import a full local day, run `node scripts/import-sfo-operations.mjs YYYY-MM-DD` with the same optional flags.
