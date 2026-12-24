# Working on Short Final

## Comments and documentation

Omit comments and documentation that restate readable code, tests, or configuration. Use clear names and structure where they can make the intent evident. Keep comments and docs concise and focused on facts readers need, such as design rationale, non-obvious invariants, external constraints, source provenance, licensing, and setup or reproduction steps. Keep comments next to the relevant code. Remove stale notes when touching the affected area, and keep progress updates and speculative ideas in issues or pull requests.

## GitHub commit identity

For commits made on Arthur Lee’s behalf, set `git config --local user.email 1904616+arthuralee@users.noreply.github.com` before committing. Check the effective identities with `git var GIT_AUTHOR_IDENT` and `git var GIT_COMMITTER_IDENT`, since environment variables can override Git configuration. Before pushing, identify which commits are new to the destination branch and verify both email addresses on each. If an unpublished commit made on Arthur’s behalf uses his private address, correct its metadata with the verified GitHub noreply address before pushing. Keep GitHub email privacy protection enabled.

## Testing and deployment

Before every push, follow the [Short Final testing skill](.agents/skills/shortfinal-testing/SKILL.md). Run `npm test` and `npm run test:smoke` against the final changes. Verify the user-facing flows affected by the change through their normal entry points. Use `npm run test:e2e` when the change needs broader browser coverage.

Run the live radio end-to-end check for changes to radio, the shift controller, or shared build and hosting code. Run the Cloudflare build for Worker, asset packaging, and deployment configuration changes. Fix failures and rerun the affected checks before pushing. If a required check is blocked, leave the changes local and report the blocker.

Keep application code in `src/`, tests beside their modules in `__tests__/`, and static assets in `public/`. Browser tests live in `e2e/`.

## Design and acceptance

Before changing a rule, identify who owns the data and which layer can change it. Ask what happens at a different airport, with a different aircraft using the same artwork, with two live flights sharing a callsign, and with a second controller or late radio result. For each relevant assumption, add a counterexample that would fail under the shortcut. Use the Lake and Valley fixtures in `src/certification/fixtures/` for geometry variants. Extend discovery-based certification when introducing a new content contract.

Keep the browser entry point responsible for wiring. UI, rendering and radio submit inputs through a seat on the shift host. Only the host advances live time. Never mutate live aircraft from a view, preview, async callback or provider. Keep airport and scenario registries outside the simulation. Inject a resolved mission, use simulation time, and keep art out of motion decisions. When retiring a feature, port its reusable regressions to current scenarios or certification fixtures. Delete the old engine, obsolete shared fields, compatibility flags and unused branches together. Keep historical evidence in test fixtures and keep production imports independent of it.

New production modules must pass strict TypeScript. Fix new violations at their source. Lower existing counts in `scripts/architecture-baseline.json` as diagnostics disappear. Do not raise a limit, disable a rule or change a benchmark to silence a regression. Include a failing fixture when changing a guard.

Run `npm run verify` for structural or cross-layer changes. Run `npm run benchmark` for timing, traffic volume, asset loading or paid-request changes. Inspect warnings against the prior revision under comparable conditions. Report the scenario, checks, regressions and any unverified paths. Keep live radio checks separate from CI.

## Loading and performance

Keep the full content registry in build tools, certification and the debug workbench. The player menu uses summaries and the selected timetable. Load airport geometry, scenery and normalized traffic after Start. Keep radio permissions limited to the fields used to validate the selected window. Extend the menu and radio equivalence tests when adding scenario fields.

Measure both menu and Start costs when moving work between them. Test an unavailable model and a later flight that should stay unloaded. For traffic optimizations, compare with the unoptimized decisions at boundaries and preserve ordering.

## Tower atmosphere

Set airport latitude, longitude and IANA time zone in `location` for local sun angles. Drive scenery, weather instruments and sound from the shared conditions and shift clock. Keep decorative ramp traffic outside operational routes, radio and scoring. Check the normal tower view in daylight and darkness, plus a reduced-visibility shift. Confirm aircraft are legible and the desktop and mobile controls remain clear.

## Airport geometry

Keep airport coordinates, taxiways and shared exit resources in the airport package. Set runway-end offsets in `directions[runway].layout` when the airport defaults do not fit. Offsets are measured from the approach end and clearance is measured sideways from centerline. Reciprocal directions share a pavement ID and the larger clearance protects the pavement in both directions.

Use runway-local coordinates for traced entry and arrival routes, and world coordinates for ground network segments. Give each arrival exit its own ordered crossing connectors, using an explicit trace for transverse or complex geometry. An empty traced exit map marks a departure-only direction. Connect departure paths to modeled runway queues or hold points. For multiple entries, name the default and each alternate, associate queue joins with their entries, and carry the selected entry through lineup. Test the default and a spoken alternate through actual taxi and takeoff. For each assigned arrival stand, connect every usable exit to the stand through permitted turns. Keep runway crossings in the explicit exit sequence. The last segment belongs to Ramp and must end at the physical start of pushback. Mark each segment that crosses a runway. Exercise takeoff, signed exits, reciprocal occupancy and crossing holds with the Valley fixtures before generalizing from SFO.

Name taxiways on directed segments. Declare exit starts, parking segments, staging starts and permitted queue entries. Search permitted turns for both arrivals and departures. Keep complete route lists out of airport data and callsign-specific shortcuts out of the search. Derive spoken routes, radar previews, crossing holds and radio permissions from the same paths. Keep all legal routes available by voice when shortening the click menu. For SFO, check route names and pavement against the FAA fixture and exercise actual movement through each hold. A waiting arrival still needs space to leave its runway exit before receiving taxi clearance.

Declare allowed turns by incoming segment in `ground.turns`, including the transition from pushback. Give shared pavement one trace and reverse it for a permitted opposite direction. A geometric intersection can require spacing without allowing a turn. Check the assembled path through the queue for abrupt reversals and verify that unmarked paths stay clear of the full protected strip. Exercise competing arrivals and departures at the same junction, including reversed aircraft order, a delayed crossing, a blocked exit and opposing traffic at the same stand.

## Scenarios and simulation

Keep scenario IDs independent of airport codes. Reserve `@start+minutes` for recorded windows. Use the same admission rules at startup and on later ticks. Include a non-SFO fixture when changing airport-dependent parsing or traffic behavior.

Read other aircraft from the tick snapshot when choosing movement or resolving contention. Use a stable tie-break for simultaneous requests. Verify changes against reversed aircraft order and replay. Route player actions through `tower.execute` once. Deferred actions and automated Ground movement must not add a second player command. A transfer changes responsibility without authorizing a crossing. With a player on Ground, use pavement activity to assign crossings to Tower or Ground. Keep both seats manual in combined shifts. Test the same crossing in Ground and combined modes, including the wait for taxi after transfer and any deferred handoff. Record the position and accepted player commands so replay can reproduce simulated decisions without recording them as player actions.

## Radio

Read back the complete accepted instruction once on the acceptance tick. Keep pending actions separate from that readback. Test a revised clearance before execution, a rejected revision, and a later inability to comply. A new frequency check-in belongs at the actual transfer.

Reserve each call in the shift transcript before scheduling audio. Show a line once at speech onset or on fallback. A partial transcript may prepare audio but only the final transcript may change the live simulation. Send microphone samples only from the push-to-talk interval. Commit once on release and allow at most one speculative readback per transmission. Verify the complete generated transcript before releasing audio. Test a corrected final command and a late response after disarming. Keep generated audio in browser memory and exclude dialogue from reuse. Check both click-only Practice and playback timing when changing delivery.

Treat AI output as a proposal. Corroborate the whole instruction against the original transmission, the current controller and the available actions. For Ground, preserve explicit destinations, ordered taxiways, frequencies and restrictions. Test a plausible substitution between two valid routes and a reply arriving after a seat change.

Scope all radio requests to an explicit scenario or recorded window. Derive pronunciation variants from the authorized callsign and wording in the shared identity and phraseology modules. Apply the same flight eligibility rules to surface, tower and correction parsing. Include a wrong-number case and a second airport when changing verification. Reserve quota before each paid provider operation, including follow-up synthesis. Keep provider logs numeric and exclude transcripts, identifiers and recordings.

## Aircraft

Keep flight IDs opaque. Supply a callsign for IDs that cannot be spoken. Test a registration, a multiword operator and two concurrent flights with the same callsign. Derive strip labels from flight metadata and paint from the catalog.

Add performance and dimensions by actual aircraft type in `src/aircraft/performance.ts`. Keep mesh and paint substitutions in the visual catalog. Use the same type profile for schedule timing, motion and reachable exits. Check the Practice replay, the SFO evening bank and the short-field fixture when changing these values. Wake categories are metadata only.

## Scripts

Use Node.js for all repository scripts, including temporary utilities, asset generators, and skill helpers. Use `.mjs` or Node-compatible `.ts` and document commands with `node` or an npm script.

Do not commit one-off scripts that nobody is expected to run again. Keep those scripts in scratch space and commit scripts only when they support a repeatable workflow.

Cloudflare deploys from `main`.
