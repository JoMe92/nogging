/**
 * Nogging command-floor, authority and openspec/ write-boundary guard for Pi.
 *
 * Pi ships no native sandbox or execution-policy mechanism (unlike Codex's
 * execpolicy directory or Claude's PreToolUse hook), so this project-local
 * extension IS the floor for a Pi-supervised Nogging session: it
 * intercepts every `tool_call` event and denies a shell command matching
 * the Nogging command-floor patterns, or a write/edit under `openspec/`
 * while the write boundary is closed. Under restricted authority (or a
 * supervised session without one) it also denies the Bash denies of
 * `.nogging/launch-profiles/restricted.json` (and other spellings of the same
 * acts) and MCP tools, and in a read-only session every tool but read, grep,
 * find and ls. These are guard rules on
 * Pi's tools, not an operating-system boundary. Supervised launches load this
 * extension from a launch snapshot; project discovery in standalone Pi
 * requires run approval.
 *
 * Deliberately over-inclusive on the shell-command matching: a false
 * positive just makes an operator explain themselves; a false negative is
 * an actual safety gap. None of these patterns attempt full shell parsing.
 */
import { dirname, resolve, sep } from "node:path";
import { hostname } from "node:os";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

function hasShortFlagChar(cmd: string, ch: string): boolean {
	// Matches a short-option token containing `ch`, e.g. -rf, -fr, -Rf, -f.
	return new RegExp(`(^|\\s)-[a-zA-Z]*${ch}[a-zA-Z]*(\\s|$)`, "i").test(cmd);
}

export function isRmForceRecursive(cmd: string): boolean {
	if (!/\brm\b/.test(cmd)) return false;
	const recursive = hasShortFlagChar(cmd, "r") || /--recursive\b/.test(cmd);
	const force = hasShortFlagChar(cmd, "f") || /--force\b/.test(cmd);
	return recursive && force;
}

export function isGitPushForce(cmd: string): boolean {
	if (!/\bgit\b/.test(cmd) || !/\bpush\b/.test(cmd)) return false;
	return /--force(-with-lease)?\b/.test(cmd) || hasShortFlagChar(cmd, "f");
}

export function isGitCleanForce(cmd: string): boolean {
	if (!/\bgit\s+clean\b/.test(cmd)) return false;
	// git clean with no force flag refuses to do anything (dry-run by
	// default), so any WORKING invocation necessarily includes -f/--force
	// somewhere in its flags — matching the force flag alone is sufficient,
	// no need to special-case -fdx vs -fd vs -xfd.
	return hasShortFlagChar(cmd, "f") || /--force\b/.test(cmd);
}

const FLOOR_PATTERNS: Array<{ name: string; test: (cmd: string) => boolean }> = [
	{ name: "sudo", test: (c) => /\bsudo\b/.test(c) },
	{ name: "rm -rf/-fr", test: isRmForceRecursive },
	{ name: "dd", test: (c) => /\bdd\b/.test(c) },
	{ name: "mkfs", test: (c) => /\bmkfs(\.\w+)?\b/.test(c) },
	{ name: "shutdown", test: (c) => /\bshutdown\b/.test(c) },
	{ name: "reboot", test: (c) => /\breboot\b/.test(c) },
	{ name: "fork bomb", test: (c) => /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/.test(c) },
	{ name: "systemctl", test: (c) => /\bsystemctl\b/.test(c) },
	{ name: "chown", test: (c) => /\bchown\b/.test(c) },
	{ name: "curl", test: (c) => /\bcurl\b/.test(c) },
	{ name: "wget", test: (c) => /\bwget\b/.test(c) },
	{ name: "git push --force", test: isGitPushForce },
	{ name: "git reset --hard", test: (c) => /\bgit\b/.test(c) && /\breset\b/.test(c) && /--hard\b/.test(c) },
	{ name: "git clean -f", test: isGitCleanForce },
	{ name: "git filter-branch", test: (c) => /\bgit\s+filter-branch\b/.test(c) },
];

// What to do instead, per floor rule, so a refusal always names an allowed way forward.
const FLOOR_ADVICE: Record<string, string> = {
	"rm -rf/-fr": "use `rm -r <path>` on a directory you created, or `./scripts/nogg worktree cleanup`",
	"git push --force": "use a plain `git push` on your own feature branch; never rewrite shared history",
	"git reset --hard": "use `git restore <path>` for a file, or `git switch -c <branch>` to set work aside",
	"git clean -f": "list with `git clean -n`, then `rm <file>` for files you created",
	"git filter-branch": "signal blocked; a history rewrite is operator work",
	curl: "use `git fetch` or `bd` where your authority allows; otherwise signal blocked",
	wget: "use `git fetch` or `bd` where your authority allows; otherwise signal blocked",
};
const FLOOR_ADVICE_DEFAULT =
	"run the work as your own user inside your worktree; if it truly needs the host, signal blocked naming what is needed";

export function floorRefusal(hit: string): string {
	return `Nogging command floor refuses "${hit}"; allowed instead: ${FLOOR_ADVICE[hit] ?? FLOOR_ADVICE_DEFAULT}`;
}

export function matchesFloor(command: string): string | undefined {
	return FLOOR_PATTERNS.find((p) => p.test(command))?.name;
}

// --- Authority (pi-harness-parity Decision 2) --------------------------------
// The launcher exports NOGG_SESSION_AUTHORITY and NOGG_SESSION_READ_ONLY. A
// supervised session (NOGG_SESSION_NAME set) without a known authority fails
// closed to `restricted`; standalone Pi keeps the floor and the write boundary.
type Env = Record<string, string | undefined>;
export type Authority = "restricted" | "trusted" | "standalone";

export function sessionAuthority(env: Env = process.env): Authority {
	const value = env.NOGG_SESSION_AUTHORITY;
	if (value === "trusted") return "trusted";
	if (value === "restricted" || env.NOGG_SESSION_NAME || value) return "restricted";
	return "standalone";
}

export function readOnlySession(env: Env = process.env): boolean {
	return env.NOGG_SESSION_READ_ONLY === "1";
}

const COMMIT_LOCALLY =
	'commit locally and signal done with `./scripts/nogg session signal done "branch <name> committed, not pushed"`; the operator or the Orchestration Agent pushes';
const BEADS_LOCALLY =
	"keep Beads changes local (`bd update`, `bd close` reach the local server); a trusted session or the operator syncs the remote";

// The Bash denies of .nogging/launch-profiles/restricted.json, one rule per
// entry, plus other spellings of the same acts (a push without `git push`, a
// pull request through `nogg pr open`). scripts/floor-parity.test.sh reads
// restricted.json and proves the guard refuses each entry, so the lists
// cannot drift. `test` replaces the subcommand words when a rule needs more.
type Rule = { name: string; words: string[]; flag?: RegExp; test?: (words: string[], at: number) => boolean; advice: string };
const RESTRICTED_RULES: Rule[] = [
	{ name: "git push", words: ["git", "push"], advice: COMMIT_LOCALLY },
	{ name: "git push", words: ["git", "send-pack"], advice: COMMIT_LOCALLY },
	{ name: "git push", words: ["git", "subtree", "push"], advice: COMMIT_LOCALLY },
	{ name: "git -c alias", words: ["git"], test: (words, at) => gitCommandLineAlias(words, at), advice: "run the Git subcommand by its own name; a command-line alias or --config-env could name any command" },
	{ name: "git remote", words: ["git", "remote"], advice: "work with the remotes as configured; if the task needs a remote change, signal blocked naming it" },
	{ name: "git config", words: ["git", "config"], advice: "pass a one-off value with `git -c <key>=<value> <command>`; a configuration change is operator work" },
	{ name: "bd sync", words: ["bd", "sync"], advice: BEADS_LOCALLY },
	{ name: "bd dolt push", words: ["bd", "dolt", "push"], advice: BEADS_LOCALLY },
	{ name: "bd dolt pull", words: ["bd", "dolt", "pull"], advice: BEADS_LOCALLY },
	{ name: "bd dolt clone", words: ["bd", "dolt", "clone"], advice: BEADS_LOCALLY },
	{ name: "dolt push", words: ["dolt", "push"], advice: BEADS_LOCALLY },
	{ name: "dolt pull", words: ["dolt", "pull"], advice: BEADS_LOCALLY },
	{ name: "dolt remote", words: ["dolt", "remote"], advice: BEADS_LOCALLY },
	{ name: "gh", words: ["gh"], advice: `open no pull request; ${COMMIT_LOCALLY}` },
	{ name: "nogg pr open", words: ["nogg", "pr", "open"], advice: `open no pull request; ${COMMIT_LOCALLY}` },
	{ name: "chmod -R", words: ["chmod"], flag: /^(-[a-zA-Z]*R[a-zA-Z]*|--recursive)$/, advice: "change modes file by file, without -R, on files you created" },
	{ name: "systemctl", words: ["systemctl"], advice: FLOOR_ADVICE_DEFAULT },
	{ name: "chown", words: ["chown"], advice: FLOOR_ADVICE_DEFAULT },
	{ name: "curl", words: ["curl"], advice: FLOOR_ADVICE.curl },
	{ name: "wget", words: ["wget"], advice: FLOOR_ADVICE.wget },
];

// Words that run the command after them: a match is searched at every later
// position, because their own option values cannot be told from a program.
const WRAPPERS = new Set(["env", "command", "builtin", "exec", "nohup", "time", "nice", "ionice", "timeout",
	"stdbuf", "xargs", "setsid", "flock", "watch", "doas", "sudo", "eval", "then", "do", "else", "elif", "if",
	"while", "until", "!", "{", "coproc", "script", "unbuffer", "strace", "ltrace", "parallel", "npx", "uvx",
	"bunx", "pnpm", "yarn", "busybox", "chrt", "taskset", "unshare", "nsenter", "systemd-run", "ssh", "chroot",
	"valgrind", "source", ".", "sh", "bash", "zsh", "dash", "ksh", "fish"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);
// Wrappers that take the command as one string (`script -c 'git push'`, `watch 'gh pr list'`, `env -S`).
const STRING_RUNNERS = new Set(["script", "watch", "flock", "parallel", "su", "runuser", "ssh", "env"]);
// Programs that run what they read: a shell, `source` and `.`.
const CODE_READERS = new Set([...SHELLS, "source", "."]);
// Interpreters whose inline code may start a command from a string literal.
const INTERPRETERS = /^(python[0-9.]*|perl|ruby|node|nodejs|php|deno|bun|lua)$/;
// `find ... -exec <command>`, `function f { ...`: a command position anywhere in the words.
const EXEC_OPTIONS = new Set(["-exec", "-execdir", "-ok", "-okdir", "{"]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
// Git's global options that take the next word as their value.
const GIT_VALUE_OPTIONS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env"]);
const MAX_DEPTH = 6;

function program(word: string): string {
	return word.slice(word.lastIndexOf("/") + 1);
}

// The text of `$( ... )` from `start` (just after the `$(`) and the index after its `)`.
function substitution(text: string, start: number): [string, number] {
	let depth = 1, quote = "";
	for (let j = start; j < text.length; j++) {
		const c = text[j];
		if (quote) {
			if (c === "\\" && quote === '"') j++;
			else if (c === quote) quote = "";
		} else if (c === "\\") j++;
		else if (c === "'" || c === '"') quote = c;
		else if (c === "(") depth++;
		else if (c === ")" && --depth === 0) return [text.slice(start, j), j + 1];
	}
	return [text.slice(start), text.length];
}

// The text of a backquoted command from `start` (just after the backquote) and the index after it.
function backquoted(text: string, start: number): [string, number] {
	let j = start;
	while (j < text.length && text[j] !== "`") j += text[j] === "\\" ? 2 : 1;
	return [text.slice(start, j), j + 1];
}

// Every `$( ... )` and backquoted command inside text that is otherwise data.
function substitutionsIn(text: string): string[] {
	const out: string[] = [];
	for (let i = 0; i < text.length; i++) {
		if (text[i] === "\\") i++;
		else if (text[i] === "$" && text[i + 1] === "(") { const [inner, next] = substitution(text, i + 2); out.push(inner); i = next - 1; }
		else if (text[i] === "`") { const [inner, next] = backquoted(text, i + 1); out.push(inner); i = next - 1; }
	}
	return out;
}

type Command = { words: string[]; feeds: string[] };

// Split shell text into simple commands of literal words. Quoted text stays one
// word; `$( )`, backquotes and process substitutions are parsed as commands of
// their own; redirections are dropped, while a here-string or heredoc body is
// kept as what the command reads. Not a full shell parser: deliberately
// over-inclusive where it cannot tell.
function lexCommands(text: string, nested: (inner: string) => void): Command[] {
	const commands: Command[] = [];
	let cmd: Command = { words: [], feeds: [] };
	let word = "", inWord = false, quoted = false;
	let target: "" | "drop" | "herestring" | "heredoc" = "", strip = false;
	const heredocs: Array<{ delim: string; quoted: boolean; strip: boolean; cmd: Command }> = [];
	const endWord = () => {
		if (inWord) {
			if (target === "herestring") cmd.feeds.push(word);
			else if (target === "heredoc") heredocs.push({ delim: word, quoted, strip, cmd });
			else if (target !== "drop") cmd.words.push(word);
			target = "";
		}
		word = ""; inWord = false; quoted = false;
	};
	const endCommand = () => {
		endWord();
		if (cmd.words.length || cmd.feeds.length) commands.push(cmd);
		cmd = { words: [], feeds: [] };
	};
	let i = 0;
	while (i < text.length) {
		const c = text[i], rest = text.slice(i, i + 4);
		if (c === "\\") {
			if (text[i + 1] !== "\n") { word += text[i + 1] ?? ""; inWord = true; }
			i += 2;
		} else if (c === "'" || (c === "$" && text[i + 1] === "'")) {
			const start = c === "$" ? i + 2 : i + 1;
			const end = text.indexOf("'", start);
			const body = text.slice(start, end < 0 ? text.length : end);
			word += c === "$" && body.includes("\\") ? "$'...'" : body;
			inWord = quoted = true;
			i = end < 0 ? text.length : end + 1;
		} else if (c === '"') {
			let j = i + 1;
			while (j < text.length && text[j] !== '"') {
				if (text[j] === "\\") { word += text[j + 1] ?? ""; j += 2; }
				else if (text[j] === "$" && text[j + 1] === "(") { const [inner, next] = substitution(text, j + 2); nested(inner); word += "$(...)"; j = next; }
				else if (text[j] === "`") { const [inner, next] = backquoted(text, j + 1); nested(inner); word += "$(...)"; j = next; }
				else word += text[j++];
			}
			inWord = quoted = true;
			i = j + 1;
		} else if ((c === "$" || c === "<" || c === ">") && text[i + 1] === "(") {
			const [inner, next] = substitution(text, i + 2);
			nested(inner);
			if (c === "$") { word += "$(...)"; inWord = true; }
			else cmd.feeds.push(inner);   // `source <(...)` runs what it prints
			i = next;
		} else if (c === "`") {
			const [inner, next] = backquoted(text, i + 1);
			nested(inner);
			word += "$(...)";
			inWord = true;
			i = next;
		} else if (c === "#" && !inWord) {
			const nl = text.indexOf("\n", i);
			i = nl < 0 ? text.length : nl;
		} else if (/^(<<<|<<-|<<|&>>|&>|>>|>&|<&|<>|>\||>|<)/.test(rest)) {
			const op = /^(<<<|<<-|<<|&>>|&>|>>|>&|<&|<>|>\||>|<)/.exec(rest)![1];
			if (inWord && /^\d+$/.test(word)) { word = ""; inWord = false; }   // the descriptor number
			endWord();
			target = op === "<<<" ? "herestring" : op.startsWith("<<") ? "heredoc" : "drop";
			strip = op === "<<-";
			i += op.length;
		} else if (/^(\|\||&&|\|&|[;&|\n()])/.test(rest)) {
			const sep = /^(\|\||&&|\|&|[;&|\n()])/.exec(rest)![1];
			endCommand();
			i += sep.length;
			if (sep === "\n" && heredocs.length) {
				for (const h of heredocs.splice(0)) {
					const lines: string[] = [];
					while (i < text.length) {
						const nl = text.indexOf("\n", i);
						const line = text.slice(i, nl < 0 ? text.length : nl);
						i = nl < 0 ? text.length : nl + 1;
						if ((h.strip ? line.replace(/^\t+/, "") : line) === h.delim) break;
						lines.push(line);
					}
					h.cmd.feeds.push(lines.join("\n"));
					if (!h.quoted) substitutionsIn(lines.join("\n")).forEach(nested);
				}
			}
		} else if (c === " " || c === "\t") {
			endWord();
			i++;
		} else {
			word += c;
			inWord = true;
			i++;
		}
	}
	endCommand();
	return commands;
}

// Where a program may start: after leading assignments, anywhere after a
// wrapper at a command position, after `nogg run-quiet`, or after an
// `-exec`-style option.
function commandPositions(words: string[]): number[] {
	let first = 0;
	while (first < words.length && ASSIGNMENT.test(words[first])) first++;
	const out: number[] = [];
	let scanning = false;
	for (let i = first; i < words.length; i++) {
		const position = i === first || scanning;
		if (position) out.push(i);
		const name = program(words[i]);
		// `command -v gh` only looks the program up.
		const lookup = name === "command" && /^-[vV]$/.test(words[i + 1] ?? "");
		if ((position && !lookup && (WRAPPERS.has(name) || (name === "nogg" && words[i + 1] === "run-quiet")))
			|| EXEC_OPTIONS.has(words[i])) scanning = true;
	}
	return out;
}

/** The words of each simple command in `command`, including those of the text a
 * shell (`-c`, a here-string, a heredoc, a pipe into it) or `eval` runs. */
export function shellCommands(command: string, depth = 0): string[][] {
	const out: string[][] = [];
	if (typeof command !== "string" || depth > MAX_DEPTH) return out;
	const nested = (inner: string) => out.push(...shellCommands(inner, depth + 1));
	// Text whose output or words may run as code: the text itself, and each of
	// its commands' arguments read as a command (`echo git push | bash`).
	const code = (inner: string) => {
		nested(inner);
		for (const { words } of lexCommands(inner, () => undefined)) nested(words.slice(1).join(" "));
	};
	const commands = lexCommands(command, nested);
	let stdinShell = false;
	for (const { words, feeds } of commands) {
		out.push(words);
		let stringRunner = false;
		for (const at of commandPositions(words)) {
			const name = program(words[at]);
			if (stringRunner && /\s/.test(words[at])) nested(words[at]);
			if (STRING_RUNNERS.has(name)) stringRunner = true;
			if (name === "eval") nested(words.slice(at + 1).join(" "));
			if (name === "alias") for (const w of words.slice(at + 1)) nested(w.slice(w.indexOf("=") + 1));
			// Inline interpreter code: each string literal may be a command line.
			if (INTERPRETERS.test(name)) {
				for (const w of words.slice(at + 1)) for (const m of w.matchAll(/(["'`])((?:\\.|(?!\1).)*)\1/g)) nested(m[2]);
			}
			if (!CODE_READERS.has(name)) continue;
			feeds.forEach(code);
			if (!SHELLS.has(name)) continue;
			const flag = words.findIndex((w, j) => j > at && /^-[A-Za-z]*c[A-Za-z]*$/.test(w));
			if (flag > 0 && flag + 1 < words.length) nested(words[flag + 1]);
			else if (words.slice(at + 1).every((w) => w.startsWith("-")) || words.includes("-s")) stdinShell = true;
		}
	}
	// `echo 'git push' | bash`: a shell reading its input runs any text in the command.
	if (stdinShell) {
		for (const { words, feeds } of commands) {
			words.filter((w) => /\s/.test(w)).forEach(nested);
			nested(words.slice(1).join(" "));
			feeds.forEach(code);
		}
	}
	return out;
}

// The words that may be the subcommand at `from`. For Git, its global options
// and their values are skipped exactly. For other programs: the first
// non-option word, and the one after it when an option without `=` may have
// taken it as a value.
function subcommandCandidates(words: string[], from: number, name: string): number[] {
	if (name === "git") {
		let i = from;
		while (i < words.length && words[i].startsWith("-")) i += GIT_VALUE_OPTIONS.has(words[i]) ? 2 : 1;
		return i < words.length ? [i] : [];
	}
	const out: number[] = [];
	let maybeValue = false;
	for (let i = from; i < words.length; i++) {
		if (words[i].startsWith("-")) { maybeValue = !words[i].includes("="); continue; }
		out.push(i);
		if (!maybeValue) break;
		maybeValue = false;
	}
	return out;
}

// `git -c alias.<x>=...` or `--config-env`, before the subcommand.
function gitCommandLineAlias(words: string[], at: number): boolean {
	for (let i = at + 1; i < words.length && words[i].startsWith("-"); i += GIT_VALUE_OPTIONS.has(words[i]) ? 2 : 1) {
		if (/^-calias\./i.test(words[i]) || words[i].startsWith("--config-env")) return true;
		if (words[i] === "-c" && /^alias\./i.test(words[i + 1] ?? "")) return true;
	}
	return false;
}

// A word holding an expansion (`$g`, `$(echo push)`) cannot be read here, so it
// may stand for any program or subcommand.
function unreadable(word: string): boolean {
	return word.includes("$");
}

function ruleMatches(words: string[], at: number, rule: Rule): boolean {
	const name = program(words[at]);
	if (name !== rule.words[0] && !(unreadable(words[at]) && rule.words.length > 1 && !rule.test)) return false;
	if (rule.test) return rule.test(words, at);
	if (rule.flag && !words.slice(at + 1).some((w) => rule.flag!.test(w))) return false;
	const rest = (from: number, depth: number): boolean => depth === rule.words.length
		|| subcommandCandidates(words, from, depth === 1 ? name : "")
			.some((i) => (words[i] === rule.words[depth] || unreadable(words[i])) && rest(i + 1, depth + 1));
	return rest(at + 1, 1);
}

/** The restricted.json Bash deny a command meets at a command position, else undefined. */
export function matchesRestricted(command: string): string | undefined {
	if (typeof command !== "string") return undefined;
	// Dolt's SQL procedures sync a remote too (`bd sql "call dolt_push(...)"`).
	const sql = /\bdolt_(push|pull|clone|remote)\s*\(/i.exec(command);
	if (sql) return { push: "dolt push", pull: "dolt pull", clone: "bd dolt clone", remote: "dolt remote" }[sql[1].toLowerCase()];
	for (const words of shellCommands(command)) {
		for (const at of commandPositions(words)) {
			const rule = RESTRICTED_RULES.find((r) => ruleMatches(words, at, r));
			if (rule) return rule.name;
		}
	}
	return undefined;
}

export function restrictedRefusal(hit: string): string {
	const advice = RESTRICTED_RULES.find((r) => r.name === hit)?.advice ?? FLOOR_ADVICE_DEFAULT;
	return `Nogging restricted authority refuses "${hit}"; allowed instead: ${advice}`;
}

/** Why a shell command is refused in this session: the floor always, the restricted denies under restricted authority. */
export function shellRefusal(command: string, env: Env = process.env): string | undefined {
	const floor = matchesFloor(command);
	if (floor) return floorRefusal(floor);
	if (sessionAuthority(env) !== "restricted") return undefined;
	const hit = matchesRestricted(command);
	return hit ? restrictedRefusal(hit) : undefined;
}

const MCP_RESOURCE_TOOLS = new Set(["list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource"]);

/** A tool this session may not call at all: bash, write and edit when read-only; MCP tools when restricted or read-only. */
const READ_ONLY_TOOLS = new Set(["read", "grep", "find", "ls"]);

export function toolRefusal(toolName: string, env: Env = process.env): string | undefined {
	const readOnly = readOnlySession(env);
	// An allowlist: a tool registered by an extension is refused too.
	if (readOnly && !READ_ONLY_TOOLS.has(toolName)) {
		return `Nogging read-only session refuses the ${toolName} tool; allowed instead: read, grep, find and ls, and report what you found in your reply`;
	}
	if ((readOnly || sessionAuthority(env) === "restricted")
		&& (toolName.startsWith("mcp__") || MCP_RESOURCE_TOOLS.has(toolName))) {
		return "Nogging restricted authority refuses MCP tools; allowed instead: the built-in tools, or ask the operator for a trusted session";
	}
	return undefined;
}

// A supervised session loads this file from its launch snapshot, so the CLI
// helper comes from the checkout that launched it (NOGG_SESSION_ROOT).
function helperPath(): string {
	const root = process.env.NOGG_SESSION_NAME ? process.env.NOGG_SESSION_ROOT : undefined;
	if (root && existsSync(resolve(root, "scripts/nogg"))) return resolve(root, "scripts/nogg");
	return resolve(dirname(fileURLToPath(import.meta.url)), "../../scripts/nogg");
}

function repositoryState(cwd: string) {
	const helper = helperPath();
	const env = { ...process.env };
	delete env.NOGGING_ROOT;
	return JSON.parse(execFileSync("python3", [helper, "repo-state", "--cwd", cwd],
		{ encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"], timeout: 5000 }));
}

function physicalPath(path: string): string {
	try { return realpathSync(path); }
	catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		const parent = dirname(path);
		if (parent === path) throw error;
		return resolve(physicalPath(parent), path.slice(parent.length + 1));
	}
}

export function isUnderOpenspec(inputPath: string, cwd: string): boolean {
	try {
		const state = repositoryState(cwd);
		const target = physicalPath(resolve(cwd, inputPath));
		if (!Array.isArray(state.checkout_roots) || !state.checkout_roots.length) throw new Error("missing checkout roots");
		return state.checkout_roots.some((root: string) => {
			if (typeof root !== "string") throw new Error("invalid repository root");
			const spec = physicalPath(resolve(root, "openspec"));
			return target === spec || target.startsWith(spec + sep);
		});
	} catch {
		// Unknown layout or unreadable path cannot establish safe write scope.
		return true;
	}
}

export function openspecBoundaryOpen(cwd: string, role = process.env.NOGG_SESSION_ROLE ?? "execution"): boolean {
	// Reuse the CLI's canonical Git/worktree resolver. An absent local locks
	// directory must never hide a closed boundary in the main checkout.
	if (role !== "planning") return false;
	try {
		const state = repositoryState(cwd);
		if (typeof state.locks_dir !== "string" || typeof state.config_path !== "string") return false;
		for (const sentinel of new Set([resolve(state.locks_dir, "openspec.readonly"),
			resolve(cwd, ".nogging/locks/openspec.readonly")])) {
			try {
				lstatSync(sentinel);
				return false;
			} catch (error) {
				if (!error || typeof error !== "object" || !("code" in error) || error.code !== "ENOENT") return false;
			}
		}
		const config = JSON.parse(readFileSync(state.config_path, "utf8"));
		if (!config || typeof config !== "object" || Array.isArray(config)) return false;
		const ttl = config.planning_lock_ttl_seconds === undefined ? 7200 : config.planning_lock_ttl_seconds;
		if (typeof ttl !== "number" || !Number.isFinite(ttl) || ttl <= 0) return false;
		const lock = JSON.parse(readFileSync(resolve(state.locks_dir, "planning.lock"), "utf8"));
		if (!lock || typeof lock !== "object" || Array.isArray(lock)
			|| !Number.isInteger(lock.pid) || lock.pid <= 0
			|| typeof lock.host !== "string" || !lock.host.trim()
			|| typeof lock.created_at !== "string"
			|| !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(lock.created_at)) return false;
		if (lock.session_name !== undefined) {
			if (lock.session_name !== process.env.NOGG_SESSION_NAME
				|| lock.session_root !== resolve(process.env.NOGG_SESSION_ROOT ?? state.main_checkout)
				|| typeof lock.pid_start !== "string") return false;
			const sessionConfig = JSON.parse(readFileSync(resolve(lock.session_root, ".nogging/config.json"), "utf8"));
			const session = JSON.parse(readFileSync(resolve(lock.session_root,
				sessionConfig.session_state_dir ?? ".nogging/state/sessions", lock.session_name + ".json"), "utf8"));
			if (lock.host !== hostname() || session.host !== lock.host
				|| session.name !== lock.session_name || session.role !== "planning"
				|| !["starting", "running", "idle"].includes(session.state)
				|| session.session_pid !== lock.pid || session.session_pid_start !== lock.pid_start
				|| resolve(session.working_dir) !== resolve(state.checkout_root)) return false;
			const stat = readFileSync(`/proc/${lock.pid}/stat`, "utf8");
			if (stat.slice(stat.lastIndexOf(")") + 2).trim().split(/\s+/)[19] !== lock.pid_start) return false;
		} else if (process.env.NOGG_SESSION_NAME) return false;
		const created = Date.parse(lock.created_at);
		const age = Date.now() - created;
		return Number.isFinite(created) && age >= 0 && age < ttl * 1000;
	} catch {
		return false;
	}
}

// The Console state directory (`.nogging/state/console/`) holds the Console secret,
// its login codes and its single-use grants; no agent may read or write it
// (console-tickets Decision 5). A file tool's path is resolved through links and
// refused when it lies in such a directory. A shell command is matched by its text,
// deliberately over-inclusively: `.nogging/state/console`, a glob right under
// `.nogging/state/` (`state/*/secret`, `state/cons*`), a bare `state/console`
// segment, and a bare `console/<secret|grants|login-codes|audit.jsonl|service.json>`
// (`cd .nogging/state && cat console/secret`). A command that merely mentions the
// path, such as a search for it, is refused too; that is the accepted cost.
const CONSOLE_STATE_TEXT = /\.nogging[\\/]+state[\\/]+(console(?![\w.-])|[^\s\\/]*[*?[{])|(^|[\s"'`=:(\\/])(\.\/)?state[\\/]+console(?![\w.-])|(^|[\s"'`=:(])(\.\/)?console[\\/]+(secret|grants|login-codes|audit\.jsonl|service\.json)(?![\w.-])/;
const CONSOLE_STATE_SEGMENTS = [".nogging", "state", "console"];
// Tool input keys that name a file or directory; content keys are never scanned.
const PATH_KEYS = new Set(["path", "file_path", "filePath", "paths", "glob", "dir", "directory", "cwd"]);
const CONSOLE_STATE_REASON = "the Console state directory (.nogging/state/console) is closed to agents (Nogging guard)";

export function namesConsoleState(text: string): boolean {
	return typeof text === "string" && CONSOLE_STATE_TEXT.test(text);
}

export function pathInConsoleState(inputPath: string, cwd: string): boolean {
	if (typeof inputPath !== "string") return false;
	try {
		const parts = physicalPath(resolve(cwd, inputPath)).split(sep);
		return parts.some((_, i) => CONSOLE_STATE_SEGMENTS.every((segment, j) => parts[i + j] === segment));
	} catch {
		// A path that cannot be resolved cannot be shown to lie outside the directory.
		return true;
	}
}

/** True when a tool call names the Console state: a shell command by its text, any other tool by its path inputs. */
export function touchesConsoleState(toolName: string, input: Record<string, unknown>, cwd: string): boolean {
	if (!input || typeof input !== "object") return false;
	if (toolName === "bash") return namesConsoleState(input.command as string);
	const values: unknown[] = [];
	for (const [key, value] of Object.entries(input)) {
		if (PATH_KEYS.has(key)) values.push(...(Array.isArray(value) ? value : [value]));
		else if (key === "pattern" && toolName === "find" && namesConsoleState(value as string)) return true;
	}
	return values.some((value) => typeof value === "string" && value !== "" && pathInConsoleState(value, cwd));
}

export default function (pi: ExtensionAPI) {
	pi.on("tool_call", async (event, ctx) => {
		if (touchesConsoleState(event.toolName, event.input as Record<string, unknown>, ctx.cwd)) {
			if (ctx.hasUI) ctx.ui.notify("Nogging guard blocked a call that names the Console state", "warning");
			return { block: true, reason: CONSOLE_STATE_REASON };
		}
		const refused = toolRefusal(event.toolName);
		if (refused) {
			if (ctx.hasUI) ctx.ui.notify(`Nogging guard blocked the ${event.toolName} tool`, "warning");
			return { block: true, reason: refused };
		}
		if (event.toolName === "bash") {
			const command = event.input.command as string;
			const reason = shellRefusal(command);
			if (reason) {
				const hit = matchesFloor(command);
				if (ctx.hasUI) ctx.ui.notify(hit ? `Nogging floor blocked: ${hit}`
					: `Nogging restricted authority blocked: ${matchesRestricted(command)}`, "warning");
				return { block: true, reason };
			}
			return undefined;
		}
		if (event.toolName === "write" || event.toolName === "edit") {
			const path = event.input.path as string;
			let allowed = openspecBoundaryOpen(ctx.cwd);
			if (allowed && process.env.NOGG_SESSION_NAME) {
				try {
					const state = repositoryState(ctx.cwd);
					const target = physicalPath(resolve(ctx.cwd, path));
					const own = physicalPath(resolve(state.checkout_root, "openspec"));
					allowed = target === own || target.startsWith(own + sep);
				} catch { allowed = false; }
			}
			if (isUnderOpenspec(path, ctx.cwd) && !allowed) {
				if (ctx.hasUI) ctx.ui.notify(`Blocked ${event.toolName} under openspec/: ${path}`, "warning");
				return { block: true, reason: "Nogging write boundary: openspec/ is read-only outside a planning session; allowed instead: record a discovery note on your Bead" };
			}
			return undefined;
		}
		return undefined;
	});
}
