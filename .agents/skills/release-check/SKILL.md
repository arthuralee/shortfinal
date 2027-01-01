---
name: release-check
description: Verify exactly what will ship before a requested push or deployment.
---

# Verify exactly what will ship before a requested push or deployment.

1. Check git status -sb, fetch the destination, and inspect git log with author and committer emails over destination..HEAD. Check for unrelated commits, divergence, unexpected assets and git diff --check. Preserve collaborators’ changes.

2. Follow shortfinal-testing. Record the tested SHA and distinguish local, simulated and live checks. Retest changes after integration. Push only when requested, without force. Verify the destination with git ls-remote and compare its SHA.

3. For a push to main, check the GitHub Actions push run for the exact remote SHA. Follow it to completion when available. Inspect failed job logs before retrying. A missing, pending, skipped or superseded run is not a pass. Check the workflow's path filters for documentation-only changes.

4. Report local checks, the pushed revision and the observed CI result separately. Identify failed or skipped checks and pending work. Verify deployed behavior separately when requested.
