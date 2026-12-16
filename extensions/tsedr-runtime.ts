/**
 * T-SEDR Autonomous Runtime Engine — omp port of ~/.pi/agent/extensions/tsedr-runtime.ts.
 *
 * Core mechanisms:
 *   1. MANIFEST INJECTION — appends core rules and approved project additions to
 *      the system prompt via `before_agent_start`. Compact variant for read-only agents.
 *   2. HARDENED ENTROPY TRAP (§4) — uses native Bash deadlines by default.
 *      Optional OS enforcement uses `timeout` or `gtimeout` with `-k 5s` escalation.
 *   3. DIAGNOSTIC INJECTION (§5) — classify failures using OMP metadata and
 *      tracked deadlines. Reserve critical alerts for confirmed timeouts.
 *   4. PERSISTENT CONFIG — ~/.omp/agent/tsedr.json (or $PI_CODING_AGENT_DIR/tsedr.json).
 */

import { closeSync, constants, existsSync, fstatSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";

const AGENT_DIR = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".omp", "agent");
const GLOBAL_MANIFEST_PATH = join(AGENT_DIR, "PI-CORE-MANIFEST.md");
const CONFIG_PATH = join(AGENT_DIR, "tsedr.json");

const RECOVERY = "Preserve staged, unstaged and untracked work. Compare the pre-edit snapshot, your patch and current contents. Undo only edits proven to belong to this attempt. If uncertain, leave the files intact and explain why.";

const COMPACT = `# T-SEDR core (read-only)
Use targeted reads and searches. Keep logs private and summarize relevant evidence. Respect project validation instructions and report checks you cannot run. Preserve staged, unstaged and untracked work. Leave files and the index intact. Report failures and uncertainty. Core rules take precedence over project additions.`;

const FALLBACK = `# T-SEDR core (built-in fallback)
Core rules take precedence over project additions. Prefer an isolated worktree. Take a pre-edit snapshot including the index. ${RECOVERY}
Run project validation before claiming success. Report failed or unavailable checks. Respect configured deadlines. After three equivalent failures stop unchanged retries and investigate.`;

const READ_ONLY = new Set(["read", "grep", "glob", "find", "ast_grep", "web_search", "ask", "wait"]);
const START = "<!-- T-SEDR managed policy -->\n";
const MAX_PROJECT_BYTES = 4096;

interface ProjectPolicy {
	path: string;
	state: "trusted" | "untrusted" | "changed" | "unavailable" | "denied";
	hash?: string;
	addition?: string;
}

function projectPaths(ctx: ExtensionContext): string[] {
	if (!ctx.cwd) return [];
	try {
		const root = realpathSync(ctx.cwd);
		return [".omp", ".pi"].map(dir => join(root, dir, "PI-CORE-MANIFEST.md"));
	} catch {
		return [];
	}
}

function projectPolicy(ctx: ExtensionContext): ProjectPolicy | undefined {
	for (const path of projectPaths(ctx)) {
		try {
			if (ctx.isProjectTrusted?.() === false) return { path, state: "denied" };
			if (realpathSync(path) !== path) return { path, state: "unavailable" };
			const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
			try {
				const stat = fstatSync(fd);
				if (!stat.isFile() || stat.size > MAX_PROJECT_BYTES) return { path, state: "unavailable" };
				const data = Buffer.alloc(MAX_PROJECT_BYTES + 1);
				const bytes = readSync(fd, data, 0, data.length, 0);
				if (bytes !== stat.size || !bytes) return { path, state: "unavailable" };
				const raw = data.subarray(0, bytes);
				const addition = new TextDecoder("utf-8", { fatal: true }).decode(raw).trim();
				if (!addition || addition.includes("# T-SEDR core") || addition.includes(START.trim())) return { path, state: "unavailable" };
				const hash = createHash("sha256").update(raw).digest("hex");
				// A different session can revoke trust between prompts.
				const pin = readConfig().trustedManifests?.[path];
				if (pin !== hash) return { path, hash, state: pin ? "changed" : "untrusted" };
				return { path, hash, state: "trusted", addition };
			} finally {
				closeSync(fd);
			}
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") return { path, state: "unavailable" };
		}
	}
}

interface TsedrConfig {
	trustedManifests?: Record<string, string>;
	mode?: "observe" | "enforce";
	enabled?: boolean;
	defaultSeconds?: number;
	backend?: "native" | "os";
	budget?: "fixed" | "adaptive";
}

function validSeconds(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function parseSeconds(raw: string): number | undefined {
	const value = /^\d+$/.test(raw) ? Number(raw) : NaN;
	return validSeconds(value) ? value : undefined;
}

function readConfig(): TsedrConfig {
	let raw: string;
	try {
		raw = readFileSync(CONFIG_PATH, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
		throw error;
	}
	const cfg = JSON.parse(raw);
	if (!cfg || typeof cfg !== "object" || Array.isArray(cfg) ||
		(cfg.trustedManifests !== undefined && (!cfg.trustedManifests || typeof cfg.trustedManifests !== "object" ||
			Array.isArray(cfg.trustedManifests) || Object.values(cfg.trustedManifests).some(hash => typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash)))) ||
		(cfg.mode !== undefined && cfg.mode !== "observe" && cfg.mode !== "enforce") ||
		(cfg.budget !== undefined && cfg.budget !== "fixed" && cfg.budget !== "adaptive") ||
		(cfg.backend !== undefined && cfg.backend !== "native" && cfg.backend !== "os") ||
		(cfg.enabled !== undefined && typeof cfg.enabled !== "boolean") ||
		(cfg.defaultSeconds !== undefined && !validSeconds(cfg.defaultSeconds))) {
		throw new Error("Invalid settings");
	}
	return cfg;
}

type ConfigChange = TsedrConfig | ((current: TsedrConfig) => TsedrConfig);

function saveConfig(patch: ConfigChange): TsedrConfig {
	const current = readConfig();
	const cfg = { ...current, ...(typeof patch === "function" ? patch(current) : patch) };
	const temp = CONFIG_PATH + "." + randomUUID() + ".tmp";
	try {
		writeFileSync(temp, JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600, flag: "wx" });
		renameSync(temp, CONFIG_PATH);
	} catch (error) {
		rmSync(temp, { force: true });
		throw error;
	}
	return cfg;
}

function detectTimeoutBin(): string | undefined {
	for (const bin of ["gtimeout", "timeout"]) {
		try {
			execFileSync(bin, ["-k", "1s", "1s", "true"], { stdio: "ignore", timeout: 1500, killSignal: "SIGKILL" });
			return bin;
		} catch {
			// Try the other binary before falling back to OMP.
		}
	}
}

/** Escape literal quotes inside the OS wrapper's single-quoted argument. */
function singleQuoteEscape(s: string): string {
	return s.replace(/'/g, `'\\''`);
}

function digest(...parts: unknown[]) {
	return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function stableText(text: string) {
	return text.replace(/\x1b\[[0-9;]*m/g, "")
		.replace(/(?:\d{4}-\d\d-\d\d[T ])?\d\d?:\d\d:\d\d(?:[.,]\d+)?(?:Z|[+-]\d\d:\d\d)?/g, "")
		.replace(/(?:\/private)?\/(?:tmp|var\/tmp)\/[^/\s:]+/g, "<tmp>")
		.replace(/\s+/g, " ").trim();
}

function operationFor(command: string, cwd: string, seconds?: number) {
	const cd = /^cd\s+(?:'([^']+)'|"([^"$]+)"|([^\s;&|$]+))\s*&&\s*(.+)$/s.exec(command.trim());
	if (cd) cwd = resolve(cwd, cd[1] ?? cd[2] ?? cd[3]);
	const raw = cd?.[4] ?? command.trim();
	// Preserve shell syntax and quoted arguments. Only simplify flat invocations.
	const simple = !/['"\\|;&$()<>\n]/.test(raw);
	const invocation = simple ? raw.replace(/\s+/g, " ").replace(/(?:^| )TMPDIR=\S+ /, " ").trim() : raw;
	const attempt = simple ? invocation
		.replace(/ (?:--verbose|--debug|--silent|--pretty (?:true|false)|--color(?:=\w+)?)(?= |$)/g, "")
		: invocation;
	const operation = simple ? attempt.replace(/ (?:--no-cache|--force)(?= |$)/g, "") : attempt;
	return { cwd, operation: digest(cwd, operation), attempt: digest(attempt), timedAttempt: digest(attempt, seconds) };
}

type Output = readonly { type: string; text?: string }[] | undefined;

function evidence(content: Output, cwd: string, details: BashDetails) {
	let text = "";
	for (const block of content ?? []) {
		if (block.type === "text" && block.text) text += block.text.slice(0, 16384 - text.length) + "\n";
		if (text.length >= 16384) break;
	}
	const lines = text.split(/\r?\n/).map(line => line.replace(/\x1b\[[0-9;]*m/g, "").trim()).filter(Boolean);
	const line = lines.find(l => /\b[A-Z]{1,8}\d{3,}\b/.test(l))
		?? lines.find(l => /\b(?:error|fatal|failed|exception)\b/i.test(l)) ?? lines[0] ?? "";
	const location = /(?:^|\s)([^\s():]+\.[\w+-]+)(?:\((\d+),\s*(\d+)\)|:(\d+)(?::(\d+))?)/.exec(line);
	const path = location ? resolve(cwd, location[1]) : undefined;
	const code = /\b(?:[A-Z]{1,8}\d{3,}|(?!ERROR\b)E[A-Z]{3,})\b/.exec(line)?.[0];
	const message = stableText(location ? line.slice(location.index + location[0].length) : line);
	const reason = code ?? (message || [details.exitCode ?? details.exit_code, details.signal]);
	const file = path ? digest(path) : undefined;
	const source = path ? relative(cwd, path) : undefined;
	const signature = digest(reason, path && source?.startsWith("../") ? stableText(path) : source, location?.[2] ?? location?.[4], location?.[3] ?? location?.[5]);
	const number = location?.[2] ?? location?.[4];
	// Only expose short numeric compiler identifiers and line numbers in retry guidance.
	const compiler = code && /^(?:TS|CS|E|NG)\d{3,6}$/.test(code) ? code : undefined;
	return { file, signature, compiler, line: number && number.length <= 8 ? number : undefined };
}

interface Mutation {
	path?: string;
	resolvedPath?: string;
	oldText?: string;
	newText?: string;
	snapshotsPruned?: boolean;
}

// Only compare complete, bounded location-bearing compiler reports.
function compilerReport(content: Output, cwd: string, details: BashDetails) {
	if (details.truncated || details.truncation || details.meta?.truncation || details.artifactId != null) return;
	const text = content?.[0]?.text;
	if (content?.length !== 1 || typeof text !== "string" || text.length > 16384) return;
	const errors = new Map<string, ReturnType<typeof evidence>>();
	for (const line of text.split(/\r?\n/)) {
		if (!/\b(?:TS|CS|E|NG)\d{3,6}\b/.test(line) || /\bwarning\b/i.test(line)) continue;
		const item = evidence([{ type: "text", text: line }], cwd, details);
		if (item.compiler && item.file) errors.set(item.signature, item);
	}
	return errors.size ? errors : undefined;
}

interface FailureGroup {
	timeout: boolean;
	compiler?: string;
	exitCode?: number;
	line?: string;
	operation: string;
	attempt: string;
	file?: string;
	editedAt?: number;
	failedAt: number;
	started: number;
	total: number;
	identical: number;
	changed: number;
}

const STRIKE_LIMIT = 3;

function retryGuidance(group: FailureGroup, stalled?: string, limit?: string) {
	const exit = group.exitCode === undefined ? "exit unknown" : "exit " + group.exitCode;
	const evidence = group.timeout ? "confirmed timeout" + (limit ? ", " + limit : "")
		: group.compiler ? group.compiler + ", " + exit : exit;
	const location = group.line ? " at line " + group.line : "";
	const retries = group.total >= STRIKE_LIMIT ? `, ${group.identical} identical retries, ${group.changed} changed attempts` : "";
	const summary = `${group.total} matching failure${group.total === 1 ? "" : "s"} (${evidence}${location})${retries}.`;
	const next = stalled ?? (group.timeout ? "Time the slow step in isolation."
		: group.file ? "Inspect the reported source line for the failing input."
		: "Run a narrower check to isolate the first error.");
	if (group.total >= STRIKE_LIMIT) return `Circuit open. ${summary} ${next} Change the attempt or use /tsedr reset after an external fix.`;
	return group.total === 2 ? `${summary} Change approach. ${next}` : `${summary} ${next}`;
}

const budgets = { inspection: 10, search: 20, typecheck: 60, unit: 120, build: 300, e2e: 600 };
type Workload = keyof typeof budgets;

const SAMPLE_COUNT = 5;

function calibratedBudget(kind: Workload, samples?: number[]) {
	const fixed = budgets[kind];
	if (!samples || samples.length < SAMPLE_COUNT) return fixed;
	const medianMs = [...samples].sort((a, b) => a - b)[Math.floor(SAMPLE_COUNT / 2)];
	return Math.min(fixed * 2, Math.max(fixed / 2, Math.ceil(2 * medianMs / 1000)));
}

function workload(command: string): Workload | undefined {
	// Classify only a single literal invocation. Never infer intent from a substring.
	if (/[\r\n]/.test(command)) return;
	const flat = command.trim().replace(/'[^']*'|"[^"$`\\]*"/g, "@");
	if (/[^\w@%+.,:/= ~\t-]/.test(flat)) return;
	const words = flat.split(/[ \t]+/);
	const [tool, action] = words;
	if (words.some(word => /^--watch(?:All)?(?:=|$)/.test(word))) return;
	if (tool === "tail" && words.some(word => /^(?:-[fF]|--follow(?:=|$))/.test(word))) return;
	if (/^(?:pwd|ls|cat|head|tail|wc|stat|file|which|uname)$/.test(tool)) return "inspection";
	if (/^(?:rg|grep|fgrep|egrep)$/.test(tool)) return "search";
	if (tool === "find" && !words.some(w => /^-(?:exec|ok|delete)/.test(w))) return "search";
	if (tool === "git" && /^(?:status|diff|log|show|grep|ls-files|rev-parse|branch|blame)$/.test(action)) {
		if (action === "branch" && words.length > 2) return;
		return "search";
	}
	if (/^(?:npm|pnpm|yarn|bun)$/.test(tool)) {
		if (/^(?:install|ci|add)$/.test(action)) return "build";
		const script = action === "run" ? words[2] : action;
		if (/^(?:test:e2e|e2e|playwright:test)$/.test(script)) return "e2e";
		if (/^(?:test|test:unit|unit)$/.test(script)) return "unit";
		if (/^(?:typecheck|type-check|check:types)$/.test(script)) return "typecheck";
		if (script === "build") return "build";
	}
	const invocation = words.join(" ").replace(/^(?:npx|bunx|pnpm exec) /, "");
	if (/^(?:tsc|vue-tsc) (?:--build|-b)(?: |$)/.test(invocation)) return "build";
	if (/^(?:tsc|vue-tsc|mypy|pyright|cargo check)(?: |$)/.test(invocation)) return "typecheck";
	if (/^(?:pytest|jest|vitest|go test|cargo test|node --test|python3? -m (?:pytest|unittest))(?: |$)/.test(invocation)) return "unit";
	if (/^(?:playwright test|cypress run)(?: |$)/.test(invocation)) return "e2e";
	if (/^(?:(?:cargo|go|vite|next) build|(?:python3? -m )?pip3? install)(?: |$)/.test(invocation)) return "build";
}

const inspectionTools = new Set(["read", "grep", "glob", "find", "ast_grep"]);
const pollingTarget = /:\/\/|\.log\b|(?:^|[\s/._-])(?:status|progress|heartbeat|health|ready|watch|poll)(?:$|[\s/._:-])/i;

function inspectionKey(tool: string, input: Record<string, unknown>, cwd: string) {
	const { path = ".", ...args } = input;
	if (typeof path !== "string" || pollingTarget.test(path) || input.poll || input.watch || input.verify) return;
	// Keep selectors, patterns, search flags and pagination distinct.
	return digest(tool, cwd, resolve(cwd, path), Object.keys(args).sort().map(key => [key, args[key]]));
}

interface Timing extends ReturnType<typeof operationFor> {
	superseded?: boolean;
	inspection?: string;
	validation?: boolean;
	retry: boolean;
	recovered?: boolean;
	predictedBlock: boolean;
	projected?: { kind: Workload; seconds: number };
	sample?: { key: string; generation: number };
	started: number;
	source: "caller" | "wrapper" | "native" | "os";
	requested?: number;
	seconds?: number;
}

// Keep unfamiliar wrapper syntax intact and report its deadline as unknown.
function wrapper(command: string) {
	const stripped = command.replace(/^(?:\s*[a-zA-Z_][a-zA-Z0-9_]*=(?:'[^']*'|"[^"]*"|\S+)\s*)+/, "");
	const match = /^\s*(?:env\s+(?:\w+=\S+\s+)*)?(?:\S*\/)?(g?timeout|timelimit)(?=\s|$)(.*)/.exec(stripped);
	if (!match) return;
	const time = /^\s+(?:(?:-k\s+\S+|--kill-after=\S+)\s+)?(\d+(?:\.\d+)?)([smhd]?)\s/.exec(match[2]);
	const scale = { s: 1, m: 60, h: 3600, d: 86400 };
	const value = time && Number(time[1]) * scale[(time[2] || "s") as keyof typeof scale];
	return { seconds: value && Number.isFinite(value) ? value : undefined };
}

function effectiveLimit(timing: Timing | undefined, native?: number) {
	if (timing?.source === "wrapper" && !timing.seconds) return;
	if (native && native > 0) {
		return timing?.source === "wrapper" || timing?.source === "os"
			? Math.min(native, timing.seconds ?? native) : native;
	}
	return timing?.seconds || undefined;
}

const KILL_GRACE_SECONDS = 5;

interface BashDetails {
	meta?: { truncation?: unknown };
	artifactId?: string;
	truncated?: boolean;
	truncation?: unknown;
	timedOut?: boolean;
	cancelled?: boolean;
	canceled?: boolean;
	aborted?: boolean;
	async?: { state?: string; jobId?: string };
	timeoutSeconds?: number;
	wallTimeMs?: number;
	exitCode?: number;
	exit_code?: number;
	signal?: string | number;
}

function classifyOutcome(failed: boolean, details: BashDetails, timing: Timing | undefined, elapsed: number | undefined) {
	if (details.cancelled || details.canceled || details.aborted || details.async?.state === "cancelled") {
		return "cancelled";
	}
	if (!failed) return "success";
	if (details.timedOut === true) return "confirmed_timeout";

	// Compare against the wrapper's own deadline, even when OMP has a shorter cap.
	if (!timing?.seconds || elapsed === undefined || elapsed < timing.seconds * 1000 ||
		effectiveLimit(timing, details.timeoutSeconds) !== timing.seconds) return "failure";
	const code = details.exitCode ?? details.exit_code;
	if (details.signal === "SIGKILL" || details.signal === 9 || (!details.signal && code === 137)) {
		return timing.source === "os" && elapsed >= (timing.seconds + KILL_GRACE_SECONDS) * 1000
			? "forced_termination" : "failure";
	}
	if (code === 124 && !details.signal) {
		if (timing.source === "os") return "confirmed_timeout";
		if (timing.source === "wrapper") return "suspected_timeout";
	}
	return "failure";
}

// Only compact plain Bash logs. Never re-spill OMP's own samples or read results.
function logExcerpt(text: string) {
	if (text.length <= 8192 || text.length > 1_048_576 || /\0|:\/\//.test(text)) return;
	if (/^\s*(?:[\[{"<]|---)/.test(text) || /^\s*\w+:\s/.test(text) && !/^\s*(?:error|fatal|panic|fail):/i.test(text)) return;
	const lines = text.split("\n");
	const middle = Math.floor(lines.length / 2);
	if (lines.length < 12 || lines.slice(0, 4).every(line => /[,\t]/.test(line))) return;
	const evidence = /\b(?:fail(?:ed|ures?)?|fatal|panic|traceback|\w*(?:error|exception)|[A-Z]+\d{3,})\b|^\s*(?:at |File "|#\d+\s)/i;
	const kept: string[] = [];
	let gap = false;
	let previous = false;
	let current = evidence.test(lines[0]);
	for (let i = 0; i < lines.length; i++) {
		const next = i + 1 < lines.length && evidence.test(lines[i + 1]);
		if (i < 4 || i >= lines.length - 4 || Math.abs(i - middle) <= 2 || previous || current || next) {
			if (gap) kept.push("[…]");
			kept.push(lines[i]);
			gap = false;
		} else gap = true;
		previous = current;
		current = next;
	}
	const excerpt = kept.join("\n");
	if (excerpt.length + 128 < text.length) return excerpt;
}

async function matchesArtifact(path: string, text: string) {
	const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const stat = await file.stat();
		if (!stat.isFile() || stat.size !== Buffer.byteLength(text)) return false;
		const bytes = Buffer.alloc(stat.size + 1);
		const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
		return bytesRead === stat.size && bytes.toString("utf8", 0, bytesRead) === text;
	} finally {
		await file.close();
	}
}

export default function tsedrRuntimeExtension(pi: ExtensionAPI) {
	let enabled = true;
	let mode: "observe" | "enforce" = "observe";
	type Outcome = ReturnType<typeof classifyOutcome>;
	type RecordEntry = {
		outcome: Outcome | "blocked";
		action: "predicted" | "actual" | "none";
		background: boolean;
		retry?: boolean;
		recovered?: boolean;
		predictedBlock?: boolean;
	};
	const recent: RecordEntry[] = [];
	function remember(entry: RecordEntry) {
		recent.push(entry);
		if (recent.length > 64) recent.shift();
	}
	const emptyCounts = { predictedEdits: 0, editAdvice: 0, progress: 0,
		predictedRepeats: 0, repeats: 0, nativeRepeats: 0,
		completed: 0, predicted: 0, actual: 0, predictedBlocks: 0, blocks: 0,
		confirmed_timeout: 0, suspected_timeout: 0, forced_termination: 0, retries: 0, recoveries: 0 };
	let counts = { ...emptyCounts };
	let output = { projected: 0, actual: 0, artifacts: new Map<string, string>() };

	// One verification pass is normal. Advise once on the third identical result.
	const inspections = new Map<string, { hash: string; last: number; count: number; id: string }>();
	function repeatAdvice(key: string, id: string, content: Output, details: BashDetails, failed: boolean, read = false) {
		const block = content?.[0];
		if (failed || details.async || details.timedOut || details.signal || details.cancelled || details.canceled || details.aborted ||
			(details.exitCode ?? details.exit_code ?? 0) !== 0 || details.truncated || details.truncation || details.meta?.truncation ||
			details.artifactId != null || content?.length !== 1 || block?.type !== "text" || typeof block.text !== "string" || !block.text || block.text.length > 1_048_576) {
			inspections.delete(key);
			return;
		}
		const previous = inspections.get(key);
		const call = digest(id);
		if (id && previous?.id === call) return;
		// OMP 19.6.1 appends its own repeat notice. Verify the preceding bytes before deferring.
		const suffix = read && previous ? block.text.search(/\n\n\[You have received this identical output \d+ times\. Re-reading .* with the edit\.\]$/) : -1;
		const native = suffix >= 0 && previous?.hash === createHash("sha256").update(block.text.slice(0, suffix)).digest("hex");
		const hash = native ? previous.hash : createHash("sha256").update(block.text).digest("hex");
		const last = performance.now();
		const count = previous?.hash === hash && last - previous.last < 30_000 ? previous.count + 1 : 1;
		inspections.delete(key);
		inspections.set(key, { hash, last, count, id: call });
		if (inspections.size > 64) inspections.delete(inspections.keys().next().value!);
		if (count !== 3) return;
		if (native) {
			counts.nativeRepeats++;
			return;
		}
		if (mode === "observe") {
			counts.predictedRepeats++;
			return;
		}
		counts.repeats++;
		return { additionalContext: "[T-SEDR] This inspection returned the same text 3 times. Reuse the result or narrow the range or query. If polling, wait for a change before checking again." };
	}

	async function compactLog(text: string, details: BashDetails, failed: boolean, ctx: ExtensionContext) {
		if (details.meta?.truncation || details.truncation || details.truncated || details.artifactId != null) return;
		const excerpt = logExcerpt(text);
		if (!excerpt) return;
		const preview = (id: string) => excerpt + "\n[T-SEDR] Full output at local://" + id + ".log";
		if (mode === "observe") {
			output.projected += text.length - preview("0").length;
			return;
		}
		const session = output;
		try {
			const manager = ctx.sessionManager;
			const hash = digest(failed, details.exitCode ?? details.exit_code, details.timedOut, text);
			const previous = session.artifacts.get(hash);
			const id = previous ?? await manager.saveArtifact(text);
			if (typeof id !== "string" || !/^\d+$/.test(id)) return;
			const path = await manager.getArtifactPath(id);
			if (!path || !await matchesArtifact(path, text)) {
				session.artifacts.delete(hash);
				return;
			}
			if (session !== output || !enabled || mode !== "enforce") return;
			session.artifacts.set(hash, id);
			if (session.artifacts.size > 64) session.artifacts.delete(session.artifacts.keys().next().value!);
			const result = previous ? `[T-SEDR] Unchanged output. Read local://${id}.log` : preview(id);
			session.actual += text.length - result.length;
			return result;
		} catch {
			return;
		}
	}
	let defaultSeconds = 120;
	let source = "built-in";
	let problem = "";
	let warnings: string[] = [];
	let hasManifest = false;
	let preferOS = false;
	let timeoutBin: string | undefined;
	let lastTrapAt: number | undefined;
	const groups = new Map<string, FailureGroup>();
	let latestGroup: FailureGroup | undefined;
	const interrupted = new Map<string, number>();
	let adaptive = false;
	let generation = 0;
	const timings = new Map<string, number[]>();

	function clearSamples() {
		generation++;
		timings.clear();
	}

	const pending = new Map<string, Timing>();
	const background = new Map<string, { jobId: string; timing: Timing }>();
	let missingJobId = false;
	const observed = new Set<string>();
	let matchedBackground = false;
	pi.on("tool_execution_end", event => { pending.delete(event.toolCallId); });
	pi.on("turn_end", () => { pending.clear(); });

	const edits = new Map<string, { states: string[]; scopes: string[]; at: number; unchecked: number[] }>();
	const checks = new Map<string, { at: number; target: string; file: string; count: number }>();
	let taskStart = -Infinity;
	function clearEdits() {
		taskStart = performance.now();
		edits.clear();
		checks.clear();
	}

	function editAdvice(message: string) {
		if (mode === "observe") {
			counts.predictedEdits++;
			return;
		}
		counts.editAdvice++;
		return message;
	}

	function recordEdits(items: Mutation[], cwd: string) {
		const now = performance.now();
		let reversal = false;
		const unchecked = () => new Set([...edits.values()].flatMap(edit => edit.unchecked)).size;
		const before = unchecked();
		for (const item of items) {
			const path = item?.path ?? item?.resolvedPath;
			if (typeof path !== "string" || !path || path.includes("://")) continue;
			const absolute = resolve(cwd, path);
			const file = digest(absolute);
			const previous = edits.get(file);
			const states = previous?.states ?? [];
			const snapshot = (text?: string) => !item.snapshotsPruned && typeof text === "string" && text.length <= 1_048_576 ? digest(text) : undefined;
			const from = snapshot(item.oldText);
			const to = snapshot(item.newText);
			if (to && (from ?? states.at(-1)) === to) continue;
			if (!to || (from && from !== states.at(-1))) states.length = 0;
			if (from && !states.length) states.push(from);
			if (to) {
				if (states.length === 3 && states[0] === states[2] && states[1] === to) {
					reversal = true;
					states.length = 0;
				}
				states.push(to);
				if (states.length > 3) states.shift();
			}
			for (const group of groups.values()) if (group.file === file) group.editedAt = now;
			const scopes: string[] = [];
			for (let dir = dirname(absolute); scopes.length < 32; dir = dirname(dir)) {
				scopes.push(digest(dir));
				if (dir === cwd || dir === dirname(dir)) break;
			}
			edits.delete(file);
			edits.set(file, { states, scopes, at: now, unchecked: [...(previous?.unchecked ?? []).slice(-5), now] });
			if (edits.size > 64) edits.delete(edits.keys().next().value!);
		}
		const overdue = before < 6 && unchecked() >= 6;
		const message = reversal ? (overdue ? "Six edits without validation. " : "") +
			"One file alternated A → B → A → B. Run a focused check to compare the two states."
			: overdue ? "Six edits without a relevant validation. Run the smallest affected test or type check before editing further." : undefined;
		const additionalContext = message && editAdvice(message);
		if (additionalContext) return { additionalContext: "[T-SEDR] " + additionalContext };
	}

	function trackValidation(outcome: Outcome, timing: Timing, details: BashDetails, content: Output) {
		const { operation, started, cwd } = timing;
		if (!timing.validation || timing.superseded || started < taskStart || details.signal || details.timedOut) return;
		const code = details.exitCode ?? details.exit_code;
		const success = outcome === "success" && !code;
		if (!success && (outcome !== "failure" || [124, 130, 137, 143].includes(code ?? 0))) return;
		const prior = checks.get(operation);
		if (prior && prior.at > started) return;
		const report = success ? undefined : compilerReport(content, cwd, details);
		if (!success && !report && !code) return;
		const scope = digest(cwd);
		let validated = false;
		for (const [file, edit] of edits) {
			if (edit.at > started || !edit.scopes.includes(scope)) continue;
			if (success) edits.delete(file);
			else edit.unchecked = [];
			validated = true;
		}
		if (success) {
			checks.delete(operation);
			if (validated) counts.progress++;
			return;
		}
		if (!report) return;
		// A compiler may reorder errors between runs. Follow the original target while it persists.
		const target = prior && report.has(prior.target) ? prior.target : report.keys().next().value!;
		const diagnostic = report.get(target)!;
		const file = diagnostic.file!;
		const at = performance.now();
		checks.delete(operation);
		checks.set(operation, { at, target, file, count: report.size });
		if (checks.size > 64) checks.delete(checks.keys().next().value!);
		if (!prior) return;
		const edit = edits.get(prior.file);
		if (!edit || edit.at <= prior.at || edit.at > started) return;
		if (report.size < prior.count || !report.has(prior.target)) {
			counts.progress++;
			edits.delete(prior.file);
			const key = digest(operation, "failure", prior.target);
			if (groups.get(key) === latestGroup) latestGroup = undefined;
			groups.delete(key);
			return;
		}
		const location = diagnostic.line ? " at line " + diagnostic.line : "";
		return editAdvice(`The same compiler diagnostic remains after an edit. Compare expected and actual values for ${diagnostic.compiler}${location}.`);
	}

	let resetAt = -Infinity;
	function resetRetries() {
		resetAt = performance.now();
		inspections.clear();
		clearEdits();
		groups.clear();
		latestGroup = undefined;
	}

	function resetTracking() {
		resetRetries();
		output = { projected: 0, actual: 0, artifacts: new Map() };
		counts = { ...emptyCounts };
		recent.length = 0;
		pending.clear();
		interrupted.clear();
		clearSamples();
		background.clear();
		observed.clear();
		matchedBackground = false;
		missingJobId = false;
		lastTrapAt = undefined;
	}
	pi.on("session_shutdown", resetTracking);
	pi.on("session_switch", resetTracking);

	// Project approvals refresh on every prompt, independent of loaded settings.
	function settingsKey(cfg: TsedrConfig) {
		return digest(cfg.enabled, cfg.mode, cfg.backend, cfg.defaultSeconds, cfg.budget);
	}
	let loadedSettings: string | undefined;

	function apply(cfg: TsedrConfig) {
		loadedSettings = settingsKey(cfg);
		mode = cfg.mode ?? "observe";
		adaptive = cfg.budget === "adaptive";
		if (cfg.enabled !== false && !adaptive) clearSamples();
		enabled = cfg.enabled ?? true;
		if (!enabled) resetTracking();
		preferOS = cfg.backend === "os";
		defaultSeconds = cfg.defaultSeconds ?? 120;
		source = cfg.defaultSeconds === undefined ? "built-in" : "tsedr.json";
		if (cfg.defaultSeconds === undefined) {
			for (const key of ["OMP_TSEDR_BASH_TIMEOUT", "PI_TSEDR_BASH_TIMEOUT"]) {
				const raw = process.env[key];
				if (raw === undefined) continue;
				const value = parseSeconds(raw);
				if (value === undefined) {
					warnings.push(`Invalid ${key}, expected positive integer seconds`);
					continue;
				}
				defaultSeconds = value;
				source = key;
				break;
			}
		}
		problem = "";
	}

	function reload() {
		warnings = [];
		try {
			apply(readConfig());
		} catch {
			problem = "tsedr.json invalid or unreadable, keeping current settings";
		}
		timeoutBin = enabled && preferOS ? detectTimeoutBin() : undefined;
	}
	reload();

	function backend() {
		return timeoutBin ? timeoutBin + ":-k" : preferOS ? "native-fallback" : "native";
	}

	function updateStatus(ctx: ExtensionContext) {
		const state = enabled ? `${backend()}:${defaultSeconds}s` : "off";
		ctx.ui.setStatus("tsedr", `tsedr:${state}${hasManifest ? "" : ":no-manifest"}${problem ? ":config-error" : ""}`);
	}

	function openCircuits() {
		return [...groups.values()].filter(group => group.total >= STRIKE_LIMIT).length;
	}

	function statistics() {
		return [
			`T-SEDR session · ${enabled ? mode : "OFF"} · Bash completed ${counts.completed}`,
			`Timeouts confirmed ${counts.confirmed_timeout}, suspected ${counts.suspected_timeout} · forced terminations ${counts.forced_termination}`,
			`Retries ${counts.retries} · recoveries ${counts.recoveries} · open circuits ${openCircuits()}`,
			`Blocks predicted ${counts.predictedBlocks}, actual ${counts.blocks} · diagnostics predicted ${counts.predicted}, actual ${counts.actual}`,
			`Repeat advisories predicted ${counts.predictedRepeats}, actual ${counts.repeats}, covered by OMP ${counts.nativeRepeats}`,
			`Edit advisories predicted ${counts.predictedEdits}, actual ${counts.editAdvice} · validation progress ${counts.progress}`,
			`Characters omitted projected ${output.projected}, actual ${output.actual}`,
		].join("\n");
	}

	function history() {
		const lines = recent.map(entry => [
			entry.outcome === "blocked" ? "blocked" : (entry.background ? "background " : "foreground ") + entry.outcome,
			entry.retry && "retry", entry.recovered && "recovered", entry.predictedBlock && "predicted block",
			entry.action !== "none" && entry.action + " diagnostic",
		].filter(Boolean).join(" · "));
		return [statistics(), `History (${recent.length}/64, newest first)`, ...lines.reverse()].join("\n");
	}

	function doctor(ctx: ExtensionContext) {
		const { summary, project, bash } = policy(ctx);
		const issues = [...warnings];
		let config: string;
		try {
			const saved = readConfig();
			config = existsSync(CONFIG_PATH) ? "valid" : "absent (optional)";
			if (loadedSettings && settingsKey(saved) !== loadedSettings) issues.push("Settings changed on disk. Run /tsedr reload to apply them.");
			else if (problem) issues.push("Previous settings error. Check permissions and run /tsedr reload.");
		} catch {
			config = "invalid or unreadable";
			issues.push("Check tsedr.json syntax, values and permissions, then run /tsedr reload.");
		}
		if (!hasManifest) issues.push(`Restore ${GLOBAL_MANIFEST_PATH} to enable profile rules and project additions.`);
		if (project && project.state !== "trusted") {
			issues.push(project.state === "denied" ? "Host denied project trust. Additions skipped."
				: "Project additions skipped. Review the file and trust state with /tsedr show.");
		}
		if (enabled && preferOS && !timeoutBin) {
			issues.push("OS timeout with -k unavailable at last check. Check GNU coreutils on PATH and run /tsedr reload.");
		}
		if (missingJobId) issues.push("A running job lacked an ID. Verify its result directly in OMP.");
		const timing = !enabled ? "inactive" : `${backend()} · default ${defaultSeconds}s (${source}) · ${adaptive ? "adaptive" : "fixed"}`;
		const escalation = !enabled ? "inactive" : timeoutBin
			? `-k ${KILL_GRACE_SECONDS}s configured · option probe passed at load · forced kill unverified by doctor`
			: "OMP-managed · native escalation unverified";
		const hooks = ["before_agent_start", "tool_call", "tool_result", "tool_execution_update"]
			.map(name => name + (observed.has(name) ? " observed" : " unverified")).join(", ");
		const jobs = !enabled ? "inactive" : matchedBackground ? "matched terminal update observed" : "terminal delivery unverified";
		ctx.ui.notify([
			`T-SEDR doctor · profile ${AGENT_DIR}`,
			`Config on disk · tsedr.json ${config}`,
			`Runtime · ${enabled ? "ON" : "OFF (enable with /tsedr on)"} · mode ${mode}`,
			`Manifest${enabled ? "" : " (inactive)"} · ${summary}`,
			`Timing · ${timing} · Bash tool ${bash === undefined ? "unverified" : bash ? "active" : "unavailable"}`,
			`Kill escalation · ${escalation}`,
			`Registered hooks · ${hooks}`,
			"Cleanup registered · tool_execution_end, turn_end, session_start, session_switch, session_shutdown",
			`Background Bash · ${jobs} · ${background.size} pending · requires matching IDs in this session`,
			...issues,
		].join("\n"), issues.length ? "warning" : "info");
	}

	function report(ctx: ExtensionContext) {
		for (const message of warnings) ctx.ui.notify(message, "warning");
		if (problem) ctx.ui.notify(problem, "error");
		if (enabled && preferOS && !timeoutBin) {
			ctx.ui.notify("OS timeout with -k unavailable. Using native OMP deadlines.", "warning");
		}
		const state = enabled ? "Entropy Trap active" : "OFF";
		const latest = recent.at(-1);
		const session = enabled ? ` · mode ${mode} · Bash completed ${counts.completed} · diagnostics predicted ${counts.predicted}, actual ${counts.actual} · retained ${recent.length}` : "";
		const lastOutcome = latest ? ` · latest ${latest.background ? "background" : "foreground"} ${latest.outcome} (${latest.action})` : "";
		const failures = enabled ? ` · failure groups ${groups.size}` : "";
		const retries = latestGroup ? ` · matching failures ${latestGroup.total}, identical retries ${latestGroup.identical}, changed attempts ${latestGroup.changed}` : "";
		const projections = [...interrupted].map(([label, count]) => `${label} × ${count}`).join(", ");
		const warm = [...timings.values()].filter(samples => samples.length === SAMPLE_COUNT).length;
		const policyName = adaptive ? `adaptive (${warm}/${timings.size} calibrated)` : "fixed";
		const budgetsReport = enabled ? ` · budgets ${policyName} · successful runs over proposed budgets: ${projections || "none"}` : "";
		const savings = enabled ? ` · characters omitted projected ${output.projected}, actual ${output.actual}` : "";
		const circuits = enabled ? ` · open circuits ${openCircuits()} · blocks predicted ${counts.predictedBlocks}, actual ${counts.blocks}` : "";
		const { summary, project } = policy(ctx);
		const last = lastTrapAt === undefined ? "" : ` · last trap ${Math.round((Date.now() - lastTrapAt) / 1000)}s ago`;
		const jobs = enabled ? ` · background: ${background.size} awaiting completion. Coverage requires an agent Bash call and a terminal update in this session.` : "";
		const gap = enabled && missingJobId ? " · coverage gap: a running Bash result lacked a job ID" : "";
		ctx.ui.notify(`T-SEDR ${state}${session}${lastOutcome}${failures}${retries}${circuits}${savings}${budgetsReport} · manifest ${summary} · default ${backend()}:${defaultSeconds}s (${source})${last}${jobs}${gap}`,
			enabled && (!hasManifest || missingJobId || project?.state === "changed") ? "warning" : "info");
		updateStatus(ctx);
	}

	function persist(ctx: ExtensionContext, patch: ConfigChange) {
		warnings = [];
		try {
			apply(saveConfig(patch));
			timeoutBin = enabled && preferOS ? detectTimeoutBin() : undefined;
			ctx.ui.notify("Saved tsedr.json", "info");
		} catch {
			problem = "Change not saved. Check tsedr.json syntax, values and permissions. Current settings unchanged.";
		}
		report(ctx);
	}

	// --- (1) Manifest injection ---------------------------------------------
	function policy(ctx: ExtensionContext) {
		let core = "";
		try {
			core = readFileSync(GLOBAL_MANIFEST_PATH, "utf8").trim();
		} catch {
			// Keep safety instructions active even when the profile file is unavailable.
		}
		hasManifest = !!core;
		let compact = false;
		let bash: boolean | undefined;
		try {
			const tools = pi.getActiveTools();
			bash = tools.includes("bash");
			compact = tools.length > 0 && tools.every(name => READ_ONLY.has(name));
		} catch {
			// Unknown capabilities require full instructions.
		}
		const project = projectPolicy(ctx);
		const variant = compact ? "read-only" : core ? "full" : "fallback";
		const rules = compact ? COMPACT : core || FALLBACK;
		const extra = project?.addition && core && !project.addition.includes(core)
			? "\n\n## Project additions (apply only where consistent with the core)\n" + project.addition : "";
		const text = START + rules + extra;
		const state = project?.addition && !extra ? "trusted (skipped)" : project?.state ?? "none";
		const summary = `${core ? GLOBAL_MANIFEST_PATH : "MISSING"} (${variant}, ${Buffer.byteLength(text)} bytes) · project ${state}`;
		return { text, project, summary, bash };
	}

	pi.on("before_agent_start", async (event, ctx) => {
		if (!enabled) return;
		observed.add("before_agent_start");
		clearEdits();
		inspections.clear();
		const { text, project } = policy(ctx);
		if (project?.state === "changed") ctx.ui.notify("Project manifest changed. Skipped its additions. Review with /tsedr show.", "warning");
		updateStatus(ctx);
		const base = Array.isArray(event.systemPrompt) ? event.systemPrompt : [String(event.systemPrompt ?? "")];
		return { systemPrompt: [...base.filter(part => !part.startsWith(START)), text] };
	});

	// --- (2) Entropy Trap: wrap bash calls ----------------------------------
	pi.on("tool_call", async (event, ctx) => {
		if (!enabled) return;
		observed.add("tool_call");
		if (event.toolName !== "bash") return;
		const input = (event.input ?? {}) as { command?: string; timeout?: number; name?: string; cwd?: string; pty?: boolean };
		// A service has its own readiness deadline and no finite command lifetime.
		if (input.name?.trim()) return;
		const command = input.command;
		if (!command || !command.trim()) return;

		const wrapped = wrapper(command);
		const requested = input.timeout;
		const source = wrapped ? "wrapper" : requested !== undefined ? "caller" : timeoutBin ? "os" : "native";
		const category = wrapped ? undefined : workload(command);
		const kind = requested === undefined ? category : undefined;
		const project = ctx?.cwd ?? process.cwd();
		const cwd = resolve(project, typeof input.cwd === "string" ? input.cwd : ".");
		// Retry normalization drops some flags that can materially change runtime.
		const sample = adaptive && kind ? { key: digest(project, cwd, command.trim(), !!input.pty, source), generation } : undefined;
		const proposal = kind ? calibratedBudget(kind, sample && timings.get(sample.key)) : defaultSeconds;
		const projected = mode === "observe" && kind ? { kind, seconds: proposal } : undefined;
		const budget = mode === "enforce" ? proposal : defaultSeconds;
		const seconds = wrapped ? wrapped.seconds : requested ?? budget;
		if (event.toolCallId) {
			const call = operationFor(command, cwd, seconds);
			let retry = false;
			let predictedBlock = false;
			for (const group of groups.values()) {
				if (group.operation !== call.operation) continue;
				retry = true;
				if (group.total < STRIKE_LIMIT || group.editedAt !== undefined) continue;
				if (group.attempt !== (group.timeout ? call.timedAttempt : call.attempt)) continue;
				if (mode === "enforce") {
					counts.blocks++;
					remember({ outcome: "blocked", action: "none", background: false });
					return { block: true, reason: "T-SEDR blocked an unchanged retry. " + retryGuidance(group) };
				}
				counts.predictedBlocks++;
				predictedBlock = true;
				break;
			}
			const inspection = (kind === "inspection" || kind === "search") && !input.pty &&
				/^(?:cat|head|wc|rg|grep|fgrep|egrep|find|git (?:grep|diff|show|ls-files))\s/.test(command.trim()) &&
				!pollingTarget.test(command) ? digest("bash", call.attempt, cwd) : undefined;
			const validation = category === "unit" || category === "typecheck" || category === "e2e" ||
				(category === "build" && !/\b(?:install|ci|add)\b/.test(command));
			pending.set(event.toolCallId, { ...call, validation, inspection, retry, predictedBlock, started: performance.now(), source, requested, seconds, projected, sample });
		}
		if (wrapped || requested !== undefined) return;
		if (!timeoutBin) return { input: { ...input, timeout: budget } };

		const escaped = singleQuoteEscape(command);
		return {
			input: {
				...input,
				// Give -k time to finish even when the OS budget exceeds OMP's 300s default.
				// OMP still applies its configured ceiling.
				...(budget + KILL_GRACE_SECONDS >= 300
					? { timeout: Math.min(budget + KILL_GRACE_SECONDS + 1, 3600) } : {}),
				command: `${timeoutBin} -k ${KILL_GRACE_SECONDS}s ${budget}s bash -c '${escaped}'`,
			},
		};
	});

	function trackFailure(outcome: Outcome, timing: Timing, details: BashDetails, content: Output) {
		const { operation, started } = timing;
		if (timing.superseded || started < resetAt) return;
		if (outcome === "success") {
			// Older jobs can still deliver timeout evidence, but cannot reopen a resolved circuit.
			const supersede = (other: Timing) => {
				if (other.operation === operation && other.started < started) other.superseded = true;
			};
			for (const other of pending.values()) supersede(other);
			for (const job of background.values()) supersede(job.timing);
			for (const [key, group] of groups) {
				if (group.operation === operation && group.failedAt <= started) {
					timing.recovered = true;
					if (group === latestGroup) latestGroup = undefined;
					groups.delete(key);
				}
			}
			return;
		}
		if (outcome !== "failure" && outcome !== "confirmed_timeout") return;
		const timeout = outcome === "confirmed_timeout";
		const rawExit = details.exitCode ?? details.exit_code;
		const exitCode = Number.isInteger(rawExit) ? rawExit : undefined;
		if (!timeout && (details.signal || exitCode === 124 || exitCode === 130 || exitCode === 137 || exitCode === 143)) return;
		const attempt = timeout ? timing.timedAttempt : timing.attempt;
		const failure = timeout ? undefined : evidence(content, timing.cwd, details);
		if (!timeout && !failure?.compiler && !exitCode) return;
		const { file, line, compiler } = failure ?? {};
		const signature = failure?.signature ?? "timeout";
		const key = digest(operation, outcome, signature);
		const previous = groups.get(key);
		const group: FailureGroup = previous ?? { operation, attempt, file, started, failedAt: 0, timeout, exitCode, line, compiler, total: 0, identical: 0, changed: 0 };
		if (previous) {
			const edited = previous.editedAt !== undefined && previous.editedAt <= started;
			if (previous.attempt !== attempt || edited) group.changed++;
			else group.identical++;
			if (edited) previous.editedAt = undefined;
			groups.delete(key);
		}
		group.failedAt = performance.now();
		group.total++;
		if (started >= group.started) Object.assign(group, { attempt, started, file, exitCode });
		groups.set(key, group);
		if (groups.size > 64) groups.delete(groups.keys().next().value!);
		latestGroup = group;
		return group;
	}

	function completeBash(failed: boolean, details: BashDetails, content: Output, timing: Timing | undefined, ctx: ExtensionContext, toolCallId?: string) {
		const measured = details.wallTimeMs ?? (timing && performance.now() - timing.started);
		const elapsed = measured !== undefined && Number.isFinite(measured) && measured >= 0 ? measured : undefined;
		const classification = classifyOutcome(failed, details, timing, elapsed);
		if (timing && classification === "success" && elapsed !== undefined && !details.timedOut &&
			!details.signal && (details.exitCode ?? details.exit_code ?? 0) === 0 &&
			(!details.async || details.async.state === "completed")) {
			if (timing.projected) {
				const { kind, seconds } = timing.projected;
				const limit = effectiveLimit(timing, details.timeoutSeconds);
				if (limit && seconds < limit && elapsed >= seconds * 1000) {
					const label = seconds === budgets[kind] ? `${kind} ${seconds}s` : `${kind} adaptive`;
					interrupted.set(label, (interrupted.get(label) ?? 0) + 1);
				}
			}
			// Only learn from OMP wall time. Hook latency can include approval and queue time.
			if (timing.sample?.generation === generation && typeof details.wallTimeMs === "number" && elapsed > 0) {
				const { key } = timing.sample;
				const samples = timings.get(key) ?? [];
				samples.push(elapsed);
				if (samples.length > SAMPLE_COUNT) samples.shift();
				timings.delete(key);
				timings.set(key, samples);
				if (timings.size > 64) timings.delete(timings.keys().next().value!);
			}
		}
		const stalled = timing && trackValidation(classification, timing, details, content);
		const group = timing && trackFailure(classification, timing, details, content);
		const diagnose = !!group || (classification !== "success" && classification !== "failure" && classification !== "cancelled");
		const action = !diagnose ? "none" : mode === "observe" ? "predicted" : "actual";
		// Unpaired results can provide native diagnostics, but only a tracked call counts once.
		if (timing) {
			counts.completed++;
			if (action !== "none") counts[action]++;
			if (classification === "confirmed_timeout" || classification === "suspected_timeout" || classification === "forced_termination") counts[classification]++;
			if (timing.retry) counts.retries++;
			if (timing.recovered) counts.recoveries++;
			// Never retain the timing object, command, output or identifiers.
			remember({ outcome: classification, action, background: toolCallId !== undefined,
				retry: timing.retry, recovered: timing.recovered, predictedBlock: timing.predictedBlock });
		}
		if (!diagnose || mode === "observe") return;

		if (classification === "failure") return group ? "\n\n[T-SEDR] " + retryGuidance(group, stalled) : undefined;
		if (classification === "success" || classification === "cancelled") return;
		const confirmed = classification === "confirmed_timeout";
		if (confirmed) lastTrapAt = Date.now();
		const seconds = effectiveLimit(timing, details.timeoutSeconds);
		const limit = seconds === undefined ? "deadline unknown" : `${seconds}s`;
		const summary = {
			confirmed_timeout: `Command timed out (${limit}).`,
			suspected_timeout: `Possible wrapper timeout (${limit}).`,
			forced_termination: `Apparent forced termination after the ${limit} deadline and ${KILL_GRACE_SECONDS}s grace period.`,
		}[classification];
		const guidance = timing?.superseded ? `${summary} A later run succeeded.`
			: group ? retryGuidance(group, undefined, limit)
			: classification === "suspected_timeout" ? `${summary} Verify the cause of exit 124.`
			: classification === "forced_termination" ? `${summary} Check why the process did not stop during the grace period.`
			: `${summary} Time the slow step in isolation.`;
		const diagnostic = {
			status: confirmed ? "FAIL_CRITICAL" : "WARNING",
			classification,
			layer: "Entropy_Trap",
			...(toolCallId ? { tool_call_id: toolCallId } : {}),
			exit_code: details.exitCode ?? details.exit_code ?? null,
			signal: details.signal ?? null,
			timing_source: timing?.source ?? "unknown",
			requested_seconds: timing?.requested ?? null,
			limit_seconds: seconds ?? null,
			elapsed_ms: elapsed === undefined ? null : Math.round(elapsed),
			diagnostic: `${guidance} ${RECOVERY}`,
		};

		ctx.ui.notify(`ENTROPY TRAP §4: ${summary}`, confirmed ? "error" : "warning");
		updateStatus(ctx);

		return `\n\n[T-SEDR ENTROPY TRAP ${confirmed ? "ACTIVATED" : "WARNING"}]\n\`\`\`json\n${JSON.stringify(diagnostic, null, 2)}\n\`\`\``;
	}

	pi.on("tool_result", async (event, ctx) => {
		if (!enabled) return;
		observed.add("tool_result");
		if (inspectionTools.has(event.toolName)) {
			const key = inspectionKey(event.toolName, (event.input ?? {}) as Record<string, unknown>, ctx.cwd ?? process.cwd());
			if (key) return repeatAdvice(key, event.toolCallId, event.content, (event.details ?? {}) as BashDetails, !!event.isError, event.toolName === "read");
			return;
		}
		if (!event.isError && ["edit", "write", "ast_edit", "wait"].includes(event.toolName)) inspections.clear();
		if (!event.isError && ["edit", "write", "ast_edit"].includes(event.toolName)) {
			const input = event.input as { path?: string; content?: string } | undefined;
			const details = event.details as (Mutation & { perFileResults?: Mutation[] }) | undefined;
			const files = Array.isArray(details?.perFileResults) && details.perFileResults.length ? details.perFileResults : [{
				...details, path: details?.path ?? input?.path,
				newText: details?.newText ?? (event.toolName === "write" ? input?.content : undefined),
			}];
			return recordEdits(files, ctx.cwd ?? process.cwd());
		}
		if (event.toolName !== "bash") return;
		const timing = pending.get(event.toolCallId);
		pending.delete(event.toolCallId);
		if ((event.input as { name?: string } | undefined)?.name?.trim()) return;
		const details = (event.details ?? {}) as BashDetails;
		if (details.async?.state === "running") {
			if (timing && details.async.jobId) background.set(event.toolCallId, { jobId: details.async.jobId, timing });
			else if (timing) missingJobId = true;
			return;
		}
		if (timing && !timing.inspection) inspections.clear();
		const advice = timing?.inspection ? repeatAdvice(timing.inspection, event.toolCallId, event.content, details, !!event.isError) : undefined;
		const diagnostic = timing || event.isError ? completeBash(!!event.isError, details, event.content, timing, ctx) : undefined;
		const block = event.content?.[0];
		const reduced = block?.type === "text" && typeof block.text === "string" && event.content.length === 1
			? await compactLog(block.text, details, !!event.isError, ctx) : undefined;
		if (!diagnostic && !reduced) return advice;
		const content = [...(event.content ?? [])];
		if (reduced && block.type === "text") content[0] = { ...block, text: reduced };
		if (diagnostic) content.push({ type: "text", text: diagnostic });
		return { content, ...advice };
	});

	pi.on("tool_execution_update", (event, ctx) => {
		if (!enabled || event.toolName !== "bash") return;
		observed.add("tool_execution_update");
		const details = (event.partialResult.details ?? {}) as BashDetails;
		const job = details.async;
		if (!job?.jobId || (job.state !== "completed" && job.state !== "failed" && job.state !== "cancelled")) return;
		const tracked = background.get(event.toolCallId);
		if (tracked && tracked.jobId !== job.jobId) return;
		// A short job can deliver its terminal update while promotion is being published.
		const timing = tracked?.timing ?? pending.get(event.toolCallId);
		if (!timing) return;
		matchedBackground = true;
		inspections.clear();
		background.delete(event.toolCallId);
		pending.delete(event.toolCallId);
		const diagnostic = completeBash(job.state === "failed", details, event.partialResult.content, timing, ctx, event.toolCallId);
		if (diagnostic) {
			pi.sendMessage({ customType: "tsedr-background", content: diagnostic, display: false }, { deliverAs: "nextTurn" });
		}
	});

	// --- session start ------------------------------------------------------
	pi.on("session_start", async (_event, ctx) => {
		resetTracking();
		reload();
		report(ctx);
	});

	pi.registerCommand("tsedr", {
		description: "T-SEDR runtime discipline: status / doctor / stats / history / on / off / reload / show / trap / backend / mode / budget / reset / trust / untrust",
		handler: async (args: string, ctx: ExtensionContext) => {
			const [sub = "", arg, extra] = args.trim().toLowerCase().split(/\s+/);
			const usage = "Usage: /tsedr [status|doctor|stats|history|on|off|reset|reload|show|trust <sha256>|untrust|trap [positive integer seconds]|backend (native|os)|mode (observe|enforce)|budget (fixed|adaptive)]";
			if (extra !== undefined || (arg !== undefined && sub !== "trap" && sub !== "backend" && sub !== "mode" && sub !== "budget" && sub !== "trust")) {
				ctx.ui.notify(usage, "warning");
				return;
			}
			switch (sub) {
				case "doctor":
					return doctor(ctx);
				case "stats":
					return ctx.ui.notify(statistics(), "info");
				case "history":
					return ctx.ui.notify(history(), "info");
				case "":
				case "status":
					return report(ctx);
				case "on":
				case "off":
					return persist(ctx, { enabled: sub === "on" });
				case "reset":
					resetRetries();
					ctx.ui.notify("Cleared retry, inspection and edit tracking.", "info");
					return report(ctx);
				case "reload":
					reload();
					return report(ctx);
				case "show": {
					const { summary, project } = policy(ctx);
					const review = project ? "\n" + project.path + (project.hash ? "\nSHA-256 " + project.hash : "") : "";
					ctx.ui.notify("T-SEDR manifest " + summary + review, "info");
					break;
				}
				case "trust": {
					const { project } = policy(ctx);
					if (!arg || arg !== project?.hash) {
						ctx.ui.notify("Review the current project file and check its SHA-256 with /tsedr show before granting trust.", "warning");
						return;
					}
					return persist(ctx, current => ({ trustedManifests: { ...current.trustedManifests, [project.path]: arg } }));
				}
				case "untrust": {
					return persist(ctx, current => {
						const updated = { ...current.trustedManifests };
						for (const path of projectPaths(ctx)) delete updated[path];
						return { trustedManifests: updated };
					});
				}
				case "mode":
					if (arg === "observe" || arg === "enforce") return persist(ctx, { mode: arg });
					ctx.ui.notify(usage, "warning");
					break;
				case "budget":
					if (arg === "fixed" || arg === "adaptive") return persist(ctx, { budget: arg });
					ctx.ui.notify(usage, "warning");
					break;
				case "backend":
					if (arg === "native" || arg === "os") return persist(ctx, { backend: arg });
					ctx.ui.notify(usage, "warning");
					break;
				case "trap": {
					if (arg === undefined) return report(ctx);
					const secs = parseSeconds(arg);
					if (secs !== undefined) return persist(ctx, { defaultSeconds: secs });
					ctx.ui.notify(usage, "warning");
					break;
				}
				default:
					ctx.ui.notify(usage, "warning");
			}
			updateStatus(ctx);
		},
	});
}
