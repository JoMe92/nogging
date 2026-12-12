// Small, offline tests of .pi/extensions/nogging-beads.ts (agent-work-context
// TASK-AWC-002): the tools follow the role table of design Decision 4, each
// calls `nogg bead` through `pi.exec` with an argument array, results are cut
// at 16 KiB, a reload registers the tools once, and the extension is inert
// outside a supervised session. Driven through a fake `pi` whose `exec` records
// its argv; the session records live in a temporary checkout. Run by
// scripts/pi-beads-tools.test.sh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const extension = process.argv[2] ?? new URL("../.pi/extensions/nogging-beads.ts", import.meta.url).pathname;
const { createBeadsExtension, capResult, RESULT_LIMIT_BYTES } = await import(pathToFileURL(extension).href);

// A checkout with scripts/nogg and one record per session.
function checkout(records) {
	const root = mkdtempSync(join(tmpdir(), "pi-beads-"));
	mkdirSync(join(root, "scripts"));
	writeFileSync(join(root, "scripts/nogg"), "#!/usr/bin/env python3\n");
	mkdirSync(join(root, ".nogging/state/sessions"), { recursive: true });
	for (const record of records) {
		writeFileSync(join(root, `.nogging/state/sessions/${record.name}.json`), JSON.stringify(record));
	}
	return root;
}

const RECORDS = [
	{ name: "sf-lead-a", role: "lead", bead_id: "SPEC-a", read_only: false, state: "running" },
	{ name: "sf-lead-done", role: "lead", bead_id: "SPEC-d", read_only: false, state: "ended" },
	{ name: "sf-planning-p", role: "planning", bead_id: null, state: "running" },
	{ name: "sf-loop-l", role: "loop", bead_id: null, state: "running" },
	{ name: "sf-spec-test-runner-a", role: "specialist:test-runner", bead_id: "SPEC-a", state: "idle" },
	{ name: "nogg-orchestrator-x", role: "orchestrator", bead_id: null, state: "running" },
];
const ROOT = checkout(RECORDS);
const LEAD = { NOGG_SESSION_NAME: "sf-lead-a", NOGG_SESSION_ROLE: "lead", NOGG_SESSION_AGENT: "pi", NOGG_SESSION_ROOT: ROOT };

// A fake pi: handlers by event, tools by name (as Pi's registry keeps them), every
// registerTool call, and an exec that records its argv and answers from `answer`.
function fakePi(answer = () => ({ stdout: "ok\n", stderr: "", code: 0, killed: false })) {
	const handlers = new Map();
	const tools = new Map();
	const registrations = [];
	const execs = [];
	const pi = {
		on: (name, fn) => { handlers.set(name, [...(handlers.get(name) ?? []), fn]); },
		registerTool: (tool) => { registrations.push(tool.name); tools.set(tool.name, tool); },
		exec: async (command, args, options) => {
			execs.push({ command, args, options });
			return answer(command, args, options);
		},
	};
	const emit = async (name, event = {}, ctx = { cwd: "/work/tree" }) => {
		for (const fn of handlers.get(name) ?? []) await fn(event, ctx);
	};
	return { pi, handlers, tools, registrations, execs, emit };
}

async function started(env, answer) {
	const fake = fakePi(answer);
	createBeadsExtension({ env })(fake.pi);
	await fake.emit("session_start", { reason: "startup" });
	return fake;
}

const names = (fake) => [...fake.tools.keys()].sort();
const call = (fake, tool, params, ctx = { cwd: "/work/tree" }) =>
	fake.tools.get(tool).execute("call-1", params, undefined, undefined, ctx);

test("Tools follow the role: a Lead gets the brief and both writes for its own Bead", async () => {
	const fake = await started(LEAD);
	assert.deepEqual(names(fake), ["bead_context", "bead_discovery", "bead_progress"]);
	assert.deepEqual(fake.tools.get("bead_context").parameters.required, []);
	assert.equal("bead" in fake.tools.get("bead_context").parameters.properties, false);
	assert.match(fake.tools.get("bead_progress").description, /your Bead SPEC-a/);
});

test("Tools follow the role: a planning session gets bead_context for any Bead and no writes", async () => {
	const fake = await started({ ...LEAD, NOGG_SESSION_NAME: "sf-planning-p", NOGG_SESSION_ROLE: "planning" });
	assert.deepEqual(names(fake), ["bead_context"]);
	assert.deepEqual(fake.tools.get("bead_context").parameters.required, ["bead"]);
	assert.equal(fake.tools.get("bead_context").annotations.readOnlyHint, true);
	await call(fake, "bead_context", { bead: "SPEC-z", section: "task" });
	assert.deepEqual(fake.execs[0].args.slice(1), ["bead", "context", "SPEC-z", "--section", "task"]);
});

test("Tools follow the role: a specialist child reads its parent's Bead only", async () => {
	const child = { NOGG_SESSION_AGENT: "pi", NOGG_SESSION_ROLE: "specialist:architect",
		NOGG_SPECIALIST_OF: "sf-lead-a", NOGG_SESSION_ROOT: ROOT };
	const fake = await started(child);
	assert.deepEqual(names(fake), ["bead_context"]);
	await call(fake, "bead_context", { bead: "SPEC-other" });
	assert.deepEqual(fake.execs[0].args.slice(1), ["bead", "context", "SPEC-a"]);
	// A parent that is no supervised Lead (a standalone Pi's `pi-<pid>`) gives nothing.
	assert.deepEqual(names(await started({ ...child, NOGG_SPECIALIST_OF: "pi-4242" })), []);
});

test("Tools follow the role: read-only and out-of-process specialist sessions only read; a loop has no Bead", async () => {
	assert.deepEqual(names(await started({ ...LEAD, NOGG_SESSION_NAME: "sf-loop-l", NOGG_SESSION_ROLE: "loop" })), []);
	for (const env of [{ ...LEAD, NOGG_SESSION_READ_ONLY: "1" },
		{ ...LEAD, NOGG_SESSION_NAME: "sf-spec-test-runner-a", NOGG_SESSION_ROLE: "specialist:test-runner" },
		{ ...LEAD, NOGG_SPECIALIST_OF: "sf-lead-a" }]) {
		const fake = await started(env);
		assert.deepEqual(names(fake), ["bead_context"], JSON.stringify(env));
	}
});

test("Tools follow the role: the Orchestration Agent and a role the record contradicts get nothing", async () => {
	assert.deepEqual(names(await started({ ...LEAD, NOGG_SESSION_NAME: "nogg-orchestrator-x", NOGG_SESSION_ROLE: "orchestrator" })), []);
	assert.deepEqual(names(await started({ ...LEAD, NOGG_SESSION_ROLE: "planning" })), []);
	const writes = names(await started({ ...LEAD, NOGG_SESSION_ROLE: "loop" }));
	assert.deepEqual(writes, ["bead_context"]);
});

test("Each tool calls nogg bead with an argument array, the free text after --", async () => {
	const fake = await started(LEAD);
	const text = "done; rm -rf / $(id) `x` 'q' \"q\"";
	await call(fake, "bead_progress", { text });
	await call(fake, "bead_discovery", { prose: "The stub knows one Bead only; a follow-up adds a second.", blocking: true });
	await call(fake, "bead_discovery", { prose: "-x first, then prose" });
	await call(fake, "bead_context", { section: "progress", full: true });
	const helper = join(ROOT, "scripts/nogg");
	assert.deepEqual(fake.execs.map((e) => [e.command, ...e.args]), [
		["python3", helper, "bead", "progress", "SPEC-a", "--", text],
		["python3", helper, "bead", "discovery", "SPEC-a", "--blocking", "--", "The stub knows one Bead only; a follow-up adds a second."],
		["python3", helper, "bead", "discovery", "SPEC-a", "--", "-x first, then prose"],
		["python3", helper, "bead", "context", "SPEC-a", "--section", "progress", "--full"],
	]);
	assert.ok(fake.execs.every((e) => e.options.cwd === "/work/tree" && e.options.timeout > 0 && e.options.signal));
});

test("A Bead ID or section that is not one is refused before anything runs", async () => {
	const fake = await started({ ...LEAD, NOGG_SESSION_NAME: "sf-planning-p", NOGG_SESSION_ROLE: "planning" });
	await assert.rejects(call(fake, "bead_context", { bead: "--json" }), /is not a Bead ID/);
	await assert.rejects(call(fake, "bead_context", { bead: "SPEC-a; id" }), /is not a Bead ID/);
	await assert.rejects(call(fake, "bead_context", { bead: "SPEC-a", section: "../x" }), /unknown section/);
	assert.equal(fake.execs.length, 0);
});

test("A refusal is a failed tool result with the command's words; an unreachable tracker still briefs", async () => {
	const refusal = "nogg: bead progress refused: the progress text is not prose: it parses as JSON";
	const fake = await started(LEAD, (_c, args) => args[2] === "progress"
		? { stdout: "", stderr: refusal + "\n", code: 2, killed: false }
		: { stdout: "## 2. Task\nGap: Beads unreachable\n", stderr: "", code: 3, killed: false });
	await assert.rejects(call(fake, "bead_progress", { text: '{"a": 1}' }), (error) => error.message === refusal);
	const brief = await call(fake, "bead_context", {});
	assert.match(brief.content[0].text, /Beads unreachable/);
	assert.equal(brief.details.exitCode, 3);
});

test("Results are cut at 16 KiB, on a character boundary, saying so", async () => {
	const big = "ü".repeat(RESULT_LIMIT_BYTES);
	const fake = await started(LEAD, () => ({ stdout: big, stderr: "", code: 0, killed: false }));
	const text = (await call(fake, "bead_context", {})).content[0].text;
	const body = text.slice(0, text.indexOf("\n\n[cut at 16 KiB"));
	assert.ok(Buffer.byteLength(body, "utf8") <= RESULT_LIMIT_BYTES);
	assert.ok(!body.includes("�"));
	assert.match(text, /\[cut at 16 KiB; read one section with the section parameter\]$/);
	assert.equal(capResult("short"), "short");
});

test("After a reload the tools are registered once", async () => {
	const first = fakePi();
	createBeadsExtension({ env: LEAD })(first.pi);
	await first.emit("session_start", { reason: "startup" });
	await first.emit("session_start", { reason: "new" });
	assert.deepEqual(first.registrations.sort(), ["bead_context", "bead_discovery", "bead_progress"]);
	await first.emit("session_shutdown", { reason: "reload" });
	await assert.rejects(call(first, "bead_progress", { text: "late" }), /session has ended/);
	// The reloaded runtime: a fresh registry, no process-global marker in the way.
	const second = fakePi();
	createBeadsExtension({ env: LEAD })(second.pi);
	await second.emit("session_start", { reason: "reload" });
	assert.deepEqual(second.registrations.sort(), ["bead_context", "bead_discovery", "bead_progress"]);
	assert.equal(first.execs.length + second.execs.length, 0);
});

test("session_shutdown aborts a running command", async () => {
	let seen;
	const fake = await started(LEAD, (_c, _a, options) => new Promise((done) => {
		seen = options.signal;
		options.signal.addEventListener("abort", () => done({ stdout: "", stderr: "", code: null, killed: true }));
	}));
	const pending = call(fake, "bead_progress", { text: "parser done" });
	await new Promise((r) => setImmediate(r));
	await fake.emit("session_shutdown", { reason: "quit" });
	assert.equal(seen.aborted, true);
	await assert.rejects(pending, /stopped after 45 s or was cancelled; the note may or may not be on SPEC-a: read bead_context with section progress/);
	await fake.emit("session_shutdown", { reason: "quit" });   // idempotent
});

test("A call already cancelled runs nothing", async () => {
	const fake = await started(LEAD);
	const cancelled = new AbortController();
	cancelled.abort();
	await assert.rejects(fake.tools.get("bead_progress").execute("c", { text: "x" }, cancelled.signal, undefined, { cwd: "/w" }),
		/cancelled before it ran; nothing was written/);
	assert.equal(fake.execs.length, 0);
});

test("Inert without NOGG_SESSION_NAME, in another runtime's child, or without its record or helper", async () => {
	const bare = fakePi();
	createBeadsExtension({ env: {} })(bare.pi);
	assert.equal(bare.handlers.size, 0);
	for (const env of [{ ...LEAD, NOGG_SESSION_AGENT: "claude" }, { ...LEAD, NOGG_SESSION_NAME: "sf-lead-gone" },
		{ ...LEAD, NOGG_SESSION_NAME: "../sf-lead-a" }, { ...LEAD, NOGG_SESSION_ROOT: undefined },
		{ ...LEAD, NOGG_SESSION_NAME: "sf-lead-done" },
		{ ...LEAD, NOGG_SESSION_ROOT: checkout([]) }]) {
		assert.deepEqual(names(await started(env)), [], JSON.stringify(env));
	}
	const noHelper = mkdtempSync(join(tmpdir(), "pi-beads-"));
	assert.deepEqual(names(await started({ ...LEAD, NOGG_SESSION_ROOT: noHelper })), []);
});
