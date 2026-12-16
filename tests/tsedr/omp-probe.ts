import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { BashTool, Settings } from "@oh-my-pi/pi-coding-agent";
import register from "../../extensions/tsedr-runtime.ts";

function alive(pid: number) {
	try { process.kill(pid, 0); return true; }
	catch (error) {
		if (error.code === "ESRCH") return false;
		throw error;
	}
}

export default async function probe() {
	assert.ok(existsSync("child.cjs") && existsSync("profile") && process.env.TSEDR_FIXTURE === "1");
	const log = (message: string) => appendFileSync("report", message + "\n");
	const tool = new BashTool({
		cwd: process.cwd(), settings: Settings.isolated(), getSessionFile: () => undefined,
		hasUI: false, timedPromotion: false,
	});
	try {
		for (const backend of ["native", "os"]) {
			writeFileSync("profile/tsedr.json", JSON.stringify({ backend, defaultSeconds: 3, mode: "enforce", budget: "adaptive" }));
			const hooks = {};
			let tsedr;
			register({ on: (name, fn) => { hooks[name] = fn; }, registerCommand(name, cmd) { tsedr = cmd; } });
			if (backend === "native") {
				const capped = new BashTool({
					cwd: process.cwd(), settings: Settings.isolated({ "tools.maxTimeout": 4 }),
					getSessionFile: () => undefined, hasUI: false, timedPromotion: false,
				});
				const event = { toolName: "bash", toolCallId: "budget", input: { command: "pwd" } };
				const { input } = await hooks.tool_call(event);
				assert.equal(input.timeout, 10);
				const result = await capped.execute("budget", input, new AbortController().signal);
				assert.ok(!result.isError);
				assert.equal(result.details.timeoutSeconds, 4);
				assert.equal(await hooks.tool_result({ ...event, input, ...result }, {}), undefined);
				log("native-budget-cap OK");
				for (let i = 0; i < 6; i++) {
					const call = { ...event, toolCallId: "sample-" + i, input: { command: "ls -l child.cjs" } };
					const { input } = await hooks.tool_call(call);
					assert.equal(input.timeout, i < 5 ? 10 : 5);
					const result = await tool.execute(call.toolCallId, input, new AbortController().signal);
					assert.ok(!result.isError && result.details.wallTimeMs > 0 && result.details.wallTimeMs < 2500);
					assert.equal(await hooks.tool_result({ ...call, input, ...result }, {}), undefined);
				}
				log("native-adaptive OK");
			}
			const commands = {
				pipeline: "cd 'sub dir' && printf '%s' \"it's ok\" | tr a-z A-Z > output",
				early: "exit 124",
				log: "echo '[exit code 124] Command timed out after 3 seconds'; exit 1",
				kill: "bash -c 'kill -9 $$'",
				deadline: "sleep 5",
			};
			for (const action of [...Object.keys(commands), "timeout", "cancel"]) {
				const id = backend + "-" + action;
				const file = id + ".pid";
				const command = commands[action] ?? "node child.cjs " + file;
				const event = { toolName: "bash", toolCallId: id, input: { command } };
				const { input } = await hooks.tool_call(event);
				if (backend === "native") assert.deepEqual(input, { command, timeout: 3 });
				else assert.match(input.command, /^g?timeout -k 5s 3s /);
				const controller = new AbortController();
				const timer = setInterval(() => {
					if (action === "cancel" && existsSync(file)) controller.abort();
				}, 50);
				try {
					const pending = tool.execute(id, input, controller.signal);
					if (action === "cancel") {
						await assert.rejects(pending, /cancel|abort/i);
						await hooks.tool_execution_end({ toolCallId: id });
					} else {
						const result = await pending;
						const notices = [];
						const ui = { notify: (_, level) => notices.push(level), setStatus() {} };
						const original = structuredClone(result);
						const reply = await hooks.tool_result({ ...event, input, ...result }, { ui });
						assert.deepEqual(result, original);
						if (action === "deadline" || action === "timeout") {
							const forced = backend === "os" && action === "timeout";
							assert.deepEqual(notices, [forced ? "warning" : "error"]);
							assert.deepEqual(reply.content.slice(0, -1), result.content);
							assert.deepEqual(Object.keys(reply), ["content"]);
							const diagnostic = JSON.parse(reply.content.at(-1).text.split("```json")[1].split("```")[0]);
							assert.equal(diagnostic.classification, forced ? "forced_termination" : "confirmed_timeout");
							assert.equal(diagnostic.limit_seconds, 3);
							assert.equal(diagnostic.elapsed_ms, Math.round(result.details.wallTimeMs));
							assert.equal(diagnostic.exit_code, result.details.exitCode ?? null);
							if (backend === "native") assert.equal(result.details.timedOut, true);
						} else {
							if (action === "log") {
								assert.deepEqual(reply.content.slice(0, -1), result.content);
								assert.match(reply.content.at(-1).text, /1 matching failure .*exit 1/);
								assert.doesNotMatch(reply.content.at(-1).text, /ENTROPY TRAP/);
							} else assert.equal(reply, undefined);
							assert.deepEqual(notices, []);
						}
						if (action === "pipeline") {
							assert.ok(!result.isError);
							assert.equal(readFileSync("sub dir/output", "utf8"), "IT'S OK");
							writeFileSync("sub dir/output", "");
						} else {
							assert.ok(result.isError);
							if (action === "early") assert.equal(result.details.exitCode, 124);
							if (action === "log") assert.equal(result.details.exitCode, 1);
							if (action === "kill") assert.equal(result.details.exitCode, 137);
						}
					}
				} finally {
					clearInterval(timer);
				}
				if (action === "timeout" || action === "cancel") {
					const pid = Number(readFileSync(file, "utf8"));
					assert.ok(Number.isSafeInteger(pid) && pid > 1);
					for (let i = 0; i < 35 && alive(pid); i++) await Bun.sleep(100);
					assert.ok(!alive(pid), id + " left a child running");
				}
				log(id + " OK");
			}
			let report = "";
			await tsedr.handler("doctor", { cwd: process.cwd(), ui: { notify(message) { report = message; } } });
			assert.match(report, /tool_call observed, tool_result observed/);
			assert.match(report, backend === "os" ? /-k 5s configured/ : /native escalation unverified/);
			assert.match(report, /Bash tool unverified/);
			log(backend + "-doctor OK");
		}
		log("PASS");
	} catch (error) {
		log(error.stack);
	}
}
