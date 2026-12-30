---
name: release-check
description: Verify exactly what will ship before a requested push or deployment.
---

# Verify exactly what will ship before a requested push or deployment.

1. Check git status -sb, fetch the destination, and inspect git log with author and committer emails over destination..HEAD. Check for unrelated commits, divergence, unexpected assets and git diff --check. Preserve collaborators’ changes.

2. Follow shortfinal-testing. Record the tested SHA and distinguish local, simulated and live checks. Retest changes after integration. Push only when requested, without force. Verify the destination with git ls-remote and compare its SHA.

3. Report the revision, pending work and failed or skipped checks. A successful Git push gives no evidence of a live deployment. Verify deployed behavior separately when requested.
