# Working on Short Final

Before every push, follow the [Short Final testing skill](.agents/skills/shortfinal-testing/SKILL.md). Run `npm test` and `npm run test:smoke` against the final changes. Verify the user-facing flows affected by the change through their normal entry points. Use `npm run test:e2e` when the change needs broader browser coverage.

Run the live radio end-to-end check for changes to radio, the shift controller, or shared build and hosting code. Run the Cloudflare build for Worker, asset packaging, and deployment configuration changes. Fix failures and rerun the affected checks before pushing. If a required check is blocked, leave the changes local and report the blocker.

Keep application code in `src/`, tests beside their modules in `__tests__/`, and static assets in `public/`. Browser tests live in `e2e/`.

Cloudflare deploys from `main`.
