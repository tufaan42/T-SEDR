# T-SEDR · Entropy Trap

T-SEDR helps a coding agent notice when it stops making progress. It tracks shell deadlines, repeated failures, redundant inspections and edit loops. In enforce mode it can block the fourth unchanged attempt after three equivalent failures and offer a recovery step.

## Harness support

| Harness | Status |
| --- | --- |
| Oh My Pi (OMP) | [Working extension](extensions/tsedr-runtime.ts) tested with 19.6.1 |
| Pi | [Earlier source](reference/pi/tsedr-runtime.ts) for porting only. Untested here and missing the OMP improvements |
| Hermes Agent, OpenClaw, Codex, Claude Code | Adapter targets. No integrations included |

The [core manifest](PI-CORE-MANIFEST.md) describes the behavior in plain language. Prompt instructions alone cannot track jobs or enforce decisions. See the [porting guide](docs/porting.md).

## Try it in Oh My Pi

From the repository root, copy the following files into your OMP profile. These commands skip existing files. If either already exists, compare both files before using the pair.

```sh
profile="${PI_CODING_AGENT_DIR:-$HOME/.omp/agent}"
mkdir -p "$profile/extensions"
cp -n extensions/tsedr-runtime.ts "$profile/extensions/"
cp -n PI-CORE-MANIFEST.md "$profile/"
```

Start a fresh OMP session. Run `/tsedr doctor` to check the profile and capabilities, then `/tsedr status` to verify the mode. A fresh profile starts in observe mode. Bash deadlines still apply. Review `/tsedr stats` before opting into `/tsedr mode enforce`. Use `/tsedr mode observe` to return to observation or `/tsedr off` to disable tracking.

Enforcement can save full command logs in local session storage. Keep credentials and private logs out of shared reports. Only trust project manifests you have reviewed.

## Verify and measure

Run from this repository root with Node 24+, Git, Bash and GNU coreutils. The second check also requires OMP.

```sh
node --test tests/tsedr/baseline.test.mjs
sh tests/tsedr/omp-smoke.sh foreground
```

Open [the dashboard](tests/tsedr/dashboard/index.html) locally after cloning. The [48 scripted trials](tests/tsedr/T20.md) compare disabled, observe and enforce modes. No live model was evaluated. One noisy fixture accounts for most of the output reduction.

- [Commands, configuration and test instructions](tests/tsedr/README.md)
- [Implementation history and acceptance checks](T-SEDR-TASKS.md)
- [Manifest design](docs/tsedr-manifest.md)
