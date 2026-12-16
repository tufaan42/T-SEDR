import assert from "node:assert/strict";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createAgentSession, SessionManager, Settings } from "@oh-my-pi/pi-coding-agent";
import { createAssistantMessageEventStream, getModel } from "@oh-my-pi/pi-ai";

export default async function probe() {
	assert.equal(process.env.TSEDR_FIXTURE, "1");
	const log = (message: string) => appendFileSync("inspection-report", message + "\n");
	const cwd = process.cwd();
	const model = getModel("openai", "gpt-4o");
	writeFileSync("profile/tsedr.json", '{"mode":"enforce"}');
	let session;
	try {
		({ session } = await createAgentSession({
			cwd, model, settings: Settings.isolated({ "dev.autoqa": false }), sessionManager: SessionManager.inMemory(cwd),
			additionalExtensionPaths: [join(cwd, "extensions/tsedr-runtime.ts")],
			disableExtensionDiscovery: true, toolNames: ["read", "grep", "write"],
		}));
		const runner = session.extensionRunner;
		assert.ok(runner);
		const notices = [];
		runner.initialize({ getActiveTools: () => session.getEnabledToolNames() },
			{ getModel: () => model, getSkills: () => [] }, undefined,
			{ notify: message => notices.push(message), setStatus() {} }, "rpc");
		await runner.emit({ type: "session_start" });
		writeFileSync("example.txt", "small needle fixture\n");
		const events = [];
		session.subscribe(event => events.push(event));
		const cmd = runner.getCommand("tsedr");
		for (const name of ["read", "grep", "write"]) {
			const args = name === "read" ? { path: "example.txt" } : { path: "example.txt", pattern: "needle" };
			let step = 0;
			let advised = false;
			session.agent.streamFn = (_, context) => {
				const sent = step >= (name === "write" ? 4 : 3);
				const input = name === "write" ? { path: "toggle.txt", content: step % 2 ? "B" : "A" } : args;
				if (sent) advised = JSON.stringify(context.messages).includes(name === "write" ? "One file alternated" : "This inspection returned");
				const content = sent ? [{ type: "text", text: "Fixture finished." }]
					: [{ type: "toolCall", id: name + ++step, name, arguments: input }];
				const message = {
					role: "assistant", content, api: model.api, provider: model.provider, model: model.id,
					stopReason: sent ? "stop" : "toolUse", timestamp: Date.now(),
					usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				};
				const stream = createAssistantMessageEventStream();
				stream.push({ type: "done", reason: message.stopReason, message });
				return stream;
			};
			await session.prompt("Inspect the local " + name + " fixture");
			const results = events.filter(e => e.type === "tool_execution_end" && e.toolName === name);
			assert.equal(results.length, name === "write" ? 4 : 3);
			for (const result of results) {
				assert.equal(result.isError, false);
				if (name !== "write") assert.match(result.result.content[0].text, /needle/);
			}
			await cmd.handler("stats", runner.createCommandContext(cmd.extensionPath));
			if (name === "write") {
				assert.ok(advised, "missing reversal advisory in model context");
				assert.equal(readFileSync("toggle.txt", "utf8"), "B");
				assert.match(notices.at(-1), /Edit advisories predicted 0, actual 1/);
			} else if (name === "read") {
				assert.match(results[2].result.content[0].text, /identical output 3 times/);
				assert.equal(advised, false, "duplicate read advisory");
				assert.match(notices.at(-1), /actual 0, covered by OMP 1/);
			} else {
				assert.ok(advised, "missing search advisory in model context");
				assert.match(notices.at(-1), /actual 1, covered by OMP 1/);
			}
			log(name + " OK");
		}
		log("PASS");
	} catch (error) {
		log(error.stack);
	} finally {
		await session?.dispose();
	}
}
