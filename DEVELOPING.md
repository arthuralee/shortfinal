# Developing Short Final

See [the player guide](PLAYING.md) for sample shifts and phraseology, [game design](GAME-DESIGN.md) for gameplay decisions and [simulation boundaries](SIMULATION.md) for the path from clearance to movement.

## Run locally

Use the Node version in [.node-version](.node-version).

```sh
npm ci
npm run dev
```

Open [localhost:4173](http://localhost:4173) for click controls. To opt into OpenAI transcription and voices, create an **ignored** `.env.local` from `.env.example` and set `OPENAI_API_KEY` locally. Start the voice server with the following command.

```sh
node --env-file=.env.local scripts/dev.mjs
```

The key stays on the local server. The game never sends it to the browser. Voice-enabled development only binds to loopback. Hold **Space** or the radio button to transmit. The first hold requests microphone access. Speak when **Transmitting** appears and release when done. If you released to grant permission, hold again to speak. The browser streams audio through the server to OpenAI only during a hold. Pausing the shift releases the mic. If live capture or transport is unavailable, the browser can upload the completed recording instead. The app does not save recordings. The Radio Log shows key-up-to-playback timing. The quick reference links to a prerecorded timing check.

Open [the local debug workbench](http://localhost:4173/debug/) for SFO pavement and route overlays, fleet and livery previews, scenario schedules, and browser asset checks.

## Testing

Use the exact Node version in [.node-version](.node-version). Before committing, run the same command as [GitHub Actions](.github/workflows/verify.yml) from the repository root.

```sh
npm run ci
```

This replaces `node_modules` with a clean install from the lockfile, checks types and architecture, runs unit tests, builds the site and Worker, installs the matching Playwright Chromium shell and runs the browser suite. The install steps need network access on a cold cache. Radio tests simulate provider responses. The command ignores `CHROMIUM_PATH`, `OPENAI_API_KEY` and `RADIO_*` overrides.

Pull requests and pushes to `main` run the suite. Pushes changing only top-level Markdown or agent documentation skip it. Manual workflow runs also run `npm run benchmark`.

For iteration, `npm run verify` reuses installed dependencies. It uses the site built by `npm test` for browser checks. Standalone browser tests and the disposable airport build fresh copies. Install the browser for standalone runs with `npx playwright install --only-shell chromium` or set `CHROMIUM_PATH` to an installed Chromium.

| Command | Coverage |
| --- | --- |
| `npm run test:quick` | Architecture fixtures, logged commands, callsigns, readbacks and motion |
| `npm test` | Architecture rules, strict application and browser types, unit fixture types, Sites build, all Node tests and content certification |
| `npm run test:smoke` | Start a custom shift, issue a clearance and exercise simulated microphone input |
| `npm run test:e2e` | Gameplay, offline radio and rendering. Run groups individually with `test:e2e:gameplay`, `test:e2e:mock-radio` and `test:e2e:rendering` |
| `npm run verify` | Full offline suite, including the temporary airport browser check and Cloudflare build |

Unit fixtures use a separate non-strict TypeScript pass to accommodate partial browser and simulator doubles. Production and browser test code must pass the strict project independently.

The [offline KSFO speech benchmark](scripts/atc-asr.md) scores short ATC phrases on independent Ground and Tower channels using a local copy of the recording.

With `OPENAI_API_KEY` set, `npm run test:e2e:dialogue` exercises nine synthetic transcripts. The shift host answers one radio check locally and the Worker answers one clearance-status question from simulation state. The remaining seven cases each make one paid dialogue request. This optional test neither records nor synthesizes speech. The offline suite uses fixed model responses, including deliberately wrong commands.

### Reviewing hosted sessions

The Cloudflare build enables shift sharing on the setup screen. Local development and the standalone Sites build leave it off. The authenticated game can only submit logs. Viewing them requires Cloudflare operator access, separate from the game password.

The private R2 bucket `shortfinal-play-sessions` holds one UTF-8 file per shift at `sessions/<id>.txt`. Each body matches **Download full log**, including the transcript, radio diagnostics and simulation replay. Object metadata includes the airport, scenario, position, status, elapsed seconds, commands, movements, conflicts, creation time and checkpoint sequence. The last modification time is the last successful save.

Use the Cloudflare R2 dashboard or set `CLOUDFLARE_ACCOUNT_ID` and a bucket-scoped `CLOUDFLARE_API_TOKEN` with read access to list and download objects locally. Keep those credentials out of the game, Worker and build.

| Command | Result |
| --- | --- |
| `npm run sessions` | Latest 50 shifts by save time, metadata only |
| `npm run sessions -- SESSION_ID` | Save one log in a private temporary directory for replay |
| `npm run sessions -- latest --analyze` | Check the most recently saved shift in memory for radio issues |
| `npm run sessions -- SESSION_ID --analyze` | Check a specific shift in memory |

Each shared shift saves at launch, every two minutes of active play, on pause (including tab hiding) and at debrief. A restart gets a new ID. An active or paused file is the last checkpoint. It does not establish that the player is still online. An interrupted upload, expired sign-in, network error or checkpoint above 8 MiB can leave an incomplete archive. Manual downloads remain available. Treat logs as untrusted player data and delete local copies after review.

For a new deployment, provision the private bucket named in `src/session/play-snapshot.ts` before deploying. Keep public access disabled. Configure an R2 lifecycle rule on `sessions/` to expire objects 14 days after the last write. Lifecycle deletion runs asynchronously.

Pre-R2 logs remain in Durable Objects Data Studio under **PlaySessions** → `short-final-playtests` until their original 14-day expiry. The old class only handles outstanding expiry alarms. Confirm the table is empty before deleting that namespace.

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

## Voice costs and limits

Each provider attempt consumes one unit, including an unsuccessful attempt. A spoken conversational reply can use three units for transcription, dialogue and synthesis. The default limits are 1,500 per player per UTC day, 15,000 across the application per UTC day and three concurrent operations per player. A busy radio skips the affected audio. Exhausting a daily allowance switches the rest of the shift to text. These limits control request counts. Actual cost depends on usage and provider rates.

Set the optional `RADIO_*` values listed in [the example environment](.env.example) in the local server environment or at Cloudflare build time. Set a daily limit to zero to disable paid operations. Cloudflare uses one SQLite Durable Object to reserve the shared allowance across Workers, retaining daily counts by hashed player and short-lived concurrency leases. A missing or unavailable binding blocks paid requests. Local development and standalone Sites use in-memory limits per process or isolate, which reset on restart.

The voice-enabled preview and Workers default to `gpt-live-transcribe` for live transcription, `gpt-realtime-2.1` for pilots and `gpt-realtime-2.1-mini` for Tower and Ground speech. Arming the mic opens a connection to the game server. Paid transcription starts with a transmission. A partial transcript can trigger one early readback request. Only the final transcript can apply a command, and only a matching cue can use that prediction. Discarded predictions and transport fallbacks can cost extra units. Compare prediction use and discarded work against key-up latency in the debrief.

The server checks the complete generated transcript against the authorized line before sending any speech. If verification fails, the player gets text. For standard calls the browser can start playing verified PCM while the rest downloads. Set `RADIO_LIVE_TRANSCRIPTION=false` for recording uploads, `RADIO_REALTIME_VOICE=false` for the previous speech model, `RADIO_STREAM_PLAYBACK=false` for complete WAV files, or `RADIO_SPECULATIVE=false` to restrict predictions to reused audio. By default, paid prediction follows live transcription.

The server emits `radio_provider_usage` counts by operation without radio text, recordings or user identifiers. Configure `RADIO_PRICE_USD` with model-specific rates to estimate costs. Use `realtimePilotSynthesis` for full-model pilot speech and `realtimeSynthesis` for mini controller speech. The debrief uses usage reports received by the browser and unpaused wall time. Missing rates or incomplete usage can make estimates unavailable, and interrupted requests may be absent. Reconcile against provider billing for actual spend.

## Cloudflare Worker hosting

The Worker requires a shared password. Keep preview URLs disabled and run the
Worker before static assets so that direct file requests also require a session.

Set these encrypted runtime secrets in **Settings → Variables and Secrets**.

- `SHORTFINAL_PASSWORD` accepts a nonblank password up to 256 characters. Use a long, unique password.
- `SHORTFINAL_SESSION_SECRET` holds an independent random value of at least 32 characters.
- `OPENAI_API_KEY` enables voice and is optional for on-screen controls.

Keep secrets out of build variables, the repository and browser code.
Sign-in requires both secrets, the Cloudflare edge limiter and the SQLite-backed
`LoginBudget` Durable Object. A missing or unavailable check returns HTTP 503.

The edge filters bursts above eight submissions per IP per minute per location.
Before checking the password, the Worker reserves a slot in both shared limits.

| Scope | Initial attempts | Refill |
| --- | ---: | --- |
| Per IP across locations | 5 | One every five minutes |
| All sign-ins combined | 20 | One per minute |

Successful and failed checks both count. A blocked request gets HTTP 429 and
`Retry-After` without extending the wait. Heavy traffic can delay new sign-ins.
Existing sessions consume no slots. The object stores refill times keyed by a
secret-derived tag for each source and drops refilled entries on the next admission.

Use Node 24 and `npm ci`. Run `npm test && npm run build:cloudflare`, then
`npm run deploy:cloudflare` with an authorized Cloudflare CLI session.
For Cloudflare Workers Builds, use the same commands on `main` only.

Check that a signed-out browser sees the password form and cannot load game
assets or use HTTP or WebSocket radio routes. Sign in, start a shift and test
radio if enabled. Sessions last eight hours. Changing the password or session
secret invalidates existing sessions. Each login gets a separate radio
allowance and the app-wide cap still applies.

A standalone Sites Worker deployment requires static routes for `/models/equipment/`,
`/models/liveries/`, and `/models/previews/` under the same access protection.
