# Porting T-SEDR

Keep the [OMP implementation](../extensions/tsedr-runtime.ts) as a behavioral reference. The [older Pi source](../reference/pi/tsedr-runtime.ts) uses a different SDK. Its original manifest is omitted because it recommended restoring whole files after failures, which can discard user work. Use the [current recovery policy](../PI-CORE-MANIFEST.md) when designing a port.

## Start with one harness

1. Document the available session, tool invocation, completion and cancellation events. Record which hooks can modify or block a call. Keep missing capabilities visible in the status report.
2. Start in observe mode. Correlate each result with the invocation ID. Keep promoted jobs pending until a matching terminal event arrives. Deduplicate completion events and clear state on session changes.
3. Replay the [baseline scenarios](../tests/tsedr/README.md) against the host. Verify that a plain exit code of 124 alone cannot trigger a confirmed timeout and that changed attempts can proceed.
4. Enable one intervention at a time. Respect caller deadlines and host permissions. Preserve complete output unless a recoverable copy has been verified. Keep raw commands, private paths and credentials out of exported metrics.
5. Compare disabled, observe and enforce runs on identical fixtures. Publish the harness version, missing features, validation failures, false interventions and any lost edits alongside timing and output sizes.

Keep host SDK imports and configuration paths inside each adapter. Extract shared decision logic when a second implementation can exercise the same tests. Never claim enforcement for a host that only accepts prompt instructions.
