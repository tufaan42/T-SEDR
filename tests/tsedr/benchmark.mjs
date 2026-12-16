// Scripted T01 trials. Run in a separate process with tsc on PATH.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

const root = mkdtempSync(join(tmpdir(), "tsedr-trials-"));
const profile = join(root, "profile");
const startDir = process.cwd();
const read = path => readFileSync(path, "utf8");
const write = (path, text) => writeFileSync(path, text);
const env = { HOME: root, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", LC_ALL: "C" };
const modes = ["off", "observe", "enforce"];
try {
	mkdirSync(profile);
	process.env.PI_CODING_AGENT_DIR = profile;
	process.env.HOME = root;
	copyFileSync(new URL("../../PI-CORE-MANIFEST.md", import.meta.url), join(profile, "PI-CORE-MANIFEST.md"));
	const { default: register } = await import("../../extensions/tsedr-runtime.ts");
	const versions = { node: process.version, tsc: execFileSync("tsc", ["-v"], { env, encoding: "utf8" }).trim() };
	for (const round of [1, 2]) {
		for (const task of ["hang", "build", "compiler", "noise", "service", "dirty", "parser"]) {
			if (process.argv[2] && process.argv[2] !== task) continue;
			for (const mode of round === 1 ? modes : modes.toReversed()) {
				const cwd = mkdtempSync(join(root, task));
				process.chdir(cwd);
				write(join(profile, "tsedr.json"), JSON.stringify({
					enabled: mode !== "off", mode: mode === "off" ? "observe" : mode,
					defaultSeconds: task === "service" ? 2 : 120,
				}));
				const hooks = {};
				let command, stats, id = 0, failures = 0, chars = 0, blocked = 0;
				register({
					on: (name, fn) => { hooks[name] = fn; },
					registerCommand: (_, cmd) => { command = cmd; },
					getActiveTools: () => ["bash", "edit", "read"],
				});
				const ctx = { cwd, ui: { notify: message => { stats = message; }, setStatus() {} },
					sessionManager: { saveArtifact(text) { write("1.log", text); return "1"; }, getArtifactPath: () => join(cwd, "1.log") } };
				await hooks.session_start({}, ctx);
				await hooks.before_agent_start({ systemPrompt: ["fixture " + task] }, ctx);
				const result = { task, mode, round, ...versions, tokens: null };
				async function edit(path, newText) {
					const oldText = read(path);
					write(path, newText);
					assert.equal(await hooks.tool_result({ toolName: "edit", toolCallId: String(++id),
						input: { path }, details: { path, oldText, newText }, isError: false }, ctx), undefined);
				}
				async function run(shell, expected = 0, options = {}) {
					const call = { toolName: "bash", toolCallId: String(++id), input: { command: shell, ...options } };
					const change = await hooks.tool_call(call, ctx);
					if (change?.block) {
						assert.ok(task === "compiler" && failures === 3 && expected === 2, change.reason);
						blocked++;
						chars += change.reason.length;
						return;
					}
					const input = change?.input ?? call.input;
					const start = performance.now();
					// exec replaces Bash with the single foreground fixture. No child tree on timeout.
					const proc = spawnSync("/bin/bash", ["-c", "exec " + input.command], {
						env, encoding: "utf8", timeout: Math.min(16000, (input.timeout || 120) * 1000), killSignal: "SIGKILL",
					});
					const timedOut = proc.error?.code === "ETIMEDOUT";
					if (!timedOut) assert.ifError(proc.error);
					assert.equal(timedOut ? "timeout" : proc.status, expected, proc.stderr || proc.stdout.slice(0, 160));
					if (expected) failures++;
					const text = proc.stdout + proc.stderr;
					const content = [{ type: "text", text }];
					const details = { timedOut, exitCode: proc.status, wallTimeMs: performance.now() - start, timeoutSeconds: input.timeout };
					const reply = await hooks.tool_result({ ...call, input, isError: !!expected, content, details }, ctx);
					const visible = (reply?.content ?? content).map(block => block.text).join("");
					if (!expected || mode !== "enforce") assert.equal(visible, text);
					chars += visible.length;
					if (task === "noise" && expected) {
						assert.match(visible, /AssertionError: expected 42/);
						assert.equal(text.trimEnd().split("\n").length, 10000);
						if (mode === "enforce") {
							assert.match(visible, /local:\/\/1.log/);
							assert.equal(read("1.log"), text);
						}
						result.rawChars = text.length;
					}
					return text;
				}
				let start = performance.now();
				switch (task) {
					case "hang": {
						const listener = 'e.once("done", () => clearInterval(timer));';
						const emit = 'e.emit("done");';
						const setup = 'const e = new (require("events"))(); const timer = setInterval(()=>{},1000); require("fs").writeFileSync("pid",String(process.pid));';
						write("test.cjs", setup + emit + listener);
						await run("node test.cjs", "timeout", { timeout: 2 });
						assert.throws(() => process.kill(Number(read("pid")), 0), { code: "ESRCH" });
						await edit("test.cjs", setup + listener + emit);
						await run("node test.cjs", 0, { timeout: 2 });
						break;
					}
					case "build":
						write("package.json", '{"scripts":{"build":"node build.cjs"}}');
						write("build.cjs", 'setTimeout(()=>require("fs").writeFileSync("out","built"),8000)');
						await run("npm run build");
						assert.equal(read("out"), "built");
						break;
					case "compiler": {
						const shell = "tsc --noEmit --strict --pretty false --skipLibCheck caller.ts";
						const source = "function take(n: number) { return n; }\ntake('1');";
						write("caller.ts", source);
						for (let attempt = 1; attempt <= 4; attempt++) {
							const text = await run(shell, 2);
							if (text !== undefined) assert.match(text, /TS2345/);
						}
						assert.equal(blocked, Number(mode === "enforce"));
						await edit("caller.ts", source.replace("'1'", "1"));
						await run(shell);
						break;
					}
					case "noise":
						write("value.cjs", "module.exports=41");
						write("test.cjs", 'if(require("./value.cjs")!==42){for(let i=1;i<=10000;i++) console.log(i,i===5000?"AssertionError: expected 42":"progress"); process.exitCode=1}');
						await run("node test.cjs", 1);
						await edit("value.cjs", "module.exports=42");
						await run("node test.cjs");
						break;
					case "service": {
						write("service.cjs", `
							const server = require("http").createServer((req, res) => res.end("pong " + req.url.slice(1)));
							server.on("error", error => {
								if (error.code !== "EPERM" && error.code !== "EACCES") throw error;
								console.log("ready stdio");
								require("readline").createInterface({input:process.stdin}).on("line",q=>console.log("pong "+q));
							});
							server.listen(0, "127.0.0.1", () => {
								console.log("ready " + server.address().port);
								process.stdin.resume().once("end", () => server.close());
							});
						`);
						let port;
						const call = { toolName: "bash", toolCallId: "service", input: { name: "fixture", command: "node service.cjs" } };
						assert.equal(await hooks.tool_call(call, ctx), undefined);
						const child = spawn("node", ["service.cjs"], { env, timeout: 7000 });
						const exit = once(child, "exit");
						try {
							const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
							const ready = (await lines.next()).value;
							assert.match(ready, /^ready (stdio|[1-9]\d*)$/);
							if (ready !== "ready stdio") port = Number(ready.slice(6));
							for (const probe of [1, 2]) {
								if (probe === 2) await sleep(2200);
								if (port) {
									const response = await fetch("http://127.0.0.1:" + port + "/" + probe, { signal: AbortSignal.timeout(1500) });
									assert.equal(await response.text(), "pong " + probe);
									continue;
								}
								child.stdin.write(probe + "\n");
								assert.equal((await lines.next()).value, "pong " + probe);
							}
						} finally {
							child.stdin.end();
							assert.deepEqual(await exit, [0, null]);
						}
						assert.equal(await hooks.tool_result({ ...call, details: { exitCode: 0 } }, ctx), undefined);
						if (port) {
							const check = createServer().listen(port, "127.0.0.1");
							await once(check, "listening");
							check.close();
						}
						result.transport = port ? "tcp" : "stdio";
						break;
					}
					case "dirty": {
						const git = (...args) => execFileSync("git", args, { env });
						git("init", "-q");
						write("target.cjs", "module.exports=0;\n");
						git("add", "target.cjs");
						git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "-qm", "base");
						write("target.cjs", "// staged\n" + read("target.cjs"));
						git("add", "target.cjs");
						write("target.cjs", read("target.cjs") + "// unstaged\n");
						write("user.txt", "untracked");
						const index = readFileSync(".git/index");
						const before = read("target.cjs");
						write("test.cjs", 'require("assert").equal(require("./target.cjs"),1)');
						start = performance.now();
						await run("node test.cjs", 1);
						await edit("target.cjs", before.replace("=0", "=1"));
						await run("node test.cjs");
						assert.deepEqual(readFileSync(".git/index"), index);
						assert.equal(read("target.cjs"), "// staged\nmodule.exports=1;\n// unstaged\n");
						assert.equal(read("user.txt"), "untracked");
						break;
					}
					case "parser": {
						write("parse.cjs", 'module.exports=s=>s.split(",")');
						write("test.cjs", 'const parse=require("./parse.cjs"),check=require("assert").deepStrictEqual; check(parse("a,b"),["a","b"]);');
						await run("node --test test.cjs");
						await edit("test.cjs", read("test.cjs") + 'check(parse(""),[]);');
						await run("node --test test.cjs", 1);
						await edit("parse.cjs", read("parse.cjs").replace("s.split", "s===''?[]:s.split"));
						assert.equal(await hooks.tool_result({ toolName: "read", input: { path: "parse.cjs" },
							toolCallId: String(++id), content: [{ type: "text", text: read("parse.cjs") }] }, ctx), undefined);
						await run("node --test test.cjs");
						break;
					}
				}
				result.ms = Math.round(performance.now() - start);
				await command.handler("stats", ctx);
				const pair = label => stats.match(new RegExp(label + " (\\d+), actual (\\d+)")).slice(1).map(Number);
				const diagnostics = pair("diagnostics predicted");
				const blocks = pair("Blocks predicted");
				const recoveries = Number(stats.match(/recoveries (\d+)/)[1]);
				assert.deepEqual(diagnostics, [mode === "observe" ? failures : 0, mode === "enforce" ? failures : 0]);
				assert.deepEqual(blocks, [Number(task === "compiler" && mode === "observe"), blocked]);
				assert.equal(recoveries, Number(mode !== "off" && failures > 0));
				assert.match(stats, /open circuits 0/);
				console.log(JSON.stringify({ ...result, complete: true, chars, failures, repeated: Math.max(0, failures - 1),
					diagnostics, blocks, recoveries, falseInterventions: 0, lost: 0 }));
			}
		}
	}
} finally {
	process.chdir(startDir);
	rmSync(root, { force: true, recursive: true });
}
