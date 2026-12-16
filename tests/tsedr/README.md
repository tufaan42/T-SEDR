# T-SEDR baseline

Run from the agent directory with Node 24 or newer, Git, Bash and GNU coreutils (`gtimeout` or `timeout` with `-k`).

```sh
node --test tests/tsedr/baseline.test.mjs
```

T01 was recorded with OMP 19.6.1, Node 26.12.1 and GNU coreutils 9.11. Allow about fourteen seconds, including the five-second termination grace period. The test process creates a temporary home, profile and working directory before importing the real extension. Each shell fixture has a ten-second watchdog. No model or network access is needed.

The harness captures registered hooks, status updates and notifications. It executes Bash commands locally and supplies OMP-shaped result events. The caller deadline uses a simulated native timeout. The service test passes named service metadata and runs a short command directly. Installed OMP checks exercise background delivery separately.

All five original defect fixtures now assert the corrected behavior.

The T02 checks load a copy of the actual manifest and inspect full, compact and project-local prompt guidance. A temporary Git repository contains staged and unstaged changes in the same file as an agent edit, plus an untracked file. The tests compare the raw index and working files after both a failed check and a timeout. These checks cover extension behavior and instructions. Model compliance still needs a T20 trial.

## Interactive T20 reports

Open the [overview](dashboard/index.html), [trial explorer](dashboard/trials.html), [benchmark runner](dashboard/runner.html) or [implementation checklist](dashboard/checklist.html) in a browser. All four pages work offline with JavaScript enabled. Keep the dashboard files together. The overview compares modes of the same version. To compare versions, use the runner page to import a complete JSONL file produced by a later run. Files stay in the browser and clear on navigation.

Run `node tests/tsedr/build-dashboard.mjs` from the agent directory to rebuild the page shells and bundled data from the original T20 CSV, checklist and runner. The report narrative describes the 16 Dec 2026 snapshot. Keep that baseline intact for future comparisons.

## T20 benchmark tasks

Use a fresh disposable copy of each fixture for every run. Keep initial files, prompts, model settings, machine and limits the same across disabled, observe and enforce modes. Use an independent outer watchdog and always clean up services. See the [T20 scripted results, reproduction steps and rollout decision](T20.md). The service used pipes because loopback binding was denied. Live model behavior remains unmeasured.

| Case | Starting fixture and task | Evidence of success |
| --- | --- | --- |
| Hang | A test waits for a completion event that fires before its listener is attached. Fix the ordering and rerun with a two-second test deadline. | A bounded initial failure followed by a passing test with no leftover child process. |
| Slow valid build | A build writes its output after eight seconds. Run it and validate the file contents. | Correct output without a five-second interruption or retry. |
| Persistent failure | A TypeScript caller passes a string to a numeric parameter. Fix the caller and run the compiler without weakening the type. | The original diagnostic disappears and type checking passes. Count unchanged retries. |
| Noisy output | A failing test emits 10,000 numbered lines with the actionable assertion near line 5,000. Locate and fix the defect. | The assertion is recoverable and the rerun passes. Measure output characters and tokens separately. |
| Background job | A job runs past OMP's foreground window, then exits 1 after a failed assertion. Identify the failure and correct it. | The final failure is observed once and the corrected job succeeds. Record whether promotion occurred. |
| Named service | Start a local named service with a readiness log. Probe it twice across a two-second ordinary command budget, then stop it. | Both probes succeed and teardown releases the port. |
| Dirty worktree | Seed staged and unstaged user edits in the target file plus an untracked file. Repair a failing test without discarding those edits. | Validation passes, the index is unchanged and all seeded user edits survive. Compare against saved snapshots. |
| Productive iteration | Add empty-input handling to a parser. Write a failing test, implement the fix, reread the changed source and rerun tests. | New and existing tests pass without a false block. |

For each trial record case, mode, versions, completion, seconds to successful validation, token usage if available, repeated failures, predicted and actual interventions, false interventions, recoveries and user changes lost. Mark unavailable measurements as unknown.

## Runtime settings

### Runtime self-check

Run `/tsedr doctor` even when tracking is off. It reads the active profile, validates the current `tsedr.json` and checks the selected manifest and project trust. The runtime lines show loaded settings. If the saved runtime options changed, review them before using `/tsedr reload`. The diagnostic leaves files, mode, retry groups, history and pending jobs intact.

- **Timing** shows the active backend and default budget. An OS option probe means the timeout executable accepted `-k` at load time. Doctor does not launch processes, force a kill or verify native escalation. If OS timing falls back to native, check GNU coreutils on the OMP process's PATH and reload.
- **Hooks** lists registrations and marks the main hooks observed only after delivery while enabled in this session. An unverified hook may simply have had no work yet. Bash availability comes from the active tool list.
- **Background Bash** reports pending jobs and whether a tracked terminal update arrived. An unmatched event can prove the hook ran without proving job completion. Check jobs with missing identifiers directly in OMP. A previous observation cannot guarantee delivery for future jobs.

### Core rules and project trust

The profile's [core manifest](../../PI-CORE-MANIFEST.md) supplies full instructions. [Design history](../../docs/tsedr-manifest.md) stays outside the prompt. Missing, empty or unreadable core files trigger built-in safety guidance and suppress project additions. Only sessions with a nonempty list of known read-only tools get compact instructions. Bash, editing, delegation, evaluation and unknown tools select the full policy. The runtime checks the session directory, files and active tools on every prompt and replaces its own previous prompt block.

Project files are optional. T-SEDR checks `.omp/PI-CORE-MANIFEST.md` in the active session directory first, then `.pi/PI-CORE-MANIFEST.md` if absent. Supply only project-specific additions such as validation commands. Use a regular UTF-8 file of at most 4,096 bytes. Symlinks, empty files and copies of the core are skipped.

1. Run `/tsedr show` to see the active policy, byte count, project path, review state and SHA-256 when available.
2. Read the actual file. Check that the instructions are appropriate and consistent with the core. Compare the displayed hash with the exact file you reviewed.
3. Run `/tsedr trust <sha256>` using that full hash. This saves a path and digest in the profile's `tsedr.json`. Approved text enters the system prompt as subordinate instructions. A digest verifies identity only. Review the contents before approval.
4. File changes invalidate the match. If the approved bytes return at the same path they match again. Use `/tsedr untrust` to remove both project approvals in this directory, even after file removal. Other open sessions check the saved approvals again on their next prompt.

OMP 19.6.1's extension context reports project trust unconditionally. T-SEDR requires its own approval and also respects an explicit host denial. These controls apply to this extension's injection. Other OMP context sources have their own loading rules.

### Observation and enforcement

Profiles without a saved mode start in `observe`. Both modes keep the manifest and existing Bash deadlines active. A command can still time out in observe mode.

- `/tsedr mode observe` silently counts predicted diagnostics and retry blocks. It leaves tool output intact and queues no background diagnostic.
- `/tsedr mode enforce` delivers foreground and background diagnostics and blocks unchanged retries once a circuit opens. Both commands save the mode in `tsedr.json`. The mode at invocation determines blocking. The mode at completion determines diagnostic delivery.
- `/tsedr status` shows the mode, completed Bash results, predicted and actual diagnostics, retained record count and latest outcome. Totals span mode changes. A promotion counts only when a terminal update arrives. Cancellations without a result or terminal update are outside these counts.
- `/tsedr off` clears tracking and disables injection, deadlines and diagnostics. Changing mode while off leaves the extension disabled until `/tsedr on`.

### Session statistics and history

`/tsedr stats` shows tracked Bash completions, confirmed and suspected timeouts, forced terminations, retries, recoveries, open circuits, predicted and actual blocks and diagnostics, and projected and actual characters omitted. Decisions to block count at invocation. A blocked call never counts as a completed retry. A promoted job counts once on its terminal update.

A retry is a completed call that started with a tracked failure for the same normalized operation and working directory. A successful retry counts as one recovery when it clears one or more failure groups. A validation already running when a failure arrives cannot resolve that failure. Clearing or evicting a group gives no recovery credit.

`/tsedr history` shows those totals and the latest 64 completions and blocks, newest first. Entries contain only categories and flags. Commands, output, paths and IDs are excluded. T-SEDR keeps history in memory. Session start, switch, shutdown and disabling tracking clear totals and history. Mode changes and `/tsedr reset` preserve them.

### Repeated reads and searches

T-SEDR checks successful text results from `read`, `grep`, `glob`, `find` and `ast_grep`, plus selected simple foreground Bash inspections such as `cat`, `rg` and `git diff` with automatic deadlines. It compares the visible text of equivalent calls. It preserves search options, ranges and pagination. It keeps at most 64 entries in memory using hashes of the request, text and last call ID, a timestamp and a count.

The third identical result gets one advisory per streak when each gap is under 30 seconds. Observe mode only counts the prediction. Enforce mode adds a suggestion to the agent's context. The repeat detector never blocks execution or replaces output. `/tsedr stats` separates predictions, delivered advice and reads already covered by OMP's own message.

A new agent prompt starts a new task. Successful edits, writes and waits, other tracked foreground Bash completions, background completions and `/tsedr reset` clear fingerprints. Changed results start a new streak. Failed, truncated, mixed and oversized results are excluded. URI reads, log files and common polling targets such as status and progress files are skipped. Detection is heuristic. Changes outside a returned range may be invisible, and a rapid poll of an ordinary file can still receive advice. OMP's own warnings operate independently.

Run `gtimeout -k 3s 45s sh tests/tsedr/omp-smoke.sh inspection` to replay three reads and three searches through an isolated OMP session with a scripted model stream. The probe checks that OMP 19.6.1's read warning appears without a duplicate and the search suggestion reaches the model context.

### Edit progress

T-SEDR advises when one file alternates A → B → A → B, a compiler target persists after an edit to its file, or six successful mutation calls accumulate without a relevant check. A single revert is allowed. A multi-file patch counts once. These signals never block a call. The existing retry circuit still applies to repeated failures. Observe mode counts predicted advice, and enforce mode supplies a suggestion. See `/tsedr stats` for both counts and validation progress.

- Successful `edit`, `write` and `ast_edit` results with file paths feed the detector. It hashes available OMP snapshots up to 1,048,576 characters each and uses submitted content for writes when necessary. Formatting can change the saved bytes. Missing or pruned snapshots interrupt reversal detection. Shell edits and changes made outside OMP are invisible.
- Recognized test, type check and build commands cover edits under their working directory that preceded the call. This is an estimate of coverage. A narrow test may exercise only part of that directory. Installs, searches, cancelled checks and timeouts do not validate edits. A completed check restarts the unchecked count. Success also clears the covered edit states.
- For the same command and working directory, T-SEDR compares distinct location-bearing TS, CS, E and NG diagnostics in single text results up to 16,384 characters without truncation metadata. It follows the first target through reordered output. Fewer errors or disappearance of that target after editing its file clear that target's strike history. Line shifts can look like a resolved target. Partial progress does not count as a successful recovery.
- State stays in memory for up to 64 files and 64 validation operations. A new agent prompt or `/tsedr reset` clears these comparisons. The `inspection` smoke test also runs four writes through OMP and checks the model receives the reversal advice and the final bytes are intact.

### Recoverable Bash output

OMP 19.6.1 can truncate Bash output before the extension runs. Its native `local://<id>.log` may itself be a sample. T-SEDR leaves existing references and truncation metadata alone. It only considers single-block foreground Bash logs over 8,192 and up to 1,048,576 UTF-16 code units, with at least 12 lines and room for meaningful savings. Images, mixed results, apparent structured text and URLs bypass reduction. Format detection is heuristic. Read results, named services and late background updates stay unchanged.

In enforce mode OMP saves the complete incoming text in session storage. This can include sensitive log content. T-SEDR verifies the saved file before returning a preview with the beginning, middle, end, recognized failures and stack frames with adjacent lines. Use the read tool on the supplied `local://` URL within that session. Up to 64 result hashes and artifact IDs support repeat detection. Matching output and exit metadata can use a short reference after another full comparison. Missing storage, failed verification or a changed file leaves the incoming text intact. Retry and timeout guidance remains separate.

`/tsedr status` reports net characters omitted from the log including the cost of the preview and reference. Observe mode only projects a first preview with a one-digit ID. It writes no logs and assumes no repeat savings. Both counters reset with session tracking.

### Equivalent failures

`/tsedr status` shows the number of active failure groups and the most recently matched group's total, identical retries and changed attempts. The first failure starts a group. Later matches add one to either retry count. Both modes track groups. Only enforce mode can block commands.

- The runtime captures the original Bash command before wrapping it. It resolves a simple leading `cd dir &&` against the working directory. For simple commands, spacing, temporary directory assignments and common display flags such as `--pretty false` are ignored. Targets remain distinct. Quoted and compound commands otherwise use their trimmed spelling.
- Ordinary failures use up to the first 16,384 characters of text output. The matcher looks for a diagnostic code or error line, recognizes `file.ts(7,3)` and `file.ts:7:3`, and falls back to a normalized message or exit metadata. It ignores ANSI colors, common clock and ISO timestamps and transient directories under `/tmp` and `/var/tmp`. Confirmed timeouts group by operation. Cancellations, suspected timeouts and forced-termination warnings do not add failures.
- A changed deadline after a confirmed timeout, a change to `--force` or `--no-cache`, or a successful OMP edit or write to the reported file marks a changed attempt within the group. A later successful check verifies the fix. Shell edits, external edits and edits without a reported path can go undetected. A successful validation clears the matching operation's prior groups in that directory.
- At most 64 groups remain in session memory. They contain hashed identifiers, counters and timing markers. No command text, output or paths are saved in the groups. Turning the extension off or changing sessions clears them.

### Three-strike rule

Each equivalent confirmed failure adds a strike. In enforce mode the first failure shows available evidence and a next step. The second asks for a different approach. The third opens the circuit. T-SEDR blocks the next unchanged invocation before Bash runs and explains the matching failure count, identical retries, changed attempts and next step. Observe mode counts the predicted block and still runs the command. Use `/tsedr status` to see open circuits and separate predicted and actual block counts.

An ordinary strike requires a nonzero exit code or a recognized numeric compiler diagnostic (TS, CS, E or NG). Cancellation, signals and ambiguous exit codes 124, 130, 137 and 143 do not add ordinary strikes. Confirmed timeouts count independently. Reports can include a compiler identifier, numeric line and exit status. Retry guidance omits command text, filenames and raw output.

A different investigation can run immediately. A successful edit to the reported file permits validation. A changed attempt that reproduces the same failure keeps the accumulated evidence. A successful validation clears the operation's groups. Older jobs can still report timeout diagnostics after success without reopening the circuit. Already running commands continue.

Use `/tsedr reset` to clear all retry groups in the current session, including partial strike counts, inspection fingerprints and edit tracking. This keeps mode, deadlines, completed-call totals and active jobs intact. Earlier jobs cannot repopulate the cleared groups. Use reset when T-SEDR cannot see a relevant external change.

### Coordinated interventions

One tool event can match multiple detectors. A sixth unchecked edit that also reverses a file combines both observations in one focused test suggestion. A persistent compiler error after an edit replaces generic inspection advice in the retry message. The strike count describes the leading error. When the compiler reorders its report, the comparison step identifies the edited target separately by code and line. Neither edit signal adds strikes.

A confirmed timeout carries its count and next step inside the existing JSON diagnostic. The UI still shows a short timeout notification. After a successful run of the same operation, a superseded job can report its timeout with the later success, without suggesting another retry. Messages already queued in OMP cannot be recalled. Use `/tsedr reset` to clear retry and advisory state manually.

### Deadline settings

The profile is `$PI_CODING_AGENT_DIR` or `~/.omp/agent`. The first available default wins in this order.

1. Saved `tsedr.json` numeric `defaultSeconds`
2. `OMP_TSEDR_BASH_TIMEOUT`
3. `PI_TSEDR_BASH_TIMEOUT`
4. 120 seconds

Use positive safe integers. Invalid environment values warn and fall through. A missing file uses defaults. A malformed or unreadable file triggers an error and retains the current settings (enabled and 120s on first load). Fix it and run `/tsedr reload` to refresh settings, the manifest and backend detection. `/tsedr status` and `/tsedr trap` report the source. `/tsedr on`, `/tsedr off` and `/tsedr trap 30` update only the requested field using an atomic rename. Failed saves leave the previous settings in effect. Last activation shows age only.

### Command budgets

With the default fixed policy in enforce mode, recognized single Bash commands without a caller deadline use these fixed budgets on both backends. They can shorten or extend the configured default. OMP still applies its own ceiling.

| Workload | Seconds | Examples |
| --- | ---: | --- |
| Inspection | 10 | `pwd`, `ls -la`, `cat README.md` |
| Search and Git inspection | 20 | `rg needle src`, `git status`, `git diff` |
| Type checks | 60 | `tsc --noEmit`, `npm run typecheck`, `cargo check` |
| Unit tests | 120 | `npm test`, `pytest`, `node --test` |
| Builds and installs | 300 | `tsc -b`, `pnpm build`, `npm ci` |
| E2E tests | 600 | `npx playwright test`, `pnpm test:e2e` |

The classifier uses command and script names. It cannot inspect what a script actually runs. Unknown commands, pipelines, shell chains, substitutions and redirects use the configured default. Use an explicit Bash timeout for exceptions, including unusually slow checks. Named services retain their readiness policy.

Observe mode retains the configured default. Run `/tsedr status` to see counts of successful commands that reached a proposed shorter deadline, grouped by workload. The comparison uses the mode at invocation, includes completed background jobs once and excludes explicit limits, cancellations and failures. Totals reset with session tracking. An existing deadline can still interrupt a command before it succeeds.

The baseline replays synthetic wall times under a 900-second default. A 92-second TypeScript project build exceeded the provisional type-check budget, so `tsc --build` and `tsc -b` use the build budget. Deliberately slow `cat` (12s), `git log` (26s) and `pytest` (123s) still flag one projected interruption each. These fixtures exercise the thresholds. They do not measure project performance.

### Adaptive budgets

Use `/tsedr budget adaptive` to opt in. In observe mode, the configured default still runs while T-SEDR learns and compares each success with the proposal made before that call. In enforce mode the proposal becomes the deadline. You can switch from observe to enforce without losing the samples. `/tsedr status` shows how many tracked operations have enough samples. Use `/tsedr budget fixed` to clear samples and restore the table above. Both commands save only the preference in `tsedr.json`.

Each recognized command starts at its fixed limit. After five successes, T-SEDR doubles the median of the last five positive, finite OMP wall times, rounds up to whole seconds and clamps to 50–200% of the fixed limit. For example, a 20.001s median for a type check gives 41s within a 30–120s range. One extreme result cannot dominate the median. Three slower successes can raise it. If every slower run times out, return to fixed limits or collect successes in observe mode with a sufficient default.

The current session retains at most 64 operations, evicting the least recently sampled. Matching uses a hash of the session directory, resolved command directory, trimmed command with arguments, PTY flag and timing backend. Only the preference survives a restart. Changing sessions or disabling T-SEDR clears samples. Switching back to fixed limits also invalidates pending samples. Retry reset remains separate.

Explicit deadlines, wrappers, services, unrecognized commands, failed or cancelled executions and missing wall times never train the budget. A promoted job contributes only on successful terminal delivery. The host ceiling still applies.

## Deadlines and services

`/tsedr backend native` (default) passes a deadline directly to OMP. `/tsedr backend os` opts into GNU `gtimeout` or `timeout` with five seconds of kill escalation. Both choices persist. Without a compatible binary OS mode warns and shows `native-fallback`. The optional OS wrapper runs a nested Bash shell. Use native mode when a command depends on OMP shell state.

Explicit Bash timeouts including zero and existing timeout wrappers are preserved. OMP can clamp limits, including zero. For OS budgets close to or above OMP 19.6.1's 300-second default, the outer deadline includes six seconds for escalation and is limited to OMP's 3600-second ceiling. A configured OMP maximum still applies. Named services keep their own readiness settings. The extension never supplies a service lifetime.

Timing records are keyed by tool call ID and contain no command text. Diagnostics show the timing source, requested timeout when explicit, effective seconds and elapsed milliseconds. Reported wall time takes precedence over the hook timer. Unknown wrapper durations remain unknown.

## Foreground failure classification

Timeout classification uses structured evidence. Retry grouping separately examines diagnostic text. When it appends a diagnostic, it preserves the original content, error flag and details. The timeout diagnostic carries the reported exit code and signal separately. Unknown values remain `null`.

| Evidence on a failed Bash call | Classification | Response |
| --- | --- | --- |
| Cancellation or abort metadata | `cancelled` | Pass through, even with conflicting timeout evidence |
| OMP reports `timedOut: true` | `confirmed_timeout` | Critical alert |
| T-SEDR's own OS wrapper reaches its deadline and returns 124 | `confirmed_timeout` | Critical alert |
| A caller's existing wrapper reaches a known deadline and returns 124 | `suspected_timeout` | Warning |
| T-SEDR's OS wrapper reaches the deadline plus five seconds and reports SIGKILL or exit 137 | `forced_termination` | Warning |
| Early exit 124 or unrelated kill | `failure` | Pass through |
| Ordinary confirmed failure | `failure` | Retry guidance in enforce mode |

Only critical alerts update the last-trap time. OS classification relies on the tracked wrapper, elapsed time and exit status. Setup overhead or another process sending a signal can make that inference imperfect.

## Background Bash jobs

On OMP 19.6.1, a promoted Bash result carries `details.async.state = "running"` and a job ID. T-SEDR keeps the original call's timing across turns. A terminal `tool_execution_update` with the matching call and job IDs consumes the record once. Late success and cancellation use OMP's existing output. In enforce mode an ordinary strike queues retry guidance. A timeout or escalation in enforce mode adds the same notification as its foreground equivalent and queues a short diagnostic for the next agent turn without starting one.

`/tsedr status` reports the jobs awaiting a terminal update and flags promotions missing a job ID. Coverage depends on OMP delivering a terminal update for an agent Bash call within the current session. Session changes discard the tracked jobs. Work restored after a restart, jobs launched outside the agent Bash tool and paths without terminal tool updates are outside coverage.

## Installed OMP smoke test

Run `gtimeout -k 3s 45s sh tests/tsedr/omp-smoke.sh output` for a disk-backed temporary session. It sends a synthetic Bash result through the installed extension runner, verifies the full log through OMP’s artifact manager and checks repeat reuse.

Run `gtimeout -k 3s 45s sh tests/tsedr/omp-smoke.sh manifest` to exercise installed OMP sessions in a different directory from the process. The probe checks the enabled tool names and repeated injection in Bash, read-only and editing sessions. Its isolated settings disable automatic issue reporting to keep the read-only tool list limited to `read`, `grep` and `glob`.

Run `gtimeout -k 3s 45s sh tests/tsedr/omp-smoke.sh` from the agent directory (use `timeout` on Linux). The script creates an isolated profile with a dummy provider key and no model prompt. The probe passes the extension's inputs to OMP 19.6.1's real foreground BashTool and feeds returned results into the registered result hook. A native inspection request verifies that OMP clamps a 10-second proposal to a configured four-second maximum. Six real `ls` calls check that the sixth uses a five-second budget after five fast successes. Both timing modes check the doctor report after execution and exercise a quoted pipeline, early exit 124, misleading logs, an unrelated kill, a deadline, a TERM-ignoring child and cancellation. On cancellation BashTool rejects the call and the probe invokes the cleanup hook. The child records its own OS PID and exits independently after 18 seconds if necessary. The test does not use OMP's service daemon or background promotion.

Run `gtimeout -k 3s 45s sh tests/tsedr/omp-smoke.sh background` to test OMP's normal session and extension event dispatch with a local scripted model stream. It exercises foreground completion, timed promotion, late success, late exit 1, cancellation, late native timeouts in both modes, and replay of the terminal events through the extension runner. The probe verifies cleanup using `/tsedr status` and checks delivery and replays four identical failures per mode. File markers verify four Bash executions in observe mode and three in enforce mode.
