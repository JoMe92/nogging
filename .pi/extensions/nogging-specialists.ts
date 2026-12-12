/**
 * Nogging in-process specialists for Pi (pi-harness-parity design Decisions 8,
 * 13, 14 and 18).
 *
 * Gives a Pi Lead what Claude's Task tool gives a Claude Lead: one `specialist`
 * tool that runs a roster entry of `.claude/agents/<type>.md` (the same six
 * files Claude uses) as a bounded child Pi process:
 *
 * - The child runs in JSON print mode with no session file, no MCP, no
 *   extension but the guard of the parent's launch snapshot (`--no-extensions`),
 *   only the Pi tools its roster entry maps to, the parent's provider, model
 *   and thinking level, and the roster body behind a fixed boundary preamble.
 * - Its environment has no `NOGG_SESSION_NAME`, so lifecycle, inbox and context
 *   stay quiet; it carries the role `specialist:<type>`, `NOGG_SPECIALIST_OF`
 *   and the parent's authority, which the guard reads to keep the child out of
 *   commits and Beads changes.
 * - At most two children run at once, at most one of them a writing specialist
 *   (`backend-engineer`, `frontend-engineer`, `test-runner`); a read-only
 *   parent offers only the read-only entries. Each child has a wall time
 *   (`pi_specialists.timeout_seconds`, default 1800), is killed with its
 *   process group on abort and in `session_shutdown`, so none survives a
 *   `/reload`, and returns at most 64 KiB of final text and a 2 KiB stderr tail.
 * - The result names the commit and a hash of the worktree state the child
 *   started from, and carries `details.nogging_usage`, summed from the child's
 *   `message_end` events, which Pi token accounting counts once.
 *
 * Inert in a specialist (in-process child or out-of-process session) and in a
 * Pi child of another runtime. No process-global "already loaded" marker
 * (Decision 14): a supervised launch passes this file once.
 *
 * Plain erasable TypeScript with Node built-ins only, like the guard. The
 * exported helpers and `createSpecialistsExtension` exist for the offline tests
 * (scripts/pi-specialists.test.sh), which inject the spawner, the clock, the
 * Git state and the process-group kill.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

export const OUTPUT_LIMIT_BYTES = 64 * 1024;
export const STDERR_TAIL_BYTES = 2 * 1024;
export const TASK_LIMIT_BYTES = 32 * 1024;
export const DEFAULT_TIMEOUT_SECONDS = 1800;
export const MAX_CHILDREN = 2;

/** Claude roster tool names and the Pi tools each maps to (Decision 8). */
export const TOOL_MAP: Record<string, string[]> = {
	Read: ["read"],
	Grep: ["grep"],
	Glob: ["find", "ls"],
	Bash: ["bash"],
	Edit: ["edit"],
	Write: ["write"],
};
export const READ_ONLY_TOOLS = new Set(["read", "grep", "find", "ls"]);
/** The writing and the read-only entries of the stock roster (Decision 18). */
export const WRITERS = new Set(["backend-engineer", "frontend-engineer", "test-runner"]);
export const READERS = new Set(["architect", "code-reviewer", "ui-ux-designer"]);
const TYPE_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The fixed boundary rules every specialist child and out-of-process Pi
 * specialist receives before its roster body. scripts/nogg repeats this text
 * for `session launch --agent pi --role specialist:<type>`; a test keeps the two equal. */
export const BOUNDARY_RULES = [
	"# Nogging specialist boundary",
	"",
	"You are a Nogging specialist working for the Lead Agent. These rules come before your instructions below, and the Nogging guard enforces them:",
	"",
	"1. You work on exactly one Bead, the one the Lead names in your task. You never claim, close, re-status or create a Bead.",
	"2. You never write under openspec/.",
	"3. You never commit, push, merge, rebase, reset or tag. The Lead owns commits and Bead changes and makes them from your result.",
	"4. You end with a structured result: what you did or found, every file you changed, the checks you ran and their outcome.",
	"5. You report every discovery up to the Lead in that result; you never record it yourself.",
].join("\n");

type Env = Record<string, string | undefined>;
export type RosterEntry = {
	type: string;
	description: string;
	tools: string[];
	body: string;
	writer: boolean;
	unavailable?: string;
};

/** The frontmatter fields and the body of one roster file. */
export function parseFrontmatter(text: string): { fields: Record<string, string>; body: string } {
	const lines = text.replace(/^﻿/, "").split(/\r?\n/);
	if (lines[0]?.trim() !== "---") return { fields: {}, body: text.trim() };
	const end = lines.findIndex((line, i) => i > 0 && line.trim() === "---");
	if (end < 0) return { fields: {}, body: text.trim() };
	const fields: Record<string, string> = {};
	for (const line of lines.slice(1, end)) {
		const match = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
		if (match) fields[match[1]] = match[2].trim().replace(/^(["'])(.*)\1$/, "$2");
	}
	return { fields, body: lines.slice(end + 1).join("\n").trim() };
}

/** One roster entry: its mapped Pi tools, or why it is unavailable (fails closed). */
export function parseRosterEntry(type: string, text: string): RosterEntry {
	const { fields, body } = parseFrontmatter(text);
	const named = (fields.tools ?? "").split(",").map((t) => t.trim()).filter(Boolean);
	const tools: string[] = [];
	const unknown: string[] = [];
	for (const name of named) {
		const mapped = TOOL_MAP[name];
		if (!mapped) unknown.push(name);
		else for (const tool of mapped) if (!tools.includes(tool)) tools.push(tool);
	}
	const writer = WRITERS.has(type) || (!READERS.has(type) && tools.some((t) => !READ_ONLY_TOOLS.has(t)));
	const entry: RosterEntry = { type, description: fields.description ?? "", tools, body, writer };
	if (fields.name !== undefined && fields.name !== type) entry.unavailable = `its frontmatter names ${JSON.stringify(fields.name)}, not ${type}`;
	else if (unknown.length) entry.unavailable = `it names the tool${unknown.length > 1 ? "s" : ""} ${unknown.join(", ")}, which Pi has no mapping for`;
	else if (!named.length) entry.unavailable = "it names no tools";
	else if (!body) entry.unavailable = "it has no instructions";
	return entry;
}

/** Every `.claude/agents/<type>.md` of the checkout, in name order. */
export function loadRoster(root: string, readDir = defaultReadDir, readFile = (p: string) => readFileSync(p, "utf8")): RosterEntry[] {
	const dir = join(root, ".claude", "agents");
	const entries: RosterEntry[] = [];
	for (const name of readDir(dir).filter((n) => n.endsWith(".md")).sort()) {
		const type = name.slice(0, -3);
		if (!TYPE_NAME.test(type)) continue;
		try { entries.push(parseRosterEntry(type, readFile(join(dir, name)))); } catch { /* unreadable: not offered */ }
	}
	return entries;
}

function defaultReadDir(dir: string): string[] {
	try { return readdirSync(dir); } catch { return []; }
}

/** True where the extension must register nothing: any specialist, or a child of another runtime. */
export function isInert(env: Env): boolean {
	const agent = env.NOGG_SESSION_AGENT;
	if (agent && agent !== "pi") return true;
	if (env.NOGG_SPECIALIST_OF) return true;
	return (env.NOGG_SESSION_ROLE ?? "").startsWith("specialist:");
}

/** A read-only parent: `--read-only`, which a restricted loop launch also sets. */
export function readOnlyParent(env: Env): boolean {
	return env.NOGG_SESSION_READ_ONLY === "1";
}

/** The authority the child inherits: trusted stays trusted, a supervised parent
 * without a known value is restricted (as the guard reads it), standalone stays unset. */
export function childAuthority(env: Env): string | undefined {
	const value = env.NOGG_SESSION_AUTHORITY;
	if (value === "trusted") return "trusted";
	if (value || env.NOGG_SESSION_NAME) return "restricted";
	return undefined;
}

/** The entries a parent may run, and those it may not with the reason. */
export function offeredEntries(roster: RosterEntry[], env: Env): { offered: RosterEntry[]; withheld: Array<[RosterEntry, string]> } {
	const offered: RosterEntry[] = [];
	const withheld: Array<[RosterEntry, string]> = [];
	for (const entry of roster) {
		if (entry.unavailable) withheld.push([entry, `unavailable: ${entry.unavailable}`]);
		else if (readOnlyParent(env) && entry.writer) withheld.push([entry, "not offered: this session is read-only and it writes"]);
		else offered.push(entry);
	}
	return { offered, withheld };
}

/** The tools a child gets: its mapped tools, cut to the read-only ones in a read-only parent. */
export function childTools(entry: RosterEntry, env: Env): string[] {
	return readOnlyParent(env) ? entry.tools.filter((t) => READ_ONLY_TOOLS.has(t)) : [...entry.tools];
}

export type ParentModel = { provider?: string; model?: string; thinking?: string };

/** The child's appended system prompt: the boundary rules, then the roster body. */
export function childPrompt(entry: RosterEntry): string {
	return `${BOUNDARY_RULES}\n\n# Your instructions (${entry.type})\n\n${entry.body}`;
}

/** The child's argv after the `pi` command (Decisions 8 and 18). */
export function childArgs(entry: RosterEntry, task: string, guard: string, parent: ParentModel, env: Env): string[] {
	const args = ["--mode", "json", "-p", "--no-session", "--approve", "--no-mcp", "--no-extensions",
		"--extension", guard, "--tools", childTools(entry, env).join(",")];
	if (parent.model) {
		if (parent.provider) args.push("--provider", parent.provider);
		args.push("--model", parent.model);
	}
	if (parent.thinking) args.push("--thinking", parent.thinking);
	// The task is one argument behind a fixed prefix, so it is never read as an option or an @file.
	args.push("--append-system-prompt", childPrompt(entry), `Task: ${task}`);
	return args;
}

/** The child's environment: the parent's, without the session name, with the specialist role. */
export function childEnv(entry: RosterEntry, env: Env, parentPid = process.pid): Env {
	const out: Env = { ...env };
	delete out.NOGG_SESSION_NAME;
	out.NOGG_SESSION_AGENT = "pi";
	out.NOGG_SESSION_ROLE = `specialist:${entry.type}`;
	out.NOGG_SPECIALIST_OF = env.NOGG_SESSION_NAME || `pi-${parentPid}`;
	const authority = childAuthority(env);
	if (authority) out.NOGG_SESSION_AUTHORITY = authority;
	else delete out.NOGG_SESSION_AUTHORITY;
	return out;
}

/** The wall time from `pi_specialists.timeout_seconds` in a config, else the default. */
export function timeoutSeconds(config: unknown): number {
	const block = config && typeof config === "object" ? (config as Record<string, unknown>).pi_specialists : undefined;
	const value = block && typeof block === "object" ? (block as Record<string, unknown>).timeout_seconds : undefined;
	return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 86_400 ? value : DEFAULT_TIMEOUT_SECONDS;
}

function physicalPath(path: string): string {
	try { return realpathSync(path); }
	catch {
		const parent = dirname(path);
		return parent === path ? path : join(physicalPath(parent), basename(path));
	}
}

/** The checkout root above `cwd` (the nearest directory holding `.git`), else `cwd`. */
export function checkoutRoot(cwd: string): string {
	const start = physicalPath(resolve(cwd));
	for (let dir = start; ; dir = dirname(dir)) {
		if (existsSync(join(dir, ".git"))) return dir;
		if (dirname(dir) === dir) return start;
	}
}

/** The Nogging config a session reads: the launching checkout's when supervised, else the checkout's own. */
export function readConfig(cwd: string, env: Env): unknown {
	const roots = [env.NOGG_SESSION_NAME || env.NOGG_SPECIALIST_OF ? env.NOGG_SESSION_ROOT : undefined, checkoutRoot(cwd)];
	for (const root of roots) {
		if (!root) continue;
		try { return JSON.parse(readFileSync(join(root, ".nogging", "config.json"), "utf8")); } catch { /* next */ }
	}
	return undefined;
}

export type GitState = { commit: string; worktree_state: string };
const GIT_MAX_BUFFER = 64 * 1024 * 1024;
const UNTRACKED_LIMIT_BYTES = 256 * 1024 * 1024;
const UNTRACKED_LIMIT_FILES = 10_000;

/** The commit and a SHA-256 of the worktree state at `cwd`: HEAD, the binary diff
 * of every tracked change against it, and each untracked, unignored file's path
 * and content. Read-only (no index lock, no object written); a state it cannot
 * read in its bounds is named, never guessed. */
export function gitState(cwd: string): GitState {
	const git = (...args: string[]) => spawnSync("git", ["-c", "core.quotepath=off", ...args], {
		cwd, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" }, maxBuffer: GIT_MAX_BUFFER, timeout: 10_000,
		stdio: ["ignore", "pipe", "ignore"],
	});
	const head = git("rev-parse", "--verify", "HEAD");
	if (head.status !== 0) {
		const inside = git("rev-parse", "--is-inside-work-tree");
		return inside.status === 0
			? { commit: "none (no commit yet)", worktree_state: "unknown: the repository has no commit" }
			: { commit: "none (not a Git worktree)", worktree_state: "unknown: not a Git worktree" };
	}
	const commit = head.stdout.toString().trim();
	const diff = git("diff", "--binary", "--no-color", "--no-ext-diff", "--no-textconv", "HEAD");
	const others = git("ls-files", "--others", "--exclude-standard", "-z");
	if (diff.status !== 0 || others.status !== 0) return { commit, worktree_state: "unknown: git could not read the changes in its bounds" };
	const hash = createHash("sha256");
	hash.update(`commit\0${commit}\0diff\0`);
	hash.update(diff.stdout);
	hash.update("\0untracked\0");
	const paths = others.stdout.toString().split("\0").filter(Boolean).sort();
	if (paths.length > UNTRACKED_LIMIT_FILES) return { commit, worktree_state: `unknown: more than ${UNTRACKED_LIMIT_FILES} untracked files` };
	let total = 0;
	for (const path of paths) {
		let data: Buffer;
		try {
			const full = join(cwd, path);
			const size = statSync(full).size;
			total += size;
			if (total > UNTRACKED_LIMIT_BYTES) return { commit, worktree_state: "unknown: the untracked files exceed 256 MiB" };
			data = readFileSync(full);
		} catch {
			data = Buffer.from("\0unreadable\0");
		}
		hash.update(`${path}\0`);
		hash.update(createHash("sha256").update(data).digest("hex"));
		hash.update("\0");
	}
	return { commit, worktree_state: `sha256:${hash.digest("hex")}` };
}
