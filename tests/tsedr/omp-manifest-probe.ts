import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createAgentSession, SessionManager, Settings } from "@oh-my-pi/pi-coding-agent";
import { getModel } from "@oh-my-pi/pi-ai";

export default async function probe() {
	assert.equal(process.env.TSEDR_FIXTURE, "1");
	const log = (message: string) => appendFileSync("manifest-report", message + "\n");
	const cwd = join(process.cwd(), "sub dir");
	const model = getModel("openai", "gpt-4o");
	const file = join(cwd, ".omp", "PI-CORE-MANIFEST.md");
	mkdirSync(join(cwd, ".omp"));
	writeFileSync(file, "Project validation fixture");
	const hash = createHash("sha256").update(readFileSync(file)).digest("hex");
	try {
		for (const tools of [["bash"], ["read", "grep", "glob"], ["edit", "write", "ast_edit"]]) {
			const { session } = await createAgentSession({
				cwd, model, settings: Settings.isolated({ "dev.autoqa": false }), sessionManager: SessionManager.inMemory(cwd),
				additionalExtensionPaths: [join(process.cwd(), "extensions/tsedr-runtime.ts")],
				disableExtensionDiscovery: true, toolNames: tools,
			});
			try {
				const runner = session.extensionRunner;
				const active = session.getEnabledToolNames();
				log("Active " + active.join(","));
				for (const tool of tools) assert.ok(active.includes(tool));
				runner.initialize({ getActiveTools: () => session.getEnabledToolNames() },
					{ getModel: () => model, getSkills: () => [] }, undefined, { notify() {}, setStatus() {} }, "rpc");
				await runner.emit({ type: "session_start" });
				const prompt = async (base = ["base"]) => (await runner.emitBeforeAgentStart("fixture", undefined, base)).systemPrompt;
				if (tools[0] === "bash") {
					assert.doesNotMatch((await prompt()).join("\n"), /Project validation fixture/);
					const cmd = runner.getCommand("tsedr");
					await cmd.handler("trust " + hash, runner.createCommandContext(cmd.extensionPath));
				}
				const result = await prompt(await prompt());
				assert.equal(result.length, 2);
				assert.equal(result[0], "base");
				assert.equal(result[1].match(/# T-SEDR core/g)?.length, 1);
				assert.match(result[1], /Project validation fixture/);
				if (tools[0] === "read") assert.match(result[1], /core \(read-only\)/);
				else assert.match(result[1], /pre-edit snapshot/);
				log("OK");
			} finally {
				await session.dispose();
			}
		}
		log("PASS");
	} catch (error) {
		log(error.stack);
	}
}
