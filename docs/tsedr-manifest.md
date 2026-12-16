# T-SEDR manifest reference

## Why the prompt is short

The original Pi manifest mixed runtime instructions with the history of the design. The active OMP manifest keeps the decisions an agent needs while working. The following background stays out of the prompt.

- Sampling, token limits and thinking settings belong to provider and harness configuration. A prompt cannot configure those controls.
- Use the available orchestration tools when authorized. OMP calls its delegation tool `task`. Earlier Pi examples used `Agent`, `Explore` and `Plan`. A checklist can track work, while separate worktrees isolate edits. Creating a branch alone still shares working files.
- Project commands take precedence over generic language examples. Read repository instructions, scripts and CI configuration. Typical checks include the project's type checker, linter and tests for TypeScript, Go tests and vet for Go, or configured Python tests, type checking and linting. Report unavailable checks explicitly.
- Native Bash timing respects the configured command budget and caller overrides. Optional GNU timeout uses a five-second grace period for escalation after the deadline. Service readiness has its own budget. The earlier universal five-second deadline caused false interruptions.
- The agent should report failed checks, recovery decisions and remaining uncertainty. A blanket ban on communication concealed problems. Selective log reads and short reports keep the context usable.
- Earlier proposals for nested microVMs, default SMT verification and syscall anomaly detection were never runtime capabilities here. Use evidence from the actual checks and tool results.

See the [runtime settings and test guide](../tests/tsedr/README.md#runtime-settings) for operating instructions.
