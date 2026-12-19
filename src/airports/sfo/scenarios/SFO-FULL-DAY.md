# SFO Full Day

The scenario uses September 30, 2026, in SFO local time (PDT), from 00:00 through 24:00. The source is the [DataSF SFO Flight Operations dataset](https://data.sf.gov/d/43zc-xw3x), licensed under ODC-PDDL. The manifest records the query, source response hash, and exclusions.

The feed contains 1,209 operations. The 1,068 playable records are jet and regional movements with a valid carrier and callsign. The export collapses one duplicated movement, SKW5711 at 16:47:24. The two source rows differ only by operation ID. Repeated callsigns at different times retain their own operation IDs. Runway assignments and recorded local times are preserved.

| Preset | Window (PDT) | Recorded movements |
| --- | --- | ---: |
| Easy | 06:30–07:00 | 11 |
| Medium | 13:30–14:00 | 22 |
| Hard | 10:30–11:00 | 47 |

Aircraft use matching liveries from the reviewed 17:00–18:00 records where available. Other aircraft use unpainted models, with a similar airframe where an exact model is unavailable. Full Day departures use two simulated stands, assigned by runway, and spawn with time for pushback and taxi. The next departure waits for its pushback path to clear. The player clears runway crossings and takeoffs. A departure whose gate time precedes the shift opens at its assigned stand. The recorded data provides the runway and movement time. The simulator assigns the stand and taxi route.

Of the 535 recorded arrivals, 61 successive same-runway pairs are less than a minute apart. The shortest gap is zero seconds for UAL335 and UAL870 on 28R. The Hard window includes six such pairs, including SKW5831 and UAL1668 on 28L at 10:33:36 and 10:33:50 PDT. An unobstructed arrival generally takes 46–52 seconds to vacate in the game. A 60-second gap leaves about 8–14 seconds between the runway becoming clear and the next touchdown.

The simulator spaces same-runway arrivals by at least 60 seconds. This delays 64 simulated check-ins across Full Day. Three of those shifts come from preserving the gap behind a preceding delay. The recorded times and runway assignments stay on the strips.

DataSF defines `flight_date_time` as the date and time of the flight operation. The data dictionary leaves the method for determining the arrival timestamp unspecified. SKW5831 and UAL1668 passed the same Big Sur Two analysis gate at 10:17:53 and 10:19:16 PDT, 83 seconds apart. Those measurements are upstream of the airport. The public records contain neither touchdown tracks nor runway-vacated times for these two flights. [DataSF field definitions](https://data.sf.gov/api/views/43zc-xw3x)

Regenerate the manifest with `python3 scripts/export-sfo-day.py`. Use `--input` to reproduce it from the original response.
