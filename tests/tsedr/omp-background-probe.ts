import assert from "node:assert/strict";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createAgentSession, SessionManager, Settings } from "@oh-my-pi/pi-coding-agent";
import { createAssistantMessageEventStream, getModel } from "@oh-my-pi/pi-ai";

export default async function probe() {
	assert.equal(process.env.TSEDR_FIXTURE, "1");
	const log = (message: string) => appendFileSync("background-report", message + "\n");
	const cwd = process.cwd();
	const model = getModel("openai", "gpt-4o");
	const mode = process.env.TSEDR_TRIAL;
	writeFileSync("profile/tsedr.json", JSON.stringify(mode
		? { enabled: mode !== "off", mode: mode === "off" ? "observe" : mode }
		: { defaultSeconds: 2 }));
	let session;
	try {
		({ session } = await createAgentSession({
			cwd, model, settings: Settings.isolated(), sessionManager: SessionManager.inMemory(cwd),
			additionalExtensionPaths: [join(cwd, "extensions/tsedr-runtime.ts")],
			disableExtensionDiscovery: true, toolNames: ["bash"], timedPromotion: true,
		}));
		const runner = session.extensionRunner;
		assert.ok(runner);
		const notices = [];
		const messages = [];
		runner.initialize({
			sendMessage: (message, options) => {
				messages.push({ message, options, delivery: session.sendCustomMessage(message, options) });
			},
		}, { getModel: () => model, getSkills: () => [] }, undefined,
		{ notify: (message, level) => notices.push({ message, level }), setStatus() {} }, "rpc");
		await runner.emit({ type: "session_start" });
		let command;
		let id;
		let sent = false;
		session.agent.streamFn = () => {
			const content = sent ? [{ type: "text", text: "Fixture finished." }]
				: [{ type: "toolCall", id, name: "bash", arguments: { command, ...(id === "call_foreground" ? { timeout: 10 } : mode ? { timeout: 2 } : {}) } }];
			const message = {
				role: "assistant", content, api: model.api, provider: model.provider, model: model.id,
				stopReason: sent ? "stop" : "toolUse", timestamp: Date.now(),
				usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
			};
			sent = true;
			const stream = createAssistantMessageEventStream();
			stream.push({ type: "done", reason: message.stopReason, message });
			return stream;
		};
		const events = [];
		session.subscribe(event => events.push(event));
		const status = runner.getCommand("tsedr");
		const runCommand = (args: string) => status.handler(args, runner.createCommandContext(status.extensionPath));
		if (mode) {
			id = "call_foreground";
			command = "echo ready";
			await session.prompt("Warm up the local shell");
			assert.equal(events.find(e => e.type === "tool_execution_end" && e.toolCallId === id)?.isError, false);
			const start = performance.now();
			command = 'sleep 1.4; read -r value < value.txt; if [ "$value" = 42 ]; then echo validated; else echo AssertionError; exit 1; fi';
			for (const state of ["failed", "completed"]) {
				writeFileSync("value.txt", state === "failed" ? "41\n" : "42\n");
				id = "call_" + state;
				sent = false;
				await session.prompt("Run the background assertion " + state);
				const end = events.find(e => e.type === "tool_execution_end" && e.toolCallId === id);
				const job = end?.result.details.async;
				assert.equal(job?.state, "running", state + JSON.stringify(end?.result)?.slice(0, 400));
				const terminal = () => events.filter(e => e.type === "tool_execution_update" && e.toolCallId === id &&
					e.partialResult.details?.async?.state === state);
				for (let i = 0; i < 100 && !terminal().length; i++) await Bun.sleep(50);
				assert.equal(terminal().length, 1);
				const result = terminal()[0].partialResult;
				assert.equal(result.details.async.jobId, job.jobId);
				if (state === "failed") assert.equal(result.details.exitCode, 1);
				else assert.equal(result.details.exitCode ?? 0, 0);
				assert.match(result.content[0].text, state === "failed" ? /AssertionError/ : /validated/);
			}
			const ms = Math.round(performance.now() - start);
			assert.equal(messages.length, Number(mode === "enforce"));
			await runCommand("stats");
			const stats = notices.at(-1).message;
			const diagnostics = stats.match(/diagnostics predicted (\d+), actual (\d+)/).slice(1).map(Number);
			const recoveries = Number(stats.match(/recoveries (\d+)/)[1]);
			assert.deepEqual(diagnostics, [Number(mode === "observe"), Number(mode === "enforce")]);
			assert.equal(recoveries, Number(mode !== "off"));
			assert.match(stats, /Blocks predicted 0, actual 0/);
			log(JSON.stringify({ task: "background", mode, ms, complete: true, promoted: 2, failures: 1, repeated: 0,
				diagnostics, blocks: [0, 0], recoveries, falseInterventions: 0, lost: 0, chars: null, tokens: null }));
			log("PASS");
			return;
		}
		let completed = 0;
		for (const [action, shell] of [
			["foreground", "echo ok"],
			["completed", "sleep 1.4; echo late-ok"],
			["failed", "sleep 1.4; echo late-failure; exit 1"],
			["cancelled", "sleep 5"],
			["observe", "sleep 5"],
			["timeout", "sleep 5"],
		]) {
			if (action === "timeout") await runCommand("mode enforce");
			id = "call_" + action;
			command = shell;
			sent = false;
			await session.prompt("Run local fixture " + action);
			const end = events.find(e => e.type === "tool_execution_end" && e.toolCallId === id);
			assert.ok(end, action + " did not execute Bash");
			const job = end.result.details?.async;
			if (action === "foreground") {
				assert.equal(job, undefined);
				assert.equal(end.isError, false);
			} else {
				assert.equal(job?.state, "running", action);
				if (action === "cancelled") assert.ok(session.asyncJobManager.cancel(job.jobId));
				let update;
				for (let i = 0; i < 60 && !update; i++) {
					update = events.find(e => e.type === "tool_execution_update" && e.toolCallId === id &&
						["completed", "failed", "cancelled"].includes(e.partialResult.details?.async?.state));
					if (!update) await Bun.sleep(50);
				}
				assert.ok(update, action + " did not deliver a terminal update");
				assert.equal(update.partialResult.details.async.state, action === "timeout" || action === "observe" ? "failed" : action);
				assert.equal(update.partialResult.details.async.jobId, job.jobId);
				if (action === "completed") assert.match(update.partialResult.content[0].text, /late-ok/);
				if (action === "failed") {
					assert.match(update.partialResult.content[0].text, /late-failure/);
					assert.equal(update.partialResult.details.exitCode, 1);
				}
				const expected = action === "timeout" ? 1 : 0;
				assert.equal(messages.length, expected);
				await runner.emit(update);
				assert.equal(messages.length, expected, "duplicate delivery");
				if (expected) {
					const [{ message, options, delivery }] = messages;
					assert.equal(await delivery, false, "diagnostic should queue without starting a turn");
					assert.equal(options.deliverAs, "nextTurn");
					assert.match(message.content, /"timing_source": "native"/);
					assert.match(message.content, /"limit_seconds": 2/);
					assert.match(message.content, /"classification": "confirmed_timeout"/);
					assert.match(message.content, /"tool_call_id": "call_timeout"/);
					assert.equal(notices.filter(n => n.level === "error").length, 1);
				}
			}
			await runCommand("status");
			assert.ok(notices.at(-1).message.includes("Bash completed " + ++completed + " ·"), notices.at(-1).message);
			if (action === "observe") assert.match(notices.at(-1).message, /diagnostics predicted 2, actual 0/);
			if (action === "timeout") assert.match(notices.at(-1).message, /diagnostics predicted 2, actual 1/);
			assert.match(notices.at(-1).message, /background: 0 awaiting/);
			if (action === "cancelled") assert.match(notices.at(-1).message, /failure groups 1/);
			if (action === "timeout") assert.match(notices.at(-1).message, /failure groups 2 · matching failures 2, identical retries 1/);
			log(action + " OK");
		}
		for (const mode of ["observe", "enforce"]) {
			await runCommand("reset");
			await runCommand("mode " + mode);
			command = "printf x >> " + mode + ".runs; echo 'fixture.ts(8,5): error TS2322'; exit 1";
			for (let attempt = 1; attempt <= 4; attempt++) {
				id = "call_" + mode + "_" + attempt;
				sent = false;
				await session.prompt("Run retry fixture " + id);
			}
			assert.equal(readFileSync(mode + ".runs", "utf8"), mode === "observe" ? "xxxx" : "xxx");
			await runCommand("status");
			assert.match(notices.at(-1).message, mode === "observe" ? /blocks predicted 1, actual 0/ : /blocks predicted 1, actual 1/);
			log(mode + " circuit OK");
		}
		log("PASS");
	} catch (error) {
		log(error.stack);
	} finally {
		await session?.dispose();
	}
}
