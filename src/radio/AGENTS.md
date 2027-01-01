# Radio

Queue the whole readback at acceptance, including later crossings, holds and transfers. Follow the [clearance lifecycle](../../SIMULATION.md#from-clearance-to-movement) for completion and amendments. Speech onset makes a reply visible. Completion or text fallback releases the pending instruction.

Keep a queued “say again” only when it is the sole pilot response. If only clarifications remain, keep the newest. Recheck after synthesis reveals a dialogue reply. An interruption can justify a bounded retry of a still-current operational call. Reuse prepared audio when possible. Drop superseded calls and cancel their pending transcript lines. Test a new acknowledgment arriving while a clarification is still generating.

Reserve each call in the shift transcript before scheduling audio. Show a line once at speech onset or on fallback. A partial transcript may prepare audio but only the final transcript may change the live simulation. Send microphone samples only from the push-to-talk interval. Commit once on release and allow at most one speculative readback per transmission. Verify the complete generated transcript before releasing audio. Test a corrected final command and a late response after disarming. Keep generated audio in browser memory and exclude dialogue from reuse. Check both click-only Practice and playback timing when changing delivery.

Handle common phrase variants in shared grammar. Pair each accepted variant with a near miss that would change the clearance. For example, “one niner” contains no runway side, even though “niner” ends in R. Use live position and runway geometry for directional exits. Answer routine radio checks and readiness questions from frequency and aircraft state.

Treat AI output as a proposal. Corroborate the whole instruction against the original transmission, the current controller and the available actions. For Ground, preserve explicit destinations, ordered taxiways, frequencies and restrictions. Test a plausible substitution between two valid routes and a reply arriving after a seat change.

Aim for one to two seconds from push-to-talk release to first audible pilot speech on a free frequency. Measure transcription, interpretation, synthesis and queue or playback delay separately where evidence allows. Report the input source and paid attempts. Preserve full transcript verification even when optimizing latency.

Follow the add-instruction skill. Check authorized pronunciation and controller eligibility with the corresponding server checks.
