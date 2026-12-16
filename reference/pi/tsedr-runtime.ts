/**
 * T-SEDR Autonomous Runtime Engine — hardened global Pi extension.
 *
 * Core mechanisms:
 *   1. MANIFEST INJECTION — dynamically injects project-local or global
 *      PI-CORE-MANIFEST.md via `before_agent_start`. Uses Pi's structured
 *      systemPromptOptions.sections to preserve section diffing and prompt caching.
 *      Includes role-adaptive injection (compact manifest for read-only agents).
 *
 *   2. HARDENED ENTROPY TRAP (§4 of the manifest) — wraps bash commands with
 *      OS timeout (`timeout` / `gtimeout`) using `bash -c` and `-k 5s` escalation.
 *      Preserves bashisms (process substitution, echo -e, arrays) and avoids
 *      hanging on SIGTERM-ignoring processes.
 *
 *   3. IN-CONTEXT DIAGNOSTIC INJECTION (§5 of the manifest) — when a timeout
 *      occurs (exit 124 or native timeout fallback), injects the structured
 *      FAIL_CRITICAL JSON diagnostic into the tool result returned to the LLM.
 *
 *   4. PERSISTENT CONFIGURATION — stores user runtime toggles in ~/.pi/agent/tsedr.json.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getAgentDir } from "@earendil-works/pi-coding-agent";

const GLOBAL_MANIFEST_PATH = join(getAgentDir(), "PI-CORE-MANIFEST.md");
const CONFIG_PATH = join(getAgentDir(), "tsedr.json");

const HEADER = `
## PRESET (global, always-on): T-SEDR AUTONOMOUS RUNTIME ENGINE

The following runtime discipline is injected globally and governs how you execute
every task in this session. You must follow it. Full text below:
`.trimStart();

const COMPACT_HEADER = `
## T-SEDR DISCIPLINE (COMPACT / READ-ONLY EXPLORATION)
You are operating in read-only / exploratory mode under the T-SEDR runtime discipline:
- **Deterministic I/O**: Prefer targeted reads, greps, and finds over broad tree dumps.
- **Output Hygiene**: Do not dump multi-hundred-line logs; filter and read selectively.
- **Concision & Directness**: Report findings and exact file paths directly; avoid conversational filler.
- **Fail-Fast**: If an invariant is violated or a search fails, report the discrepancy immediately.
`.trimStart();

interface ManifestInfo {
	content: string;
	path: string;
	isProjectLocal: boolean;
}

function loadManifest(cwd?: string): ManifestInfo | null {
	// 1. Check for project-local manifest override first
	if (cwd) {
		const projectManifest = join(cwd, ".pi", "PI-CORE-MANIFEST.md");
		if (existsSync(projectManifest)) {
			try {
				return {
					content: readFileSync(projectManifest, "utf-8").trim(),
					path: projectManifest,
					isProjectLocal: true,
				};
			} catch {}
		}
	}

	// 2. Fall back to global agent manifest
	if (existsSync(GLOBAL_MANIFEST_PATH)) {
		try {
			return {
				content: readFileSync(GLOBAL_MANIFEST_PATH, "utf-8").trim(),
				path: GLOBAL_MANIFEST_PATH,
				isProjectLocal: false,
			};
		} catch {}
	}

	return null;
}

// ---------------------------------------------------------------------------
// Configuration Persistence
// ---------------------------------------------------------------------------

interface TsedrConfig {
	enabled?: boolean;
	defaultSeconds?: number;
}

function parseDefaultSeconds(): number {
	const raw = process.env.PI_TSEDR_BASH_TIMEOUT;
	if (raw) {
		const n = parseInt(raw, 10);
		if (Number.isFinite(n) && n > 0) return n;
	}
	return 120;
}

function loadConfig(): { enabled: boolean; defaultSeconds: number } {
	let enabled = true;
	let defaultSeconds = parseDefaultSeconds();

	if (existsSync(CONFIG_PATH)) {
		try {
			const parsed = JSON.parse(readFileSync(CONFIG_PATH, "utf-8")) as TsedrConfig;
			if (typeof parsed.enabled === "boolean") enabled = parsed.enabled;
			if (typeof parsed.defaultSeconds === "number" && parsed.defaultSeconds > 0) {
				defaultSeconds = parsed.defaultSeconds;
			}
		} catch {}
	}

	return { enabled, defaultSeconds };
}

function saveConfig(cfg: { enabled: boolean; defaultSeconds: number }) {
	try {
		writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), "utf-8");
	} catch {}
}

// ---------------------------------------------------------------------------
// Entropy Trap helpers
// ---------------------------------------------------------------------------

interface TimeoutInfo {
	bin: string;
	hasKillAfter: boolean;
}

/** Locate OS timeout binary and verify -k (kill-after) support. */
function detectTimeoutBin(): TimeoutInfo | null {
	for (const bin of ["gtimeout", "timeout"]) {
		try {
			execSync(`command -v ${bin}`, { stdio: "ignore" });
			let hasKillAfter = false;
			try {
				execSync(`${bin} -k 1s 10s true`, { stdio: "ignore" });
				hasKillAfter = true;
			} catch {
				hasKillAfter = false;
			}
			return { bin, hasKillAfter };
		} catch {
			// not found, try next
		}
	}
	return null;
}

/** Escape a shell command for safe single-quoting: 'mobile' quote trick. */
function singleQuoteEscape(s: string): string {
	return s.replace(/'/g, `'\\''`);
}

/** Check if command is already wrapped, even with leading environment variables. */
function alreadyWrapped(cmd: string): boolean {
	const stripped = cmd.replace(/^(\s*[a-zA-Z_][a-zA-Z0-9_]*=(?:'[^']*'|"[^"]*"|\S+)\s*)+/, "");
	return /^\s*(g?timeout|timelimit)\b/.test(stripped);
}

// Timeout detection patterns
const EXIT_124_RE = /exited with code 124\b/;
const NATIVE_TIMEOUT_RE = /Command timed out after \d+ seconds/;

// ---------------------------------------------------------------------------
// Extension Implementation
// ---------------------------------------------------------------------------

export default function tsedrRuntimeExtension(pi: ExtensionAPI) {
	const initialConfig = loadConfig();
	let enabled = initialConfig.enabled;
	let defaultSeconds = initialConfig.defaultSeconds;

	let manifest = loadManifest(process.cwd());
	const timeoutInfo = detectTimeoutBin();
	let lastTrap: { at: number; command: string } | null = null;

	// Status indicator in the footer.
	function updateStatus(ctx: ExtensionContext) {
		if (!manifest) {
			ctx.ui.setStatus("tsedr", ctx.ui.theme.fg("warning", "tsedr:no-manifest"));
			return;
		}
		if (!enabled) {
			ctx.ui.setStatus("tsedr", ctx.ui.theme.fg("dim", "tsedr:off"));
			return;
		}
		const trapLabel = timeoutInfo
			? `${timeoutInfo.bin}${timeoutInfo.hasKillAfter ? ":-k" : ""}:${defaultSeconds}s`
			: `native:${defaultSeconds}s`;
		ctx.ui.setStatus("tsedr", ctx.ui.theme.fg("accent", `tsedr:${trapLabel}`));
	}

	// --- (1) Structured Manifest Injection --------------------------------
	// Uses Pi's structured systemPromptOptions.sections to preserve section diffing and prompt caching.
	pi.on("before_agent_start", async (event) => {
		if (!enabled) return;
		const currentManifest = loadManifest(process.cwd());
		if (!currentManifest) return;

		// Role-adaptive injection: if agent has no file edit/write tools (e.g. scout/explore), use compact manifest
		const tools = event.systemPromptOptions?.selectedTools ?? [];
		const isReadOnly = tools.length > 0 && !tools.includes("edit") && !tools.includes("write");
		const textToInject = isReadOnly
			? `${COMPACT_HEADER}\n`
			: `${HEADER}\n\n${currentManifest.content}\n`;

		if (event.systemPromptOptions?.sections) {
			event.systemPromptOptions.sections["tsedr"] = textToInject;
		} else if (event.systemPromptOptions) {
			const existing = event.systemPromptOptions.appendSystemPrompt;
			event.systemPromptOptions.appendSystemPrompt = existing ? `${existing}\n\n${textToInject}` : textToInject;
		}
	});

	// --- (2) Entropy Trap: wrap bash calls --------------------------------
	pi.on("tool_call", async (event) => {
		if (!enabled) return;
		if (event.toolName !== "bash") return;
		const input = event.input as { command?: string; timeout?: number };
		const command = input.command;
		if (!command || !command.trim()) return;

		// Model or caller explicitly took control of timing (including timeout: 0 for daemons) — respect it.
		if (input.timeout !== undefined) return;
		// Command already wrapped with a timeout binary — don't double-wrap.
		if (alreadyWrapped(command)) return;

		if (!timeoutInfo) {
			// No OS binary: fall back to Pi's native timeout so we still can't hang.
			input.timeout = defaultSeconds;
			return;
		}

		// Wrap: `<bin> [-k 5s] <secs>s bash -c '<escaped original>'`.
		// Crucial: Use bash -c (not sh -c) to avoid breaking bashisms (echo -e, <(...), arrays).
		const killFlag = timeoutInfo.hasKillAfter ? "-k 5s " : "";
		const escaped = singleQuoteEscape(command);
		input.command = `${timeoutInfo.bin} ${killFlag}${defaultSeconds}s bash -c '${escaped}'`;
	});

	// --- (2b) Entropy Trap: detect timeout & inject diagnostic -------------
	pi.on("tool_result", async (event, ctx) => {
		if (!enabled) return;
		if (event.toolName !== "bash") return;
		if (!event.isError) return;

		const text = (event.content ?? [])
			.map((c) => (c && c.type === "text" ? c.text : ""))
			.join("");

		const structuredExit = (event as unknown as { structuredContent?: { exit_code?: number } })
			.structuredContent?.exit_code;
		const isTimeout =
			structuredExit === 124 || EXIT_124_RE.test(text) || NATIVE_TIMEOUT_RE.test(text);

		if (!isTimeout) return;

		const input = event.input as { command?: string } | undefined;
		lastTrap = { at: Date.now(), command: input?.command ?? "(unknown)" };

		const diagnostic = {
			status: "FAIL_CRITICAL",
			layer: "Entropy_Trap",
			exit_code: 124,
			diagnostic: `Command exceeded ${defaultSeconds}s timebox and was terminated by OS timeout. Hard failure per T-SEDR §5: roll back failing surface or re-mutate with targeted scope (max 3 attempts).`,
		};

		ctx.ui.notify(
			`ENTROPY TRAP §4: bash command timed out (${defaultSeconds}s). Diagnostic injected into context.`,
			"error",
		);
		updateStatus(ctx);

		// Directly append structured diagnostic to the tool result content for the LLM
		return {
			content: [
				...(event.content ?? []),
				{
					type: "text" as const,
					text: `\n\n[T-SEDR ENTROPY TRAP ACTIVATED]\n\`\`\`json\n${JSON.stringify(diagnostic, null, 2)}\n\`\`\``,
				},
			],
		};
	});

	// --- session start ---------------------------------------------------
	pi.on("session_start", async (_event, ctx) => {
		manifest = loadManifest(process.cwd());
		if (!manifest) {
			ctx.ui.notify(`T-SEDR: manifest not found (checked project .pi/ and global agent dir)`, "warning");
		}
		if (!timeoutInfo) {
			ctx.ui.notify(
				"T-SEDR Entropy Trap: neither gtimeout nor timeout found on PATH; " +
					"falling back to Pi native timeout. Install coreutils for true exit-124 traps.",
				"warning",
			);
		} else {
			const kFlag = timeoutInfo.hasKillAfter ? " [-k 5s]" : "";
			ctx.ui.notify(
				`T-SEDR Entropy Trap active: ${timeoutInfo.bin}${kFlag} ${defaultSeconds}s (persisted in tsedr.json)`,
				"info",
			);
		}
		updateStatus(ctx);
	});

	// --- /tsedr command --------------------------------------------------
	pi.registerCommand("tsedr", {
		description: "T-SEDR runtime discipline: status / on / off / reload / show / trap",
		handler: async (args, ctx) => {
			const parts = (args ?? "").trim().split(/\s+/).filter(Boolean);
			const sub = parts[0]?.toLowerCase() ?? "";
			const currentManifest = loadManifest(process.cwd());

			switch (sub) {
				case "":
					ctx.ui.notify(
						`T-SEDR ${enabled ? "ON" : "OFF"} · manifest ${currentManifest ? (currentManifest.isProjectLocal ? "project-local" : "global") : "MISSING"} · ` +
							`trap ${timeoutInfo ? `${timeoutInfo.bin}${timeoutInfo.hasKillAfter ? " (-k)" : ""}:${defaultSeconds}s` : "native-fallback"} · persistent` +
							(lastTrap ? ` · last trap ${Math.round((Date.now() - lastTrap.at) / 1000)}s ago` : ""),
						"info",
					);
					break;
				case "on":
					enabled = true;
					saveConfig({ enabled, defaultSeconds });
					ctx.ui.notify("T-SEDR enabled (saved to tsedr.json)", "info");
					break;
				case "off":
					enabled = false;
					saveConfig({ enabled, defaultSeconds });
					ctx.ui.notify("T-SEDR disabled (saved to tsedr.json)", "info");
					break;
				case "reload":
					manifest = loadManifest(process.cwd());
					ctx.ui.notify(
						manifest
							? `T-SEDR manifest reloaded from ${manifest.path} (${manifest.content.length} bytes, ${manifest.isProjectLocal ? "project-local" : "global"})`
							: "T-SEDR manifest not found",
						manifest ? "info" : "warning",
					);
					break;
				case "show":
					if (!currentManifest) {
						ctx.ui.notify("No manifest loaded", "warning");
					} else {
						const lines = currentManifest.content.split("\n").length;
						const headerMatch = currentManifest.content.match(/^##\s+\[(.*?)\]/gm);
						const sectionTitles = headerMatch
							? headerMatch.map((h) => h.replace(/^##\s+\[?/, "").replace(/\]?$/, "")).join(" | ")
							: "N/A";
						ctx.ui.notify(
							`T-SEDR [${currentManifest.path}] (${currentManifest.content.length}B, ~${lines} lines)\nSections: ${sectionTitles}`,
							"info",
						);
					}
					break;
				case "trap": {
					const secs = parts[1] ? parseInt(parts[1], 10) : NaN;
					if (Number.isFinite(secs) && secs > 0) {
						defaultSeconds = secs;
						saveConfig({ enabled, defaultSeconds });
						ctx.ui.notify(`Entropy Trap default timeout set to ${secs}s (saved to tsedr.json)`, "info");
					} else {
						ctx.ui.notify(
							`Entropy Trap: bin=${timeoutInfo?.bin ?? "native"}, killAfter=${timeoutInfo?.hasKillAfter ?? false}, default=${defaultSeconds}s ` +
								`(saved in tsedr.json; use /tsedr trap <secs> to change)` +
								(lastTrap ? `\nLast activation: ${lastTrap.command}` : ""),
							"info",
						);
					}
					break;
				}
				default:
					ctx.ui.notify("Usage: /tsedr [on|off|reload|show|trap [secs]]", "warning");
			}
			updateStatus(ctx);
		},
	});
}
