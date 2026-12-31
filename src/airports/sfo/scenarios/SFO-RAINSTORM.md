# SFO Rainstorm

The December 27, 2023 shift opens at 14:15 PST. Five arrivals land on 19R, then six land on 19L. Ten departures use 10L and five use 10R. Watch for aircraft crossing 19R at Mike in the second half of the shift.

## Traffic

The [movement list](rainstorm-traffic.ts) uses [DataSF SFO Flight Operations](https://data.sf.gov/d/43zc-xw3x) under ODC-PDDL. Use the daily query in [the importer](../../../../scripts/import-sfo-operations.mjs) for 2023-12-27 before filtering on flight number. The raw daily response had SHA-256 `a6f2c4a2546fb715e923317bb1931faaff286f9fa2b5760444be48f7914445ab`.

Keep unique SFO arrivals and departures by operation number from 14:15 inclusive to 14:45 exclusive, local time. Categories J and R yield 26 movements. Two business jets (41722242 and 41722294) are excluded. The source supplies the operation number, time, runway, direction, operator, aircraft type and other airport. All 26 lack flight numbers. Flight numbers and concourse stands are simulated.

The times are runway events. The game estimates when to call in or start taxiing, with the earliest requests queued at shift start. Routes use the game's SFO geometry. Player clearances determine actual movement times.

## Weather

The [Iowa Environmental Mesonet KSFO archive](https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?station=SFO&data=metar&year1=2023&month1=12&day1=27&year2=2023&month2=12&day2=28&tz=America%2FLos_Angeles&format=onlycomma&latlon=no&elev=no&missing=M&trace=T&direct=no&report_type=3&report_type=4) reports light rain throughout the window.

| Report (PST) | Wind (true, knots) | Visibility (statute miles) | Ceiling (ft AGL) |
| --- | --- | --- | --- |
| 13:56 | 16011KT | 6 | OVC017 (1,700) |
| 14:31 | 14013G21KT | 2½ | OVC018 (1,800) |

The shift uses the latest observation at each simulated time. Individual gusts and the visual intensity of rain are modeled. Conditions affect the instruments, view and sound. Aircraft motion, braking and clearance rules stay the same.
