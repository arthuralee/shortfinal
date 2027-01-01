# Short Final

A voice-first airport control game. SFO offers 1,068 recorded jet and regional movements from September 30, 2026. See the [full-day source notes](src/airports/sfo/scenarios/SFO-FULL-DAY.md).

## Choose a session

- **Scenarios** includes four-aircraft Practice and three 30-minute windows of recorded traffic. Try Early morning (06:30) for light traffic, Afternoon operations (13:30) for moderate traffic or Morning rush (10:30) for heavy traffic. Ramp release uses the afternoon traffic with a six-minute outbound hold.
- **Custom** lets you select a time range on the traffic chart or enter a local start time and duration. Choose **Set minutes…** for an exact length ending by midnight. Choose **Continuous** to repeat the recorded day with active aircraft still under control at midnight. Use **Next call** during a lull and **Pause → End session** to debrief.

Recorded windows that match a scenario open at the first check-in. Other timed windows open four minutes early. Both stay open four minutes after the selected period and can run up to four more minutes to finish automated parking.

**Scoring** is optional. Each aircraft counts once, on parking or departure handoff. For Ground, the outbound movement ends at the final transfer to Tower. A movement earns 100 points, a runway conflict costs 25 and a close pass costs 150. Warnings involving only aircraft outside your positions are excluded from scoring. Loss of separation ends the session with zero points. Finish a timed shift or scenario with one movement for one star, half the schedule for two, or at least 75% and no close passes for three. Personal bests are local to this browser, position and shift. Continuous and manually ended sessions have no star rating.

## Choose a position

- **Tower** works arrivals, departures and runway crossings. Simulated Ground handles taxi.
- **Ground** handles taxi between Ramp and Tower. Ramp manages pushback and final parking. You can hold a pushback, choose a departure route, hold or resume taxi, and clear an arrival to parking. Transfer aircraft to Tower at active runway crossings and at the departure hold. Issue crossings of inactive runways yourself.
- **Tower + Ground** leaves both positions to you. Start with Practice or a quiet window. Select **Both** to transmit on both frequencies, or select a single position to limit voice and click controls. The addressed aircraft acts once. Use the Air and Surface radar selector to switch views.

Try a one-minute SFO window at **10:30** as Ground. Select UAL573 after pushback. Hover over or focus a taxi option to preview its path on Surface radar. The Foxtrot Charlie route crosses 01L, 01R and 28L. The longer perimeter route crosses only 28L. Try “United five seventy three, taxi to runway two eight right via Foxtrot Charlie.” At each runway hold, say “United five seventy three, contact Tower.” Taxi clearance alone never authorizes a runway crossing.

While UAL573 taxis on Alpha, try “United five seventy three, hold short of taxiway Kilo.” Once stopped, say “United five seventy three, revised taxi instructions, taxi via Lima Foxtrot Charlie.” The pilot reads back the remaining route and stops for 28L. A single turn such as “turn right on Bravo” needs one unambiguous continuation. “Continue taxi” releases a taxi hold while preserving any traffic order. If the aircraft is already moving without a hold, it cancels the traffic order. Use “give way to” at a merge or “follow” on shared pavement, followed by the traffic’s full callsign.

To include the first runway hold in a departure clearance, try **10:45** on Ground. Say “United twenty-three eighty, runway two eight left, taxi via Alpha Foxtrot, hold short runway one left.” The pilot includes Charlie, the default entry, in the readback. A later crossing cannot replace the first hold. To correct a route in one transmission, say “correction” and repeat the complete clearance. If the original contains a hold limit, issue fresh instructions separately.

At a merge, combine a traffic order with a route by voice. For example, “United one, give way to United two, then continue via Alpha Alpha one.” Or say “United one, after United two, continue via Alpha Alpha one.” Use the actual callsigns and a complete available route. A unique carrier or CRJ description also works. For “the United coming from your right” or “the opposite-direction CRJ”, the view from the addressed cockpit and the other aircraft’s motion must match. The aircraft must meet within the 240-metre lookahead. The pilot waits until the named traffic passes before automatically continuing. After 35 seconds stopped, the crew reports the wait once. If the target changes route or leaves the expected phase, check the traffic and issue fresh instructions.

To try this at SFO, open a seven-minute Ground window at **20:01**. In a simulation with immediate readbacks, issue these three calls at the elapsed times below. Watch LOT37 wait for SWR39, report the delay, then move. Voice playback can shift the timing. Check the actual traffic before issuing the condition.

| Elapsed | Transmission |
| --- | --- |
| 03:18 | SkyWest 3375, taxi via Yankee Alpha Alpha one. |
| 04:34 | Swiss 39, taxi via Alpha Foxtrot Charlie. |
| 05:42 | LOT 37, after Swiss 39, continue via Bravo Delta Alpha Yankee Alpha Mike one Mike four. |

“Disregard last transmission” cancels a pending instruction on the issuing frequency. It cannot undo a completed readback. “Cancel takeoff clearance” can also stop a departure on its roll if it has enough runway left. Both cancellations take effect immediately.

To let a pilot approach a junction before waiting, say “United one, at Bravo, give way to United two.” Both routes must reach the named point. You can also append this condition to an initial taxi clearance. The pilot stops short if needed, then continues when the traffic clears. A change to the other aircraft’s plan keeps the limit in place.

In **Practice** with **Tower + Ground**, send United 234 via Yankee Alpha Lima Foxtrot Charlie. Then say “United two thirty-four, passing Hotel, monitor Tower” or select **Monitor tower passing** and choose **H**. Ground retains the flight until Hotel. This option appears on the final departure taxi leg after any crossings. Tower still needs to issue a runway clearance.

On rollout, try “turn left at Echo, contact Ground” after the callsign. The turn must match the exit geometry. When another runway intervenes, include the applicable crossing or hold instruction. “Turn left at Delta, hold short runway two eight left” keeps the aircraft on Tower.

## Pilot readiness

On recorded Ground and combined shifts, a departure can finish pushback while the crew is waiting for final weights. Its strip shows **WAIT**. Ask “United five seventy-three, are you ready to taxi?” or use **Next call** when available. The pilot declines an early taxi instruction, calls once when ready and waits for a fresh clearance. Practice keeps its usual timing.

Try the **Practice** handoff at Hotel described above. Once United 234 is monitoring Tower, ask “United two thirty-four, are you ready for departure?” to check the crew’s current status. To request a later call, say “United two thirty-four, report when ready for departure.” The pilot calls when the flight reaches the runway and the crew has finished its checks. You still control when it enters the runway. A crew still completing checks also calls back after declining an immediate departure.

## Tower conditions

The shift clock drives the light. For a daybreak shift at SFO, select Custom and enter **07:06** for 40 minutes. For night operations, try **22:15**. Press **D** to hide the desk and drag to look across the field.

Choose **Fair**, **Fog**, or **Rain** in setup. Wind and visibility are simulated. The selected conditions change sightlines, light, surface appearance and sound while the traffic and clearance rules stay the same. WebGL renders the full airport. Canvas uses simplified daylight, haze and rain.

In fair weather some SFO arrivals report the [Quiet Bridge Visual to 28R](https://aeronav.faa.gov/d-tpp/2613/00375quietbridge_vis28r.pdf). In fog or rain they report final. When a departure is lined up on an intersecting runway, a clicked landing clearance can include a traffic advisory. These calls describe the game state. They do not change the simulated flight path or check separation for you.

**Airport sounds** controls local engine and weather audio. Toggle it in setup or Quick reference. It works in Text only mode without a microphone or a provider account. Radio speech and push-to-talk lower the background level automatically.

## Run locally

Use the Node version in [.node-version](.node-version).

```sh
npm ci
npm run dev
```

Open [localhost:4173](http://localhost:4173) for click controls. To opt into OpenAI transcription and voices, create an **ignored** `.env.local` from `.env.example` and set `OPENAI_API_KEY` locally. Then run:

```sh
node --env-file=.env.local scripts/dev.mjs
```

The key stays on the local server. The game never sends it to the browser. Voice-enabled development only binds to loopback. Hold **Space** or the radio button to transmit. The first hold requests microphone access. Speak when **Transmitting** appears and release when done. If you released to grant permission, hold again to speak. The browser streams audio through the server to OpenAI only during a hold. Pausing the shift releases the mic. If live capture or transport is unavailable, the browser can upload the completed recording instead. The app does not save recordings. The Radio Log shows key-up-to-playback timing; the quick reference links to a prerecorded timing check.

The simulator parses standard clearances locally, including common greetings and sign-offs. Pilots answer direct landing and takeoff clearance checks from the simulated clearance and assigned runway. On Tower, for a question or unfamiliar wording addressed to one pilot, the radio can send the final transcript and simulated aircraft state to OpenAI. The model can answer a question, ask for clarification, or suggest a standard instruction. The simulator checks the suggestion against the original words, including runway order and restrictions, before applying its usual clearance rules. If it cannot verify the instruction, the pilot asks you to repeat it.

Pilots listen for a gap before checking in. An unanswered departure may call again after about 100 seconds of simulation time. An explicit hold silences that reminder. Expect a position report after an extended lineup, a request for an overdue handoff, or a traffic report on short final if the runway is still occupied. These calls leave control with you.

Ground check-ins can name the arrival exit or a departure’s current taxiway when the game can locate it. The route requested by a pilot is a proposal. You can assign another available route.

**Pilot errors** is off by default. When enabled, a crew may repeat the wrong parallel runway, report a cut-off call or miss a taxi route or frequency. Reissue the complete instruction by voice or click. The previous clearance stays in effect until a valid instruction is accepted. The game samples 5% of eligible routine calls per aircraft and call type, capped at one such exchange per flight. This is a gameplay setting. It does not estimate real error rates. Replaying the shift preserves the exchange.

Radio tone varies by aircraft, distance and intervening terminal buildings. The browser processes those effects locally. An extra spoken follow-up can use a synthesis request. The simulator chooses the wording from a fixed set, so these calls need no conversational request.

### Radio modes and limits

**Full** plays tower instructions and pilots. **Pilot voices only** skips speech for clicked instructions. Both support push-to-talk. **Text only** disables the mic and all paid requests. The Log shows recent messages, and the debrief includes the complete shift transcript and local radio diagnostics. Leaving the shift clears that transcript. Repeated, approved phrases can reuse audio held in the current page's memory. Conversational replies are never cached.

Each provider attempt consumes one unit, including an unsuccessful attempt. A spoken conversational reply can use three units for transcription, dialogue and synthesis. The default limits are 1,500 per player per UTC day, 15,000 across the application per UTC day and three concurrent operations per player. A busy radio skips the affected audio. Exhausting a daily allowance switches the rest of the shift to text. These limits control request counts. Actual cost depends on usage and provider rates.

Set the optional `RADIO_*` values listed in [the example environment](.env.example) in the local server environment or at Cloudflare build time. Set a daily limit to zero to disable paid operations. Cloudflare uses one SQLite Durable Object to reserve the shared allowance across Workers, retaining daily counts by hashed player and short-lived concurrency leases. A missing or unavailable binding blocks paid requests. Local development and standalone Sites use in-memory limits per process or isolate, which reset on restart.

The voice-enabled preview and Workers default to `gpt-live-transcribe` for live transcription, `gpt-realtime-2.1` for pilots and `gpt-realtime-2.1-mini` for Tower and Ground speech. Arming the mic opens a connection to the game server. Paid transcription starts with a transmission. A partial transcript can trigger one early readback request. Only the final transcript can apply a command, and only a matching cue can use that prediction. Discarded predictions and transport fallbacks can cost extra units. Compare prediction use and discarded work against key-up latency in the debrief.

The server checks the complete generated transcript against the authorized line before sending any speech. If verification fails, the player gets text. For standard calls the browser can start playing verified PCM while the rest downloads. Set `RADIO_LIVE_TRANSCRIPTION=false` for recording uploads, `RADIO_REALTIME_VOICE=false` for the previous speech model, `RADIO_STREAM_PLAYBACK=false` for complete WAV files, or `RADIO_SPECULATIVE=false` to restrict predictions to reused audio. By default, paid prediction follows live transcription.

The server emits `radio_provider_usage` counts by operation without radio text, recordings or user identifiers. Configure `RADIO_PRICE_USD` with model-specific rates to estimate costs. Use `realtimePilotSynthesis` for full-model pilot speech and `realtimeSynthesis` for mini controller speech. The debrief uses usage reports received by the browser and unpaused wall time. Missing rates or incomplete usage can make estimates unavailable, and interrupted requests may be absent. Reconcile against provider billing for actual spend.

Open [the local debug workbench](http://localhost:4173/debug/) for SFO pavement and route overlays, fleet and livery previews, scenario schedules, and browser asset checks.

## Testing

```sh
npx playwright install chromium
npm run verify
```

Pull requests and pushes to `main` run this offline suite and the benchmark. Use `CHROMIUM_PATH` to select an installed Chromium. The [testing skill](.agents/skills/shortfinal-testing/SKILL.md) covers live radio and release checks.

| Command | Coverage |
| --- | --- |
| `npm run test:quick` | Architecture fixtures, logged commands, callsigns, readbacks and motion |
| `npm test` | Architecture rules, strict application and browser types, unit fixture types, Sites build, all Node tests and content certification |
| `npm run test:smoke` | Start a custom shift, issue a clearance and exercise simulated microphone input |
| `npm run test:e2e` | Gameplay, offline radio and rendering. Run groups individually with `test:e2e:gameplay`, `test:e2e:mock-radio` and `test:e2e:rendering` |
| `npm run verify` | Full offline suite, including the temporary airport browser check and Cloudflare build |

Unit fixtures use a separate non-strict TypeScript pass to accommodate partial browser and simulator doubles. Production and browser test code must pass the strict project independently.

The [offline KSFO speech benchmark](scripts/atc-asr.md) scores short ATC phrases on independent Ground and Tower channels using a local copy of the recording.

With `OPENAI_API_KEY` set, `npm run test:e2e:dialogue` exercises seven synthetic transcripts through the local Worker and shift host. This optional check makes six paid dialogue requests without recording or synthesizing speech. The offline suite uses fixed model responses, including deliberately wrong commands.

A standalone Sites Worker deployment requires static routes for `/models/equipment/`,
`/models/liveries/`, and `/models/previews/` under the same access protection.

### Reproducing a play report

Keep the exported log outside Git. These commands run locally without a provider connection.

```sh
npm run analyze:log -- /path/to/shift.txt
npm run replay:log -- /path/to/shift.txt --until 13:14 --context
```

Use elapsed minutes and seconds, even across midnight. Replay requires a simulation recording. It reconstructs accepted commands with local rules. Check revision and data warnings before interpreting a result. Rejected calls only appear in the transcript. The [playtest workflow](.agents/skills/playtest-analysis/SKILL.md) covers isolating a regression.

### Reviewing a visual change

Run `npm run visual -- --out /tmp/short-final-before` before editing, then `npm run visual -- --out /tmp/short-final-after --compare /tmp/short-final-before`. Open the second directory's `index.html` for paired views and difference masks. Use `--scene day` for the tower, taxiway and stand views. Keep browser and graphics settings identical. Pixel differences are advisory.

## Code ownership

| Area | Responsibility |
| --- | --- |
| [Airports](src/airports/) and [scenarios](src/scenarios/) | Geometry, routes, authored traffic and scenario validation |
| [Aircraft](src/aircraft/) | Actual type performance and a separate visual catalog |
| [Simulation](src/simulation/) | Command rules, fixed-step movement, runway use, Ground, conflicts and replay |
| [Session](src/session/) | Mission selection, live clock, controller seats, ordered inputs and snapshots |
| [Radio](src/radio/) and [server](src/server/) | Phraseology, capture, scheduling and playback on the client, cue authorization and metered provider calls on the server |
| [UI](src/ui/) and [render](src/render/) | Interaction and presentation of the host view |

[Shift ownership](SIMULATION.md#shift-ownership) describes reconnect and replay behavior. `npm run check:architecture` blocks forbidden imports, nondeterministic simulation APIs, unauthorized state writes, provider bypasses, hardcoded airport and runway identifiers in shared code, and strict TypeScript errors. File growth and complex functions produce review warnings. The [baseline](scripts/architecture-baseline.json) must shrink when existing complexity drops.

### Measuring a change

Run `npm run benchmark` on a quiet machine or use `npm run benchmark -- --node-only` for simulation only. The runner measures 10, 50 and 100 active aircraft and readback preview cost. Its full-day heap sample walks recorded admissions, immediately retiring flights to isolate retained state. The browser samples live Canvas frames after warmup, asset transfers and mocked radio calls over Practice. Use `npm run benchmark -- --json` for machine-readable output. Compare repeated runs on similar hardware before updating a baseline. Timing and cost changes are advisory. Broken workloads fail.

## Adding airports, scenarios, and aircraft

| To add | Where to define it |
| --- | --- |
| An airport | `src/airports/<airport>/airport.ts` |
| A scenario | `src/airports/<airport>/scenarios/<name>.scenario.ts` |
| Aircraft performance and dimensions | [Aircraft performance catalog](src/aircraft/performance.ts) |
| Aircraft models and liveries | `src/aircraft/<type>.json` |

The next build discovers airport, scenario and visual definition files automatically. A new airport appears in the debug plan as soon as it has a definition. Add its first scenario to make it playable.

The menu downloads summaries, a compact timetable for the selected scenario and an optional airport still. Set `menuImage` on the airport to a URL under `public/` such as `/airports/sfo/menu.jpg`. Without one the menu uses a gradient. Pressing **Take the tower** loads the chosen airport and scenario. The 3D view prepares models within two simulated minutes of use and limits mesh and paint downloads to four at once. The Canvas view skips these downloads. The debug workbench can load an individual model on demand.

The build derives radio permissions from the same scenarios. Run the content tests against both the full missions and generated data when changing recorded windows, runway assignments or crossings.

- Default-export an [Airport](src/airports/types.ts) from `airport.ts`. Define each physical runway once and point both directions at that pavement, using `reverse` for the opposite end. The shared renderer uses the airport geometry for the tower, radar, and debug plan. Add `scenery/index.ts` for custom tower and radar rendering or `scenery/plan.ts` for workbench imagery. The [SFO package](src/airports/sfo/) shows both options.
- Default-export the result of [defineScenario](src/scenarios/scenario.ts) from each `.scenario.ts` file. Import the airport from its package and supply the traffic list. Each flight has a unique ID (`id`), runway (`rwy`), and spawn time in seconds (`due`). See [SFO Practice](src/airports/sfo/scenarios/practice.scenario.ts).
- Use a unique flight `id` for commands and replay. Supply a `callsign` when the ID is opaque, for example `arrival-1` with `N123AB` or `AIR LAKE 15`. A speakable ID can serve as the callsign. Operator names and aliases live in [aircraft identity](src/aircraft/identity.ts).
- Set the flight’s `type` to the actual aircraft designator. Choose a performance profile, length, wingspan and any type-specific overrides in the catalog. If art is unavailable, select a stand-in through `appearance` and keep the original `type`.
- In the aircraft JSON, give the type its airframe class and list equipment and optional liveries by ID. Put the GLB in `public/models/equipment/<id>.glb` and the WebP in `public/models/liveries/<id>.webp`. For a GLB with paint built into the mesh, set `embedded` on the equipment and select it explicitly. Matching `uv` values allow a livery to be used with an equipment variant. Use those IDs in a flight's `appearance`. See [Boeing 737-800](src/aircraft/b738.json) and the [asset generator](scripts/fleet/README.md).

## Credits and limits

This is an unaffiliated simulation, not a training aid or navigation reference. Airline marks are used to identify simulated aircraft. Third-party assets have their own terms; see [model credits](MODEL-CREDITS.md), the [graphics credits](public/graphics-credits.html), and the [Three.js license](public/vendor/three-LICENSE.txt).

## Cloudflare Worker hosting

The Worker requires a shared password. Keep preview URLs disabled and run the
Worker before static assets so that direct file requests also require a session.

Set these encrypted runtime secrets in **Settings → Variables and Secrets**.

- `SHORTFINAL_PASSWORD` accepts a nonblank password up to 256 characters. Use a long, unique password.
- `SHORTFINAL_SESSION_SECRET` holds an independent random value of at least 32 characters.
- `OPENAI_API_KEY` enables voice and is optional for on-screen controls.

Keep secrets out of build variables, the repository and browser code.
The Worker returns HTTP 503 if either sign-in secret is missing or invalid,
or if the login rate limiter is missing. The limiter allows eight attempts
per IP address per minute.

Use Node 24 and `npm ci`. Run `npm test && npm run build:cloudflare`, then
`npm run deploy:cloudflare` with an authorized Cloudflare CLI session.
For Cloudflare Workers Builds, use the same commands on `main` only.

Check that a signed-out browser sees the password form and cannot load game
assets or use HTTP or WebSocket radio routes. Sign in, start a shift and test
radio if enabled. Sessions last eight hours. Changing the password or session
secret invalidates existing sessions. Each login gets a separate radio
allowance and the app-wide cap still applies.
