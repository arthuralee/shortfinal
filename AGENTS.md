# Working on Short Final

## Comments and documentation

Omit comments and documentation that restate readable code, tests, or configuration. Use clear names and structure where they can make the intent evident. Keep comments and docs concise and focused on facts readers need, such as design rationale, non-obvious invariants, external constraints, source provenance, licensing, and setup or reproduction steps. Keep comments next to the relevant code. Remove stale notes when touching the affected area, and keep progress updates and speculative ideas in issues or pull requests.

## GitHub commit identity

For commits made on Arthur Lee’s behalf, set `git config --local user.email 1904616+arthuralee@users.noreply.github.com` before committing. Check the effective identities with `git var GIT_AUTHOR_IDENT` and `git var GIT_COMMITTER_IDENT`, since environment variables can override Git configuration. Before pushing, identify which commits are new to the destination branch and verify both email addresses on each. If an unpublished commit made on Arthur’s behalf uses his private address, correct its metadata with the verified GitHub noreply address before pushing. Keep GitHub email privacy protection enabled.

## Testing and deployment

Before committing changes covered by CI, run `npm run ci` on the final working tree with the Node version in `.node-version`. This is the command GitHub Actions runs. Verify the affected flows through their normal entry points. Before pushing, follow the [Short Final testing skill](.agents/skills/shortfinal-testing/SKILL.md). Reuse a passing run for the same tree. Repeat after integrating changes.

Run the live radio end-to-end check for changes to radio, the shift controller, or shared build and hosting code. Run the Cloudflare build for Worker, asset packaging, and deployment configuration changes. Fix failures and rerun the affected checks before pushing. If a required check is blocked, leave the changes local and report the blocker.

Keep application code in `src/`, tests beside their modules in `__tests__/`, and static assets in `public/`. Browser tests live in `e2e/`.

## Design and acceptance

For gameplay and workstation decisions, start with [game design](GAME-DESIGN.md). It explains which decisions belong to the controller and where the game deliberately simplifies real operations.

Before changing a rule, identify who owns the data and which layer can change it. Ask what happens at a different airport, with a different aircraft using the same artwork, with two live flights sharing a callsign, and with a second controller or late radio result. For each relevant assumption, add a counterexample that would fail under the shortcut. Use the Lake and Valley fixtures in `src/certification/fixtures/` for geometry variants. Extend discovery-based certification when introducing a new content contract.

Keep the browser entry point responsible for wiring. UI, rendering and radio submit inputs through a seat on the shift host. Only the host advances live time. Never mutate live aircraft from a view, preview, async callback or provider. Keep airport and scenario registries outside the simulation. Inject a resolved mission, use simulation time, and keep art out of motion decisions. When retiring a feature, port its reusable regressions to current scenarios or certification fixtures. Delete the old engine, obsolete shared fields, compatibility flags and unused branches together. Keep historical evidence in test fixtures and keep production imports independent of it.

Production code and browser tests must pass strict TypeScript. Keep partial test doubles in unit tests and check them with `npm run typecheck:tests`. Lower complexity allowances in `scripts/architecture-baseline.json` as branches disappear. Do not raise a limit, disable a rule or change a benchmark to silence a regression. Include a failing fixture when changing a guard.

Run `npm run benchmark` for timing, traffic volume, asset loading or paid-request changes. Inspect warnings against the prior revision under comparable conditions. Report the scenario, checks, regressions and any unverified paths. Keep live radio checks separate from CI.

## Loading and performance

Keep the full content registry in build tools, certification and the debug workbench. The player menu uses summaries and the selected timetable. Load airport geometry, scenery and normalized traffic after Start. Keep radio permissions limited to the fields used to validate the selected window. Extend the menu and radio equivalence tests when adding scenario fields.

Measure both menu and Start costs when moving work between them. Test an unavailable model and a later flight that should stay unloaded. For traffic optimizations, compare with the unoptimized decisions at boundaries and preserve ordering.

## Working conventions

Reproduce bugs and identify the owning layer before editing. Turn play reports into minimal regressions with the playtest-analysis skill. Verify actual movement and state as well as parsing. Preserve the distinction between invalid commands and intentional player mistakes.

Use coherent incremental commits. When work is delegated, agree on interfaces, file ownership and a single integration owner. Keep unrelated work separate. Check the release-check skill before pushing. Distinguish local checks, pushed commits and observed deployments in reports. Identify simulated inputs and untested devices.

Read the relevant instructions under src/airports, aircraft, simulation, radio, server, render, ui and e2e. For changes spanning directories, follow the relevant domain instructions together. Skills under .agents/skills describe content creation, instructions, visual review, playtesting and releases.

## Scripts

Use Node.js for all repository scripts, including temporary utilities, asset generators, and skill helpers. Use `.mjs` or Node-compatible `.ts` and document commands with `node` or an npm script.

Do not commit one-off scripts that nobody is expected to run again. Keep those scripts in scratch space and commit scripts only when they support a repeatable workflow.

Cloudflare deploys from `main`.
