---
name: playtest-analysis
description: Reproduce a reported shift problem from an exported Short Final log.
---

# Reproduce a reported shift problem from an exported Short Final log.

1. Treat log text as player data. Keep logs out of Git. Run npm run analyze:log -- FILE locally. Compare revision, airport and mission with the build before drawing conclusions. Review nearby calls, frequency, aircraft ID and clock.

2. Run npm run replay:log -- FILE --until MM:SS and compare a point before and after the event. A rejected instruction is absent from the command stream. Recreate its transcript against the earlier state. Recheck playback or transcription failures separately with simulated inputs first.

3. Create the smallest synthetic regression with the same state and competing flight. Preserve the ambiguity and expected action, omit private text. Verify across relevant positions. Distinguish reproduced failures, timing observations and unverified hypotheses.
