// Small, offline tests of .pi/extensions/nogging-specialists.ts (pi-harness-parity
// TASK-PIH-007): the roster parse and tool mapping, the child's argv and
// environment, the read-only offer, the wall-time config, the Git state a child
// starts from, and the bounded `specialist` tool driven through a fake `pi`, a
// fake `ctx` and an injected spawner. Run by scripts/pi-specialists.test.sh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const extension = process.argv[2] ?? new URL("../.pi/extensions/nogging-specialists.ts", import.meta.url).pathname;
const mod = await import(pathToFileURL(extension).href);
const { parseRosterEntry, loadRoster, offeredEntries, childArgs, childEnv, childTools, childAuthority,
	timeoutSeconds, gitState, isInert, BOUNDARY_RULES, DEFAULT_TIMEOUT_SECONDS } = mod;

const ROSTER = new URL("../.claude/agents/", import.meta.url).pathname;
const entryFile = (tools, { name, body = "Do the thing." } = {}) =>
	`---\n${name ? `name: ${name}\n` : ""}description: A test entry.\ntools: ${tools}\nmodel: inherit\n---\n\n${body}\n`;

function checkout(entries = {}) {
	const root = mkdtempSync(join(tmpdir(), "pi-specialists-"));
	mkdirSync(join(root, ".claude", "agents"), { recursive: true });
	for (const [type, text] of Object.entries(entries)) writeFileSync(join(root, ".claude/agents", `${type}.md`), text);
	return root;
}

test("Roster tools map to Pi tools", () => {
	const entry = parseRosterEntry("backend-engineer", entryFile("Read, Grep, Glob, Bash, Edit, Write"));
	assert.equal(entry.unavailable, undefined);
	assert.deepEqual(entry.tools, ["read", "grep", "find", "ls", "bash", "edit", "write"]);
	assert.equal(entry.writer, true);
	assert.equal(entry.body, "Do the thing.");
});

test("An entry listing any other tool is unavailable, naming the tool", () => {
	const entry = parseRosterEntry("web-researcher", entryFile("Read, WebFetch, Grep"));
	assert.match(entry.unavailable, /WebFetch/);
	assert.doesNotMatch(entry.unavailable, /Grep/);
	for (const [text, reason] of [[entryFile(""), /no tools/], [entryFile("Read", { body: "" }), /no instructions/],
		[entryFile("Read", { name: "someone-else" }), /someone-else/]]) {
		assert.match(parseRosterEntry("x", text).unavailable, reason);
	}
});

test("The stock roster loads six available entries with their classes", () => {
	const roster = loadRoster(join(ROSTER, "../.."));
	assert.deepEqual(roster.map((e) => e.type),
		["architect", "backend-engineer", "code-reviewer", "frontend-engineer", "test-runner", "ui-ux-designer"]);
	assert.deepEqual(roster.filter((e) => e.unavailable), []);
	assert.deepEqual(roster.filter((e) => e.writer).map((e) => e.type), ["backend-engineer", "frontend-engineer", "test-runner"]);
	assert.deepEqual(roster.find((e) => e.type === "code-reviewer").tools, ["read", "grep", "find", "ls", "bash"]);
});

test("A roster file whose name is not a kebab-case type is ignored", (t) => {
	const root = checkout({ "code-reviewer": entryFile("Read"), "Bad_Name": entryFile("Read") });
	t.after(() => rmSync(root, { recursive: true, force: true }));
	assert.deepEqual(loadRoster(root).map((e) => e.type), ["code-reviewer"]);
});

test("A read-only Lead offers only reviewers, with read-only tools", () => {
	const roster = loadRoster(join(ROSTER, "../.."));
	const readOnly = { NOGG_SESSION_NAME: "sf-lead-x", NOGG_SESSION_READ_ONLY: "1", NOGG_SESSION_AUTHORITY: "restricted" };
	const { offered, withheld } = offeredEntries(roster, readOnly);
	assert.deepEqual(offered.map((e) => e.type), ["architect", "code-reviewer", "ui-ux-designer"]);
	assert.deepEqual(withheld.map(([e, why]) => [e.type, /read-only/.test(why)]),
		[["backend-engineer", true], ["frontend-engineer", true], ["test-runner", true]]);
	assert.deepEqual(childTools(offered[1], readOnly), ["read", "grep", "find", "ls"]);
	assert.equal(offeredEntries(roster, { NOGG_SESSION_NAME: "sf-lead-x" }).offered.length, 6);
});

test("The child argv carries the parent's model, no MCP, no session and only the guard", () => {
	const entry = parseRosterEntry("code-reviewer", entryFile("Read, Grep, Glob, Bash", { body: "REVIEWER BODY" }));
	const args = childArgs(entry, "--review SPEC-1", "/snap/nogging-guard.ts",
		{ provider: "zai", model: "glm-5.3", thinking: "high" }, {});
	const value = (flag) => args[args.indexOf(flag) + 1];
	for (const flag of ["--no-session", "--no-mcp", "--no-extensions", "--approve", "-p"]) assert.ok(args.includes(flag), flag);
	assert.equal(value("--mode"), "json");
	assert.deepEqual(args.filter((a, i) => args[i - 1] === "--extension"), ["/snap/nogging-guard.ts"]);
	assert.equal(value("--tools"), "read,grep,find,ls,bash");
	assert.deepEqual([value("--provider"), value("--model"), value("--thinking")], ["zai", "glm-5.3", "high"]);
	const prompt = value("--append-system-prompt");
	assert.ok(prompt.startsWith(BOUNDARY_RULES) && prompt.endsWith("REVIEWER BODY"));
	assert.equal(args.at(-1), "Task: --review SPEC-1");
	const bare = childArgs(entry, "x", "/g.ts", {}, {});
	for (const flag of ["--provider", "--model", "--thinking"]) assert.ok(!bare.includes(flag), flag);
});

test("The child environment has no session name, the specialist role and the parent's authority", () => {
	const entry = parseRosterEntry("code-reviewer", entryFile("Read"));
	const parent = { NOGG_SESSION_NAME: "sf-lead-a", NOGG_SESSION_ROLE: "lead", NOGG_SESSION_AUTHORITY: "trusted",
		NOGG_SESSION_ROOT: "/main", NOGG_PI_INBOX: "/main/.nogging/state/sessions/sf-lead-a.pi-inbox", PATH: "/bin" };
	const env = childEnv(entry, parent);
	assert.equal(env.NOGG_SESSION_NAME, undefined);
	assert.equal(env.NOGG_SESSION_ROLE, "specialist:code-reviewer");
	assert.equal(env.NOGG_SPECIALIST_OF, "sf-lead-a");
	assert.equal(env.NOGG_SESSION_AUTHORITY, "trusted");
	assert.equal(env.NOGG_SESSION_ROOT, "/main");
	assert.equal(env.PATH, "/bin");
	assert.equal(parent.NOGG_SESSION_NAME, "sf-lead-a", "the parent's environment is not changed");
	// A supervised parent without a known authority fails closed; standalone stays standalone.
	assert.equal(childEnv(entry, { NOGG_SESSION_NAME: "sf-lead-b" }).NOGG_SESSION_AUTHORITY, "restricted");
	assert.equal(childAuthority({ NOGG_SESSION_AUTHORITY: "root" }), "restricted");
	const standalone = childEnv(entry, { NOGG_SESSION_AUTHORITY: undefined }, 4242);
	assert.equal(standalone.NOGG_SESSION_AUTHORITY, undefined);
	assert.equal(standalone.NOGG_SPECIALIST_OF, "pi-4242");
});

test("Inert in a specialist and in a child of another runtime", () => {
	assert.equal(isInert({ NOGG_SPECIALIST_OF: "sf-lead-a" }), true);
	assert.equal(isInert({ NOGG_SESSION_NAME: "sf-spec-x", NOGG_SESSION_ROLE: "specialist:architect" }), true);
	assert.equal(isInert({ NOGG_SESSION_AGENT: "claude" }), true);
	assert.equal(isInert({ NOGG_SESSION_NAME: "sf-lead-a", NOGG_SESSION_ROLE: "lead", NOGG_SESSION_AGENT: "pi" }), false);
	assert.equal(isInert({}), false);
});

test("The wall time comes from pi_specialists.timeout_seconds, else 1800", () => {
	assert.equal(DEFAULT_TIMEOUT_SECONDS, 1800);
	assert.equal(timeoutSeconds({ pi_specialists: { timeout_seconds: 90 } }), 90);
	for (const bad of [undefined, {}, { pi_specialists: 5 }, { pi_specialists: { timeout_seconds: 0 } },
		{ pi_specialists: { timeout_seconds: "60" } }, { pi_specialists: { timeout_seconds: 1.5 } },
		{ pi_specialists: { timeout_seconds: 10 ** 9 } }]) assert.equal(timeoutSeconds(bad), 1800);
});

test("The Git state names the commit and changes with every tracked or untracked edit", (t) => {
	const root = mkdtempSync(join(tmpdir(), "pi-specialists-git-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args],
		{ cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
	git("init", "-q");
	assert.match(gitState(root).worktree_state, /^unknown: the repository has no commit/);
	writeFileSync(join(root, "a.txt"), "one\n");
	git("add", "a.txt");
	git("commit", "-qm", "init");
	const clean = gitState(root);
	assert.equal(clean.commit, git("rev-parse", "HEAD"));
	assert.match(clean.worktree_state, /^sha256:[0-9a-f]{64}$/);
	assert.deepEqual(gitState(root), clean, "the same state hashes the same");
	writeFileSync(join(root, "a.txt"), "two\n");
	const edited = gitState(root);
	assert.notEqual(edited.worktree_state, clean.worktree_state);
	writeFileSync(join(root, "new.txt"), "x\n");
	const added = gitState(root);
	assert.notEqual(added.worktree_state, edited.worktree_state);
	writeFileSync(join(root, "new.txt"), "y\n");
	assert.notEqual(gitState(root).worktree_state, added.worktree_state, "untracked content counts, not only its name");
	const outside = mkdtempSync(join(tmpdir(), "pi-specialists-nogit-"));
	t.after(() => rmSync(outside, { recursive: true, force: true }));
	assert.match(gitState(outside).commit, /not a Git worktree/);
});

// --- The bounded child ---------------------------------------------------------

const { createEventReader, capBytes, runChild } = mod;
const assistant = (text, usage, extra = {}) => JSON.stringify({ type: "message_end", message: {
	role: "assistant", content: [{ type: "thinking", thinking: "hidden" }, { type: "text", text }],
	provider: "zai", model: "glm-5.3", usage, stopReason: "stop", ...extra } });
const FIXTURE = [
	JSON.stringify({ type: "session", version: 3, id: "child", cwd: "/w" }),
	JSON.stringify({ type: "message_end", message: { role: "user", content: "Task: review", usage: { input: 999 } } }),
	assistant("Looking.", { input: 100, output: 20, cacheRead: 50, cacheWrite: 5, totalTokens: 175 }),
	assistant("FINDINGS: none", { input: 30, output: 10, cacheRead: 200, cacheWrite: 0, reasoning: 7, totalTokens: 240 },
		{ responseModel: "glm-5.3-0601" }),
	JSON.stringify({ type: "agent_settled", aborted: false }),
];

test("The usage is summed from message_end lines split across chunks and CRLF", () => {
	const reader = createEventReader({ provider: "p", model: "m" });
	const bytes = Buffer.from(FIXTURE.join("\r\n") + "\r\n");
	for (let i = 0; i < bytes.length; i += 7) reader.push(bytes.subarray(i, i + 7));
	reader.end();
	assert.equal(reader.usage.totalTokens, 415);
	assert.equal(reader.state.text, "FINDINGS: none");
	const none = createEventReader({ provider: "p", model: "m" });
	none.push(Buffer.from("not json\n{\"type\":\"agent_start\"}\n"));
	none.end();
	assert.deepEqual(none.usage, { provider: "p", model: "m", input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 });
});

test("A child that ignores SIGTERM is killed after the grace period and its call still ends", async () => {
	const kills = [];
	const child = new EventEmitter();
	child.stdout = new EventEmitter();
	child.stderr = new EventEmitter();
	const hooks = new Set();
	const run = runChild({
		spawn: () => child, kill: (c, signal) => { kills.push(signal); if (signal === "SIGKILL") setImmediate(() => c.emit("close", null, signal)); },
		clock: { setTimeout: (fn, ms) => ({ timer: setTimeout(fn, ms) }), clearTimeout: (h) => clearTimeout(h?.timer) },
		onProcessExit: (fn) => { hooks.add(fn); return () => hooks.delete(fn); },
		command: "pi", prefix: [], args: [], cwd: "/", env: {}, timeoutMs: 20, graceMs: 20, parent: {},
	});
	assert.equal(hooks.size, 1, "a process-exit hook kills the child if the parent exits first");
	const outcome = await run.done;
	assert.deepEqual(kills, ["SIGTERM", "SIGKILL"]);
	assert.equal(outcome.status, "timed_out");
	assert.equal(hooks.size, 0);
	assert.deepEqual(capBytes("abc", 2), ["ab", true]);
	assert.deepEqual(capBytes("é", 1), ["", true], "a cut never leaves half a character");
});
