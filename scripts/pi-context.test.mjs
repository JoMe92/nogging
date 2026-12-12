// Small, offline tests of .pi/extensions/nogging-context.ts (pi-harness-parity
// TASK-PIH-002): Beads priming at start, after compaction and after a reload,
// path rules on the first matching tool result, the bounds on `bd prime`, and
// the inert cases; and the task brief beside it (agent-work-context TASK-AWC-003). Driven through a fake `pi` and `ctx`; `bd` is a stub spawner
// and the clock records live timers. Run by scripts/pi-context.test.sh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const extension = process.argv[2] ?? new URL("../.pi/extensions/nogging-context.ts", import.meta.url).pathname;
const { createContextExtension, globToRegExp, parseRule, CUSTOM_TYPE, BRIEF_ARGS } = await import(pathToFileURL(extension).href);

const SUPERVISED = { NOGG_SESSION_NAME: "sf-lead-x", NOGG_SESSION_AGENT: "pi" };
const PRIME = "# Beads Workflow Context\nbd ready";

function workspace({ beads = true, globalRule = false } = {}) {
	const root = mkdtempSync(join(tmpdir(), "pi-context-"));
	mkdirSync(join(root, ".git"));
	if (beads) mkdirSync(join(root, ".beads"));
	mkdirSync(join(root, ".claude", "rules"), { recursive: true });
	writeFileSync(join(root, ".claude/rules/openspec.md"), '---\npaths:\n  - "openspec/**"\n---\n\nOPENSPEC RULE BODY\n');
	writeFileSync(join(root, ".claude/rules/tests.md"), '---\npaths:\n  - "scripts/**/*.test.sh"\n  - "console/test/**"\n---\nTESTS RULE BODY\n');
	if (globalRule) writeFileSync(join(root, ".claude/rules/always.md"), "GLOBAL RULE BODY\n");
	return root;
}

// A stub `bd`: each call takes the next behaviour (stdout chunks and exit code,
// a hang, or a missing binary) and records its argv, cwd and kill signal.
function stubBd(...behaviours) {
	const calls = [];
	const spawn = (file, args, options) => {
		const b = behaviours[Math.min(calls.length, behaviours.length - 1)] ?? {};
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.killedWith = undefined;
		child.kill = (signal) => {
			child.killedWith = signal;
			setImmediate(() => child.emit("close", null, signal));
			return true;
		};
		calls.push({ file, args, cwd: options.cwd, child });
		setImmediate(() => {
			if (b.missing) {
				child.emit("error", Object.assign(new Error("spawn bd ENOENT"), { code: "ENOENT" }));
				return;
			}
			if (b.hang) return;
			for (const chunk of [].concat(b.stdout ?? PRIME)) {
				if (child.killedWith) return;
				child.stdout.emit("data", Buffer.from(chunk));
			}
			if (!child.killedWith) child.emit("close", b.code ?? 0, null);
		});
		return child;
	};
	return { spawn, calls };
}

// Hands out plain handles (no unref) so a pending timer keeps the test alive.
function recordingClock() {
	const live = new Set();
	return {
		live,
		setTimeout(fn, ms) {
			const handle = { timer: setTimeout(() => { live.delete(handle); fn(); }, ms) };
			live.add(handle);
			return handle;
		},
		clearTimeout(handle) { live.delete(handle); clearTimeout(handle?.timer); },
	};
}

function fakePi() {
	const handlers = new Map();
	const sent = [];
	return {
		handlers,
		sent,
		on(name, handler) {
			if (!handlers.has(name)) handlers.set(name, []);
			handlers.get(name).push(handler);
			return () => {};
		},
		sendMessage(message, options) { sent.push({ message, options }); },
		async emit(name, event = {}, ctx = {}) {
			let result;
			for (const handler of handlers.get(name) ?? []) result = await handler({ type: name, ...event }, ctx);
			return result;
		},
	};
}

function session({ env = SUPERVISED, bd = stubBd(), clock = recordingClock(), root = workspace(), timeoutMs, limitBytes } = {}) {
	const pi = fakePi();
	createContextExtension({ env, spawn: bd.spawn, clock, timeoutMs, limitBytes })(pi);
	let running = false;
	const ctx = { cwd: root, isIdle: () => !running };
	return { pi, bd, clock, root, ctx, setRunning: (value) => { running = value; } };
}

const settle = () => new Promise((r) => setTimeout(r, 20));
const asMessage = (m) => ({ role: "custom", timestamp: 0, ...m });
const user = (text) => ({ role: "user", content: text, timestamp: 0 });
const primesIn = (messages) => messages.filter((m) => m.role === "custom" && m.customType === CUSTOM_TYPE);
const resultText = (result) => (result?.content ?? []).map((part) => part.text ?? "").join("\n");

test("A new session is primed", async (t) => {
	const s = session();
	t.after(() => rmSync(s.root, { recursive: true, force: true }));
	await s.pi.emit("session_start", { reason: "startup" }, s.ctx);
	const first = await s.pi.emit("before_agent_start", { messageType: "user", prompt: "go" }, s.ctx);
	assert.equal(s.bd.calls.length, 1);
	assert.deepEqual(s.bd.calls[0].args, ["prime"]);
	assert.equal(s.bd.calls[0].file, "bd");
	assert.equal(s.bd.calls[0].cwd, s.root);
	assert.equal(first.message.customType, CUSTOM_TYPE);
	assert.match(first.message.content, /# Beads Workflow Context/);
	// Once: the next run of the same session adds nothing.
	assert.equal(await s.pi.emit("before_agent_start", { messageType: "user", prompt: "again" }, s.ctx), undefined);
	assert.equal(s.pi.sent.length, 0);
});

test("Compaction primes again without stacking", async (t) => {
	const s = session({ bd: stubBd({ stdout: "PRIME ONE" }, { stdout: "PRIME TWO" }) });
	t.after(() => rmSync(s.root, { recursive: true, force: true }));
	await s.pi.emit("session_start", { reason: "startup" }, s.ctx);
	const first = (await s.pi.emit("before_agent_start", {}, s.ctx)).message;

	// A compaction inside a run: the fresh prime joins that run without a new turn.
	s.setRunning(true);
	await s.pi.emit("session_compact", { reason: "threshold" }, s.ctx);
	await settle();
	assert.equal(s.bd.calls.length, 2);
	assert.equal(s.pi.sent.length, 1);
	assert.match(s.pi.sent[0].message.content, /PRIME TWO/);
	assert.equal(s.pi.sent[0].options.triggerTurn, false);

	// The next request carries the fresh prime and not the old one.
	const request = [asMessage(first), user("work"), asMessage(s.pi.sent[0].message)];
	const filtered = (await s.pi.emit("context", { messages: request }, s.ctx)).messages;
	assert.deepEqual(primesIn(filtered).map((m) => m.content.includes("PRIME TWO")), [true]);
	assert.equal(filtered.length, 2);
	assert.equal(await s.pi.emit("context", { messages: filtered }, s.ctx), undefined);
});

test("A compaction while idle leaves the fresh prime to the next run", async (t) => {
	const s = session({ bd: stubBd({ stdout: "PRIME ONE" }, { stdout: "PRIME TWO" }) });
	t.after(() => rmSync(s.root, { recursive: true, force: true }));
	await s.pi.emit("session_start", { reason: "startup" }, s.ctx);
	await s.pi.emit("before_agent_start", {}, s.ctx);
	await s.pi.emit("session_compact", { reason: "manual" }, s.ctx);
	await settle();
	assert.equal(s.pi.sent.length, 0);
	const next = await s.pi.emit("before_agent_start", {}, s.ctx);
	assert.match(next.message.content, /PRIME TWO/);
});

test("A path rule reaches the model when it matters", async (t) => {
	const s = session();
	t.after(() => rmSync(s.root, { recursive: true, force: true }));
	await s.pi.emit("session_start", { reason: "startup" }, s.ctx);
	const edit = (path, toolName = "edit") =>
		s.pi.emit("tool_result", { toolName, toolCallId: "c", input: { path }, content: [{ type: "text", text: "done" }], isError: false }, s.ctx);

	const firstEdit = await edit("openspec/changes/x/tasks.md");
	assert.match(resultText(firstEdit), /^done\n/);
	assert.match(resultText(firstEdit), /\.claude\/rules\/openspec\.md/);
	assert.match(resultText(firstEdit), /OPENSPEC RULE BODY/);
	assert.equal(await edit("openspec/specs/y/spec.md"), undefined, "a second edit does not repeat it");

	assert.equal(await edit("README.md", "read"), undefined, "an unmatched path carries nothing");
	assert.equal(await edit("../outside/openspec/a.md", "read"), undefined, "a path outside the checkout carries nothing");
	assert.equal(await edit("scripts/lib/a.test.sh", "grep"), undefined, "only read, edit and write results carry rules");
	assert.match(resultText(await edit(join(s.root, "scripts/lib/a.test.sh"), "read")), /TESTS RULE BODY/, "an absolute path is normalized");

	// After a compaction the rule is appended once more.
	await s.pi.emit("session_compact", { reason: "threshold" }, s.ctx);
	assert.match(resultText(await edit("openspec/changes/x/design.md", "write")), /OPENSPEC RULE BODY/);
	assert.equal(await edit("openspec/changes/x/design.md", "write"), undefined);
});

test("A nested tool call does not use up a path rule", async (t) => {
	const s = session();
	t.after(() => rmSync(s.root, { recursive: true, force: true }));
	await s.pi.emit("session_start", { reason: "startup" }, s.ctx);
	const nested = await s.pi.emit("tool_result", { toolName: "read", toolCallId: "p/1", parentToolCallId: "p", input: { path: "openspec/a.md" }, content: [] }, s.ctx);
	assert.equal(nested, undefined);
	const direct = await s.pi.emit("tool_result", { toolName: "read", toolCallId: "d", input: { path: "openspec/a.md" }, content: [] }, s.ctx);
	assert.match(resultText(direct), /OPENSPEC RULE BODY/);
});

test("A rule without paths is given with the Beads priming", async (t) => {
	const s = session({ root: workspace({ globalRule: true }) });
	t.after(() => rmSync(s.root, { recursive: true, force: true }));
	await s.pi.emit("session_start", { reason: "startup" }, s.ctx);
	const text = (await s.pi.emit("before_agent_start", {}, s.ctx)).message.content;
	assert.match(text, /# Beads Workflow Context/);
	assert.match(text, /\.claude\/rules\/always\.md\n\nGLOBAL RULE BODY/);
	assert.doesNotMatch(text, /OPENSPEC RULE BODY/);
});

test("A broken bd never blocks the session: timeout", async (t) => {
	const s = session({ bd: stubBd({ hang: true }), timeoutMs: 30 });
	t.after(() => rmSync(s.root, { recursive: true, force: true }));
	await s.pi.emit("session_start", { reason: "startup" }, s.ctx);
	const started = Date.now();
	assert.equal(await s.pi.emit("before_agent_start", {}, s.ctx), undefined);
	assert.ok(Date.now() - started < 1000, "the run proceeds after the timeout");
	assert.equal(s.bd.calls[0].child.killedWith, "SIGKILL");
	assert.equal(s.clock.live.size, 0);
});

test("A broken bd never blocks the session: missing bd or a failing exit", async (t) => {
	for (const behaviour of [{ missing: true }, { stdout: "partial", code: 1 }]) {
		const s = session({ bd: stubBd(behaviour) });
		t.after(() => rmSync(s.root, { recursive: true, force: true }));
		await s.pi.emit("session_start", { reason: "startup" }, s.ctx);
		assert.equal(await s.pi.emit("before_agent_start", {}, s.ctx), undefined, JSON.stringify(behaviour));
		assert.equal(s.clock.live.size, 0);
	}
	const thrown = session({ bd: { spawn: () => { throw new Error("EACCES"); }, calls: [] } });
	t.after(() => rmSync(thrown.root, { recursive: true, force: true }));
	await thrown.pi.emit("session_start", { reason: "startup" }, thrown.ctx);
	assert.equal(await thrown.pi.emit("before_agent_start", {}, thrown.ctx), undefined);
});

test("Outside a Beads workspace bd is not run", async (t) => {
	const s = session({ root: workspace({ beads: false }) });
	t.after(() => rmSync(s.root, { recursive: true, force: true }));
	await s.pi.emit("session_start", { reason: "startup" }, s.ctx);
	assert.equal(await s.pi.emit("before_agent_start", {}, s.ctx), undefined);
	assert.equal(s.bd.calls.length, 0);
});

test("The output is cut at the cap", async (t) => {
	const s = session({ bd: stubBd({ stdout: ["a".repeat(600), "b".repeat(600)] }), limitBytes: 1024 });
	t.after(() => rmSync(s.root, { recursive: true, force: true }));
	await s.pi.emit("session_start", { reason: "startup" }, s.ctx);
	const text = (await s.pi.emit("before_agent_start", {}, s.ctx)).message.content;
	assert.equal(text.match(/a{600}b+/)[0].length, 1024);
	assert.match(text, /output cut at 1 KiB/);
	assert.equal(s.bd.calls[0].child.killedWith, "SIGKILL");
	assert.equal(s.clock.live.size, 0);
});

test("After a reload the session is primed once", async (t) => {
	const root = workspace();
	t.after(() => rmSync(root, { recursive: true, force: true }));
	// The old runtime primed, then a compaction started a prime that never finishes.
	const a = session({ root, bd: stubBd({ stdout: "PRIME A" }, { hang: true }) });
	await a.pi.emit("session_start", { reason: "startup" }, a.ctx);
	const old = (await a.pi.emit("before_agent_start", {}, a.ctx)).message;
	a.setRunning(true);
	await a.pi.emit("session_compact", { reason: "threshold" }, a.ctx);
	await a.pi.emit("session_shutdown", { reason: "reload" }, a.ctx);
	await a.pi.emit("session_shutdown", { reason: "reload" }, a.ctx);
	await settle();
	assert.equal(a.bd.calls[1].child.killedWith, "SIGKILL", "the old runtime's bd is gone");
	assert.equal(a.clock.live.size, 0, "no timer of the old runtime is left");
	assert.equal(a.pi.sent.length, 0);
	assert.equal(await a.pi.emit("before_agent_start", {}, a.ctx), undefined);

	// The new runtime primes once, and the old message is not stacked beside it.
	const b = session({ root, bd: stubBd({ stdout: "PRIME B" }) });
	await b.pi.emit("session_start", { reason: "reload" }, b.ctx);
	const fresh = (await b.pi.emit("before_agent_start", {}, b.ctx)).message;
	assert.equal(b.bd.calls.length, 1);
	const request = [asMessage(old), user("go on"), asMessage(fresh)];
	const kept = primesIn((await b.pi.emit("context", { messages: request }, b.ctx)).messages);
	assert.deepEqual(kept.map((m) => m.content.includes("PRIME B")), [true]);
	await b.pi.emit("session_shutdown", { reason: "quit" }, b.ctx);
	assert.equal(b.clock.live.size, 0);
});

test("Inert in a child of another runtime and in a specialist child", () => {
	const registered = (env) => {
		const pi = fakePi();
		createContextExtension({ env, spawn: stubBd().spawn })(pi);
		return pi.handlers.size > 0;
	};
	assert.equal(registered({ NOGG_SESSION_AGENT: "claude", NOGG_SESSION_NAME: "sf-lead-c" }), false);
	assert.equal(registered({ NOGG_SESSION_AGENT: "codex" }), false);
	assert.equal(registered({ NOGG_SESSION_ROLE: "specialist:architect", NOGG_SPECIALIST_OF: "sf-lead-x", NOGG_SESSION_AGENT: "pi" }), false);
	assert.equal(registered({ NOGG_SESSION_ROLE: "specialist:test-runner" }), false);
	assert.equal(registered(SUPERVISED), true);
	assert.equal(registered({ ...SUPERVISED, NOGG_SESSION_ROLE: "specialist:architect" }), true, "an out-of-process specialist session is primed");
	assert.equal(registered({}), true, "standalone Pi is primed");
});

// The task brief (agent-work-context TASK-AWC-003): `scripts/nogg bead context
// --hook pi` beside `bd prime`. The spawner answers by command: `bd` primes, the
// checkout's `scripts/nogg` prints the next brief of `briefs` (or hangs).
function withNogg(root) {
	mkdirSync(join(root, "scripts"), { recursive: true });
	writeFileSync(join(root, "scripts/nogg"), "#!/bin/sh\n");
	return root;
}

function stubByCommand(...briefs) {
	const calls = [];
	let given = 0;
	const spawn = (file, args, options) => {
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.kill = (signal) => { child.killedWith = signal; setImmediate(() => child.emit("close", null, signal)); return true; };
		calls.push({ file, args, cwd: options.cwd, env: options.env, child });
		const out = file === "bd" ? PRIME : briefs[Math.min(given++, briefs.length - 1)];
		setImmediate(() => {
			if (out === "hang") return;
			child.stdout.emit("data", Buffer.from(out));
			child.emit("close", 0, null);
		});
		return child;
	};
	return { spawn, calls, briefCalls: () => calls.filter((c) => c.file !== "bd") };
}

const briefsIn = (messages, marker) => primesIn(messages).filter((m) => m.content.includes(marker));

test("A supervised session gets the task brief with its priming", async (t) => {
	const root = withNogg(workspace());
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const bd = stubByCommand("Task brief for SPEC-x (nogg bead context; read-only)\n\n## 1. Bead");
	const s = session({ root, bd });
	await s.pi.emit("session_start", { reason: "startup" }, s.ctx);
	const text = (await s.pi.emit("before_agent_start", {}, s.ctx)).message.content;
	const [call] = bd.briefCalls();
	assert.equal(call.file, join(root, "scripts/nogg"));
	assert.deepEqual(call.args, BRIEF_ARGS);
	assert.deepEqual(BRIEF_ARGS, ["bead", "context", "--hook", "pi"]);
	assert.equal(call.cwd, root);
	assert.equal(call.env.NOGG_SESSION_NAME, "sf-lead-x");
	assert.match(text, /# Beads Workflow Context[\s\S]*\n\nTask brief for SPEC-x \(nogg bead context; read-only\)\n\n## 1\. Bead$/);
});

test("Compaction brings the brief back once", async (t) => {
	const root = withNogg(workspace());
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const s = session({ root, bd: stubByCommand("Task brief ONE", "Task brief TWO", "Task brief THREE") });
	await s.pi.emit("session_start", { reason: "startup" }, s.ctx);
	const history = [asMessage((await s.pi.emit("before_agent_start", {}, s.ctx)).message), user("work")];
	for (const _ of [1, 2]) {
		s.setRunning(true);
		await s.pi.emit("session_compact", { reason: "threshold" }, s.ctx);
		await settle();
		history.push(asMessage(s.pi.sent.at(-1).message), user("more work"));
	}
	assert.equal(s.bd.briefCalls().length, 3, "the brief runs at start and after each compaction");
	const kept = (await s.pi.emit("context", { messages: history }, s.ctx)).messages;
	assert.equal(briefsIn(kept, "Task brief").length, 1, "exactly one brief message is in the context");
	assert.match(briefsIn(kept, "Task brief")[0].content, /Task brief THREE/);
	assert.equal(kept.filter((m) => m.role === "user").length, 3);
});

test("A resume brings the brief again", async (t) => {
	const root = withNogg(workspace());
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const before = session({ root, bd: stubByCommand("Task brief BEFORE") });
	await before.pi.emit("session_start", { reason: "startup" }, before.ctx);
	const old = asMessage((await before.pi.emit("before_agent_start", {}, before.ctx)).message);
	await before.pi.emit("session_shutdown", { reason: "quit" }, before.ctx);

	const resumed = session({ root, bd: stubByCommand("Task brief AFTER") });
	await resumed.pi.emit("session_start", { reason: "resume" }, resumed.ctx);
	const fresh = asMessage((await resumed.pi.emit("before_agent_start", {}, resumed.ctx)).message);
	assert.equal(resumed.bd.briefCalls().length, 1);
	const kept = (await resumed.pi.emit("context", { messages: [old, user("go on"), fresh] }, resumed.ctx)).messages;
	assert.deepEqual(briefsIn(kept, "Task brief").map((m) => m.content.includes("Task brief AFTER")), [true]);
});

test("No brief outside a supervised session, and a stuck brief holds nothing up", async (t) => {
	const root = withNogg(workspace());
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const operator = session({ root, env: {}, bd: stubByCommand("Task brief") });
	await operator.pi.emit("session_start", { reason: "startup" }, operator.ctx);
	assert.doesNotMatch((await operator.pi.emit("before_agent_start", {}, operator.ctx)).message.content, /Task brief/);
	assert.equal(operator.bd.briefCalls().length, 0);

	const stuck = session({ root, bd: stubByCommand("hang"), timeoutMs: 30 });
	await stuck.pi.emit("session_start", { reason: "startup" }, stuck.ctx);
	const text = (await stuck.pi.emit("before_agent_start", {}, stuck.ctx)).message.content;
	assert.match(text, /# Beads Workflow Context/);
	assert.equal(stuck.bd.briefCalls()[0].child.killedWith, "SIGKILL");
	assert.equal(stuck.clock.live.size, 0);
});

test("Rule frontmatter and globs", () => {
	assert.deepEqual(parseRule("r.md", '---\npaths: ["a/**", "b/*.{ts,tsx}"]\n---\nbody').globs, ["a/**", "b/*.{ts,tsx}"]);
	assert.deepEqual(parseRule("r.md", "---\npaths: src/**\ndescription: x\n---\nbody").globs, ["src/**"]);
	assert.deepEqual(parseRule("r.md", "no frontmatter").globs, []);
	assert.equal(parseRule("r.md", "---\npaths:\n  - 'x/**'\n---\n\n  body  \n").body, "body");
	const cases = [
		["openspec/**", "openspec/changes/a/tasks.md", true],
		["openspec/**", "docs/openspec/a.md", false],
		["scripts/**/*.test.sh", "scripts/a.test.sh", true],
		["scripts/**/*.test.sh", "scripts/lib/b.test.sh", true],
		["scripts/**/*.test.sh", "scripts/a.sh", false],
		["src/*.{ts,tsx}", "src/a.tsx", true],
		["src/*.{ts,tsx}", "src/x/a.ts", false],
		["./docs/?.md", "docs/a.md", true],
		["a.b", "axb", false],
	];
	for (const [glob, path, expected] of cases) assert.equal(globToRegExp(glob).test(path), expected, `${glob} ~ ${path}`);
});
