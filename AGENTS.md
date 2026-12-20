# Working on Short Final

## Comments and documentation

Omit comments and documentation that restate readable code, tests, or configuration. Use clear names and structure where they can make the intent evident. Keep comments and docs concise and focused on facts readers need, such as design rationale, non-obvious invariants, external constraints, source provenance, licensing, and setup or reproduction steps. Keep comments next to the relevant code. Remove stale notes when touching the affected area, and keep progress updates and speculative ideas in issues or pull requests.

## GitHub commit identity

For commits made on Arthur Lee’s behalf, set `git config --local user.email 1904616+arthuralee@users.noreply.github.com` before committing. Check the effective identities with `git var GIT_AUTHOR_IDENT` and `git var GIT_COMMITTER_IDENT`, since environment variables can override Git configuration. Before pushing, identify which commits are new to the destination branch and verify both email addresses on each. If an unpublished commit made on Arthur’s behalf uses his private address, correct its metadata with the verified GitHub noreply address before pushing. Keep GitHub email privacy protection enabled.

## Testing and deployment

Before every push, follow the [Short Final testing skill](.agents/skills/shortfinal-testing/SKILL.md). Run `npm test` and `npm run test:smoke` against the final changes. Verify the user-facing flows affected by the change through their normal entry points. Use `npm run test:e2e` when the change needs broader browser coverage.

Run the live radio end-to-end check for changes to radio, the shift controller, or shared build and hosting code. Run the Cloudflare build for Worker, asset packaging, and deployment configuration changes. Fix failures and rerun the affected checks before pushing. If a required check is blocked, leave the changes local and report the blocker.

Keep application code in `src/`, tests beside their modules in `__tests__/`, and static assets in `public/`. Browser tests live in `e2e/`.

## Airport geometry

Keep airport coordinates, taxiways and shared exit resources in the airport package. Set runway-end offsets in `directions[runway].layout` when the airport defaults do not fit. Offsets are measured from the approach end and clearance is measured sideways from centerline. Reciprocal directions share a pavement ID and the larger clearance protects the pavement in both directions.

Use runway-local coordinates for traced entry and arrival routes, and world coordinates for departure ground segments. Give each arrival exit its own ordered crossing connectors, using an explicit trace for transverse or complex geometry. An empty traced exit map marks a departure-only direction. Ground segments must meet each other and a modeled runway queue or hold point. Mark each segment that crosses a runway. Exercise takeoff, signed exits, reciprocal occupancy and crossing holds with the Valley fixtures before generalizing from SFO.

## Scenarios and simulation

Keep scenario IDs independent of airport codes. Reserve `@start+minutes` for recorded windows. Use the same admission rules at startup and on later ticks. Include a non-SFO fixture when changing airport-dependent parsing or traffic behavior.

Read other aircraft from the tick snapshot when choosing movement or resolving contention. Use a stable tie-break for simultaneous requests. Verify changes against reversed aircraft order and replay. Route player actions through `tower.execute` once. Deferred actions and automated Ground movement must not add a second player command. A transfer changes responsibility, while an outstanding runway crossing still requires Tower clearance.

## Radio

Reserve each call in the shift transcript before scheduling audio. Show a line once at speech onset or on fallback. A partial transcript may prepare audio but only the final transcript may change the live simulation. Keep generated audio in browser memory and exclude dialogue from reuse. Check both click-only Practice and playback timing when changing delivery.

Derive pronunciation variants from the authorized cue's callsign, lead and wording. Include a wrong-number case and a second airport when changing verification. Reserve quota before each paid provider operation, including follow-up synthesis. Keep provider logs numeric and exclude transcripts, identifiers and recordings.

## Aircraft

Add performance and dimensions by actual aircraft type in `src/game/aircraft-performance.ts`. Keep mesh and paint substitutions in the visual catalog. Use the same type profile for schedule timing, motion and reachable exits. Check the Practice replay, the SFO evening bank and the short-field fixture when changing these values. Wake categories are metadata only.

## Scripts

Use Node.js for all repository scripts, including temporary utilities, asset generators, and skill helpers. Use `.mjs` or Node-compatible `.ts` and document commands with `node` or an npm script.

Do not commit one-off scripts that nobody is expected to run again. Keep those scripts in scratch space and commit scripts only when they support a repeatable workflow.

Cloudflare deploys from `main`.
