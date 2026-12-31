# SFO Full Day

The scenario uses September 30, 2026, in SFO local time (PDT), from 00:00 through 24:00. The source is the [DataSF SFO Flight Operations dataset](https://data.sf.gov/d/43zc-xw3x), licensed under ODC-PDDL. The manifest records the query, source response hash, and exclusions.

The feed contains 1,209 operations. The 1,068 playable records are jet and regional movements with a valid carrier and callsign. The export collapses one duplicated movement, SKW5711 at 16:47:24. The two source rows differ only by operation ID. Repeated callsigns at different times retain their own operation IDs. Runway assignments and recorded local times are preserved.

Full Day departure gate assignments are joined to the recorded operations by operation ID. The [DataSF gate feed](https://data.sf.gov/d/chfu-j7tc) reports 521 usable gate labels for the 533 departures. The strip displays the historic gate, an ≈ prefix for inferred assignments, or SIM when unmatched.

| Gate match | Departures |
| --- | ---: |
| Unique normalized flight number, within 120 seconds | 498 (93.4%) |
| Unique carrier/time match, within 60 seconds, no number candidate | 23 (4.3%) |
| Unmatched | 12 (2.3%) |
| Total | 533 |

The flight-number pass translates ICAO operating callsigns to IATA identifiers (including explicitly allowed regional marketing-carrier aliases); both passes require uniqueness on each side. The gate timestamps closely track recorded movement times, not off-block times. Example: UAL1336 → F16; UAL1749 → F13. A date-effective normalized spot-name join to the [parking inventory](https://data.sf.gov/d/2ymc-znns) returns 302 unique records; no usable F-concourse inventory records were found. Inventory is optional corroborating metadata, not stand geometry. A separate parking reservation/tail-number comparison provided no reliable additional matches.

The 102 matched gate labels span concourses A–G. Aircraft use nine **representative simulated apron stands**, one for each concourse except B and F, which have two each for traffic capacity. Unmatched flights retain the two prior runway-based stand fallbacks. Routes are traced from the existing FAA/NAIP pavement and the [July 2026 SFO terminal map](https://www.flysfo.com/maps); they are not gate-by-gate parking coordinates, headings, aircraft-size compatibility rules, or historical taxi trajectories. Pushback and taxi lead times reflect each stand/runway's simulated path plus a buffer, not historical off-block timestamps. Departures that would spawn before a shift open at their representative stands; new departures wait for their pushback path to clear. The player clears runway crossings and takeoffs.

The offline runtime consumes the checked-in `sfo-departure-gates.json` with source query URLs, SHA-256 hashes, match method, and optional inventory per operation. Regenerate with `node scripts/export-sfo-gates.mjs` or supply `--gate-input` and `--parking-input` snapshots to reproduce the checked-in result. No paid flight-data APIs are used.

### Arrival gates and stands

The same DataSF gate feed reports usable gate assignments for 517 of the 535 arrivals. The strip uses ≈ for an inferred gate and SIM for an unmatched flight. The join uses ARR records labeled Arrived or Landed with gates in concourses A–G. The gate feed timestamps for matching arrivals generally precede the runway feed by up to five minutes. The join therefore accepts gate-feed timestamps from five minutes before the recorded arrival through the same second. It first requires a unique match on the normalized flight number and then tries a unique carrier/time match if there was no flight-number candidate. Both passes require uniqueness on each side.

| Gate match | Arrivals |
| --- | ---: |
| Unique normalized flight number | 505 |
| Unique inferred carrier/time match | 12 |
| Unmatched | 18 |
| Total | 535 |

Ground uses the same representative concourse stands as departures. For an unmatched arrival, the simulator chooses the most common stand among exact matches for the operating carrier and remote airport. It falls back to the carrier's matches by aircraft type, then to all of that carrier's matches. Arrivals without carrier observations use concourse A as a simulation fallback. Both Practice arrivals use representative assignments from the September carrier and route evidence. Their December timetable has no recorded gate match.

Regenerate `sfo-arrival-gates.json` with `node scripts/export-sfo-gates.mjs --arrivals`, or add `--gate-input` to use the original response.

### Arrival spacing

Of the 535 recorded arrivals, 61 successive same-runway pairs are less than a minute apart. The shortest gap is zero seconds for UAL335 and UAL870 on 28R. The Morning rush window includes six such pairs, including SKW5831 and UAL1668 on 28L at 10:33:36 and 10:33:50 PDT. An unobstructed arrival generally takes 46–52 seconds to vacate in the game. A 60-second gap leaves about 8–14 seconds between the runway becoming clear and the next touchdown.

The simulator spaces same-runway arrivals by at least 60 seconds. This delays 64 simulated check-ins across Full Day. Three of those shifts come from preserving the gap behind a preceding delay. The recorded times and runway assignments stay on the strips.

DataSF defines `flight_date_time` as the date and time of the flight operation. The data dictionary leaves the method for determining the arrival timestamp unspecified. SKW5831 and UAL1668 passed the same Big Sur Two analysis gate at 10:17:53 and 10:19:16 PDT, 83 seconds apart. Those measurements are upstream of the airport. The public records contain neither touchdown tracks nor runway-vacated times for these two flights. [DataSF field definitions](https://data.sf.gov/api/views/43zc-xw3x)

### Representative liveries

The feed identifies the operator, without a tail number or marketing carrier. Substitute aircraft keep the same paint scheme. Horizon and Jazz use Alaska and Air Canada colors. SkyWest defaults to United Express, with operation-specific Alaska, Delta and American assignments inferred from flight numbers, routes and departure gates. Cargo colors are illustrative too. None of these paint choices change callsigns, aircraft performance or runway assignments.

Regenerate the manifest with `node scripts/export-sfo-day.mjs`. Use `--input` to reproduce it from the original response.
