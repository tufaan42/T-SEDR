import assert from "node:assert/strict";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createAgentSession, SessionManager, Settings } from "@oh-my-pi/pi-coding-agent";
import { getModel } from "@oh-my-pi/pi-ai";

export default async function probe() {
	assert.equal(process.env.TSEDR_FIXTURE, "1");
	const log = (message: string) => appendFileSync("output-report", message + "\n");
	const cwd = process.cwd();
	writeFileSync("profile/tsedr.json", JSON.stringify({ mode: "enforce" }));
	try {
		const manager = SessionManager.create(cwd, join(cwd, "sessions"));
		const { session } = await createAgentSession({
			cwd, model: getModel("openai", "gpt-4o"), settings: Settings.isolated(), sessionManager: manager,
			additionalExtensionPaths: [join(cwd, "extensions/tsedr-runtime.ts")],
			disableExtensionDiscovery: true, toolNames: ["bash", "read"],
		});
		try {
			const text = "start\n" + "progress\n".repeat(1500) + "end";
			const emit = () => session.extensionRunner.emitToolResult({
				type: "tool_result", toolName: "bash", toolCallId: "fixture", input: { command: "fixture" },
				content: [{ type: "text", text }], details: { exitCode: 0 }, isError: false,
			});
			const preview = (await emit())?.content[0].text;
			assert.ok(preview?.includes("start") && preview.includes("end"), String(preview).slice(0, 100));
			const id = preview.match(/local:\/\/(\d+)\.log/)[1];
			assert.equal(readFileSync(await manager.getArtifactPath(id), "utf8"), text);
			const repeat = (await emit()).content[0].text;
			assert.ok(repeat.includes("Unchanged") && repeat.includes(`local://${id}.log`));
			log(`Recovered ${text.length} characters, preview ${preview.length}, repeat ${repeat.length}`);
		} finally {
			await session.dispose();
		}
		log("PASS");
	} catch (error) {
		log(error.stack);
	}
}
