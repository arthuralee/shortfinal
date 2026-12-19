# SFO Full Day

The scenario uses September 30, 2026, in SFO local time (PDT), from 00:00 through 24:00. The source is the [DataSF SFO Flight Operations dataset](https://data.sf.gov/d/43zc-xw3x), licensed under ODC-PDDL. The manifest records the query, source response hash, and exclusions.

The feed contains 1,209 operations. The 1,068 playable records are jet and regional movements with a valid carrier and callsign. The export collapses one duplicated movement, SKW5711 at 16:47:24. The two source rows differ only by operation ID. Repeated callsigns at different times retain their own operation IDs. Runway assignments and recorded local times are preserved.

| Preset | Window (PDT) | Recorded movements |
| --- | --- | ---: |
| Easy | 06:30–07:00 | 11 |
| Medium | 13:30–14:00 | 22 |
| Hard | 10:30–11:00 | 47 |

Aircraft use matching liveries from the reviewed 17:00–18:00 records where available. Other aircraft use unpainted models, with a similar airframe where an exact model is unavailable. Aircraft enter at simulated check-in and staging times. The source provides runway movements and the scenario uses the tower-side departure routes.

Regenerate the manifest with `python3 scripts/export-sfo-day.py`. Use `--input` to reproduce it from the original response.
