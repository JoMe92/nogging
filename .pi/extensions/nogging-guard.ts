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
 * find and ls. In a specialist (`specialist:` role) it also denies commits,
 * Beads changes, inline code, scripts the specialist could have written,
 * another agent runtime and writes under `.git/`. These are guard rules on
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
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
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

const GIT_BY_NAME =
	"run a local Git subcommand by its own name (status, diff, log, add, commit, ...); an alias, an extension or configuration passed on the command line or in GIT_CONFIG_* could name any command";
const INLINE_ADVICE =
	"use the shell tools directly, or a script file in your worktree that the diff shows; inline interpreter code (-c, -e, stdin, awk system()) is refused under restricted authority because the guard cannot read the commands it builds";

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
	{ name: "git push", words: ["git", "http-push"], advice: COMMIT_LOCALLY },
	{ name: "git -c alias", words: ["git"], test: (words, at) => gitCommandLineAlias(words, at), advice: GIT_BY_NAME },
	{ name: "git -c", words: ["git"], test: (words, at) => gitUnsafeSetting(words, at), advice: "pass only identity or output settings with `git -c` (user.name, color.*, ...); a setting that names a command is refused under restricted authority" },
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
	// Checked after the named rules, so a known act keeps its own refusal.
	{ name: "git outside its local subcommands", words: ["git"], test: (words, at) => gitUnlistedSubcommand(words, at), advice: GIT_BY_NAME },
	{ name: "inline interpreter code", words: [], test: (words, at) => inlineCode(words, at), advice: INLINE_ADVICE },
];
// What a refusal of a command the guard cannot read says.
const SPECIAL_ADVICE: Record<string, string> = {
	"an expanded command name": "write the program's name literally (`git`, `./scripts/nogg`) so the guard can read it",
	"GIT_CONFIG_* environment": GIT_BY_NAME,
};

// Words that run the command after them: a match is searched at every later
// position, because their own option values cannot be told from a program.
const WRAPPERS = new Set(["env", "command", "builtin", "exec", "nohup", "time", "nice", "ionice", "timeout",
	"stdbuf", "xargs", "setsid", "flock", "watch", "doas", "sudo", "eval", "then", "do", "else", "elif", "if",
	"while", "until", "!", "{", "coproc", "script", "unbuffer", "strace", "ltrace", "parallel", "npx", "uvx",
	"bunx", "npm", "pnpm", "yarn", "busybox", "chrt", "taskset", "unshare", "nsenter", "systemd-run", "ssh", "chroot",
	"valgrind", "source", ".", "sh", "bash", "zsh", "dash", "ksh", "fish"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);
// Wrappers that take the command as one string (`script -c 'git push'`, `watch 'gh pr list'`, `env -S`).
const STRING_RUNNERS = new Set(["script", "watch", "flock", "parallel", "su", "runuser", "ssh", "env"]);
// Programs that run what they read: a shell, `source` and `.`.
const CODE_READERS = new Set([...SHELLS, "source", "."]);
// Interpreters and the options that hand them inline code.
const INLINE_FLAGS: Array<[RegExp, RegExp]> = [
	[/^(python|pypy)[0-9.]*$/, /^-[A-Za-z]*c[A-Za-z]*$/],
	[/^(node|nodejs|bun)$/, /^(-[A-Za-z]*[ep][A-Za-z]*|--(eval|print)(=.*)?)$/],
	[/^(perl|ruby)[0-9.]*$/, /^-[A-Za-z]*[eE][A-Za-z]*$/],
	[/^php[0-9.]*$/, /^-[A-Za-z]*r[A-Za-z]*$/],
	[/^(lua|luajit)[0-9.]*$/, /^-e$/],
	[/^(osascript|tclsh|Rscript)$/, /^-e$/],
	[/^make$/, /^(-E|--eval(=.*)?)$/],
];
// Interpreters that read a program from their input when given no script.
const STDIN_READERS = /^((python|pypy)[0-9.]*|node|nodejs|bun|deno|(perl|ruby|php|lua)[0-9.]*)$/;
const AWKS = /^(awk|gawk|mawk|nawk)$/;
// Variables whose value is a command a program runs (`GIT_SSH_COMMAND='gh ...' git fetch`).
const COMMAND_VARIABLES = /^(GIT_SSH|GIT_SSH_COMMAND|GIT_EXTERNAL_DIFF|GIT_PAGER|GIT_EDITOR|GIT_SEQUENCE_EDITOR|GIT_ASKPASS|GIT_PROXY_COMMAND|SSH_ASKPASS|PAGER|MANPAGER|EDITOR|VISUAL|BROWSER|LESSOPEN|LESSCLOSE|PROMPT_COMMAND|RSYNC_RSH|RSYNC_CONNECT_PROG)=/;
// Builtins whose arguments are assignments (`export GIT_CONFIG_COUNT=1`).
const DECLARERS = new Set(["export", "declare", "typeset", "readonly", "local", "env"]);
// Git's local subcommands a restricted session runs; anything else (an alias,
// an extension on PATH, a remote helper) could name any command.
const GIT_LOCAL = new Set(("add am annotate apply archive bisect blame branch bundle cat-file check-attr check-ignore "
	+ "check-mailmap check-ref-format checkout checkout-index cherry cherry-pick clean clone column commit commit-graph "
	+ "commit-tree count-objects describe diff diff-files diff-index diff-tree difftool fetch fmt-merge-msg for-each-ref "
	+ "format-patch fsck gc grep hash-object help init interpret-trailers log ls-files ls-remote ls-tree maintenance "
	+ "merge merge-base merge-file merge-tree mktag mktree mv name-rev notes pack-objects pack-refs patch-id prune pull "
	+ "range-diff read-tree rebase reflog replace rerere reset restore rev-list rev-parse revert rm shortlog show "
	+ "show-branch show-ref sparse-checkout stage stash status stripspace submodule switch symbolic-ref tag "
	+ "update-index update-ref var verify-commit verify-tag version whatchanged worktree write-tree").split(" "));
// Marks a word whose unquoted glob or brace expansion the guard cannot read.
const EXPANDS = "\u0001";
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

// `writes`: the targets of the command's output redirections (`> f`, `>> f`, `&> f`).
// `literal[k]` is true when every `$` of words[k] came from single quotes (sed's
// `'$p'`), so the shell expands none of them.
type Command = { words: string[]; feeds: string[]; writes?: string[]; literal?: boolean[] };

// The text of bash's `$'...'` quoting with its escapes decoded.
function ansiC(body: string): string {
	const simple: Record<string, string> = { a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "\\": "\\", "'": "'", '"': '"', "?": "?" };
	return body.replace(/\\(x[0-9A-Fa-f]{1,2}|u[0-9A-Fa-f]{1,4}|U[0-9A-Fa-f]{1,8}|[0-7]{1,3}|c.|.)/g, (all, esc: string) => {
		if (/^[xuU]/.test(esc)) return String.fromCodePoint(parseInt(esc.slice(1), 16));
		if (/^[0-7]/.test(esc)) return String.fromCharCode(parseInt(esc, 8));
		if (esc[0] === "c" && esc.length === 2) return String.fromCharCode(esc.charCodeAt(1) & 31);
		return simple[esc] ?? all;
	});
}

// Split shell text into simple commands of literal words. Quoted text stays one
// word; `$( )`, backquotes and process substitutions are parsed as commands of
// their own; redirections are dropped, while a here-string or heredoc body is
// kept as what the command reads. Not a full shell parser: deliberately
// over-inclusive where it cannot tell.
function lexCommands(text: string, nested: (inner: string) => void): Command[] {
	const commands: Command[] = [];
	let cmd: Command = { words: [], feeds: [], writes: [], literal: [] };
	let word = "", inWord = false, quoted = false, bare = "", expanding = false;
	let target: "" | "drop" | "write" | "herestring" | "heredoc" = "", strip = false;
	const heredocs: Array<{ delim: string; quoted: boolean; strip: boolean; cmd: Command }> = [];
	const endWord = () => {
		// `{a,b}`, `{1..3}`, `*`, `?` or `[...]` outside quotes: bash expands the word.
		if (inWord && /\{[^{}]*(,|\.\.)[^{}]*\}|[*?]|\[[^\]]+\]/.test(bare) && !ASSIGNMENT.test(word)) word = EXPANDS + word;
		if (inWord) {
			if (target === "herestring") cmd.feeds.push(word);
			else if (target === "heredoc") heredocs.push({ delim: word, quoted, strip, cmd });
			else if (target === "write") cmd.writes!.push(word);
			else if (target !== "drop") { cmd.words.push(word); cmd.literal!.push(!expanding); }
			target = "";
		}
		word = ""; inWord = false; quoted = false; bare = ""; expanding = false;
	};
	const endCommand = () => {
		endWord();
		if (cmd.words.length || cmd.feeds.length) commands.push(cmd);
		cmd = { words: [], feeds: [], writes: [], literal: [] };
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
			word += c === "$" ? ansiC(body) : body;
			inWord = quoted = true;
			i = end < 0 ? text.length : end + 1;
		} else if (c === '"') {
			let j = i + 1;
			while (j < text.length && text[j] !== '"') {
				if (text[j] === "\\") { word += text[j + 1] ?? ""; j += 2; }
				else if (text[j] === "$" && text[j + 1] === "(") { const [inner, next] = substitution(text, j + 2); nested(inner); word += "$(...)"; expanding = true; j = next; }
				else if (text[j] === "`") { const [inner, next] = backquoted(text, j + 1); nested(inner); word += "$(...)"; expanding = true; j = next; }
				else { if (text[j] === "$") expanding = true; word += text[j++]; }
			}
			inWord = quoted = true;
			i = j + 1;
		} else if ((c === "$" || c === "<" || c === ">") && text[i + 1] === "(") {
			const [inner, next] = substitution(text, i + 2);
			nested(inner);
			if (c === "$") { word += "$(...)"; inWord = true; expanding = true; }
			else cmd.feeds.push(inner);   // `source <(...)` runs what it prints
			i = next;
		} else if (c === "`") {
			const [inner, next] = backquoted(text, i + 1);
			nested(inner);
			word += "$(...)";
			inWord = true;
			expanding = true;
			i = next;
		} else if (c === "#" && !inWord) {
			const nl = text.indexOf("\n", i);
			i = nl < 0 ? text.length : nl;
		} else if (/^(<<<|<<-|<<|&>>|&>|>>|>&|<&|<>|>\||>|<)/.test(rest)) {
			const op = /^(<<<|<<-|<<|&>>|&>|>>|>&|<&|<>|>\||>|<)/.exec(rest)![1];
			if (inWord && /^\d+$/.test(word)) { word = ""; inWord = false; }   // the descriptor number
			endWord();
			target = op === "<<<" ? "herestring" : op.startsWith("<<") ? "heredoc"
				: /^(>|>>|&>|&>>|>\||<>)$/.test(op) ? "write" : "drop";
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
			if (c === "$") expanding = true;
			word += c;
			bare += c;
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
export function shellCommands(command: string): string[][] {
	return shellCommandsWithFeeds(command).map((c) => c.words);
}

function shellCommandsWithFeeds(command: string, depth = 0): Command[] {
	const out: Command[] = [];
	if (typeof command !== "string" || depth > MAX_DEPTH) return out;
	const nested = (inner: string) => out.push(...shellCommandsWithFeeds(inner, depth + 1));
	// Text whose output or words may run as code: the text itself, and each of
	// its commands' arguments read as a command (`echo git push | bash`).
	const code = (inner: string) => {
		nested(inner);
		for (const { words } of lexCommands(inner, () => undefined)) nested(words.slice(1).join(" "));
	};
	const commands = lexCommands(command, nested);
	let stdinShell = false;
	for (const { words, feeds, writes, literal } of commands) {
		out.push({ words, feeds, writes, literal });
		for (const w of words) if (COMMAND_VARIABLES.test(w)) nested(w.slice(w.indexOf("=") + 1));
		let stringRunner = false;
		for (const at of commandPositions(words)) {
			const name = program(words[at]);
			if (stringRunner && /\s/.test(words[at])) nested(words[at]);
			if (STRING_RUNNERS.has(name)) stringRunner = true;
			if (name === "eval") nested(words.slice(at + 1).join(" "));
			// `trap 'git push' EXIT`: the text runs when the signal comes.
			if (name === "trap") { const text = words.slice(at + 1).find((w) => !w.startsWith("-")); if (text) nested(text); }
			if (name === "alias") for (const w of words.slice(at + 1)) nested(w.slice(w.indexOf("=") + 1));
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

// The `-c <key>=<value>` settings before Git's subcommand, and whether a
// `--config-env` (a setting from the environment) is among them.
function gitSettings(words: string[], at: number): { keys: string[]; fromEnv: boolean } {
	const keys: string[] = [];
	let fromEnv = false;
	for (let i = at + 1; i < words.length && words[i].startsWith("-"); i += GIT_VALUE_OPTIONS.has(words[i]) ? 2 : 1) {
		if (words[i].startsWith("--config-env")) fromEnv = true;
		else if (words[i] === "-c") keys.push(words[i + 1] ?? "");
		else if (words[i].startsWith("-c")) keys.push(words[i].slice(2));
	}
	return { keys, fromEnv };
}

// `git -c alias.<x>=...` or `--config-env`, before the subcommand.
function gitCommandLineAlias(words: string[], at: number): boolean {
	const { keys, fromEnv } = gitSettings(words, at);
	return fromEnv || keys.some((k) => /^alias\./i.test(k));
}

// Settings that only shape output or identity; any other key may name a
// command Git runs (core.pager, core.sshCommand, diff.external, ...).
const GIT_SAFE_SETTING = /^(user\.(name|email)|color\.[a-z0-9.]+|core\.(quotepath|autocrlf|safecrlf|filemode|ignorecase|abbrev)|advice\.[a-z0-9]+|init\.defaultbranch|log\.[a-z0-9]+|(commit|tag)\.gpgsign|push\.[a-z0-9]+|pull\.(rebase|ff)|merge\.(ff|conflictstyle)|rebase\.(autosquash|autostash)|safe\.directory|status\.[a-z0-9]+|diff\.(noprefix|renames|algorithm|colormoved)|grep\.[a-z0-9]+|blame\.[a-z0-9]+|i18n\.[a-z0-9]+|gc\.auto|fetch\.prune)=/i;
function gitUnsafeSetting(words: string[], at: number): boolean {
	return gitSettings(words, at).keys.some((k) => !GIT_SAFE_SETTING.test(k));
}

// A word holding an expansion (`$g`, `$(echo push)`, `gi?`, `{push,x}`) cannot be
// read here, so it may stand for any program or subcommand.
function unreadable(word: string): boolean {
	return word.includes("$") || word.includes(EXPANDS);
}

// A word that is wholly an expansion where a program name belongs (`$GH`, `"$x"`, `/usr/bin/gi?`).
function expandedName(word: string): boolean {
	return /^[$\u0001]/.test(word) || program(word).includes(EXPANDS);
}

// `git-push` (from Git's exec path) runs as `git push`; `gh-<x>` is a gh extension.
function normalised(words: string[], at: number): string[] {
	const name = program(words[at]);
	const dashed = /^git-(.+)$/.exec(name);
	if (dashed) return [...words.slice(0, at), "git", dashed[1], ...words.slice(at + 1)];
	if (/^gh-./.test(name)) return [...words.slice(0, at), "gh", ...words.slice(at + 1)];
	return words;
}

// The first word after a wrapper that is not an option, a number or an
// assignment: where an expanded program name would run.
function namePositions(words: string[]): number[] {
	let i = 0;
	while (i < words.length && ASSIGNMENT.test(words[i])) i++;
	const out: number[] = [];
	while (i < words.length) {
		out.push(i);
		const name = program(words[i]);
		if (name === "nogg" && words[i + 1] === "run-quiet") {
			const dash = words.indexOf("--", i + 2);
			if (dash < 0) break;
			i = dash + 1;
			continue;
		}
		if (!(WRAPPERS.has(name) || EXEC_OPTIONS.has(words[i]))) {
			const exec = words.findIndex((w, j) => j > i && EXEC_OPTIONS.has(w));
			if (exec < 0) break;
			i = exec;
			continue;
		}
		i++;
		while (i < words.length && (words[i].startsWith("-") || /^\d+[a-z]?$/.test(words[i]) || ASSIGNMENT.test(words[i]))) i++;
	}
	return out;
}

// A local Git subcommand this session may run: anything else could be an alias.
function gitUnlistedSubcommand(words: string[], at: number): boolean {
	const index = subcommandCandidates(words, at + 1, "git")[0];
	return index !== undefined && !unreadable(words[index]) && !GIT_LOCAL.has(words[index]);
}

// Inline code handed to an interpreter, a program it reads from its input, or
// an awk program that runs commands.
function inlineCode(words: string[], at: number, feeds: string[] = []): boolean {
	const name = program(words[at]);
	const args = words.slice(at + 1);
	for (const [program_, flag] of INLINE_FLAGS) if (program_.test(name) && args.some((w) => flag.test(w))) return true;
	if (name === "deno" && args[0] === "eval") return true;
	// No script argument: the program comes from the input (`python3 - <<EOF`, `... | node`).
	if (STDIN_READERS.test(name) && !args.some((w) => /^(-V|--version|-h|--help)$/.test(w))
		&& (args.includes("-") || !args.some((w) => !w.startsWith("-")))) return true;
	if (name === "make" && args.some((w, j) => /^-f$|^--file$/.test(args[j - 1] ?? "") && /^(-|\/dev\/stdin)$/.test(w))) return true;
	// awk runs commands through system(), `print | "cmd"` and `"cmd" | getline`.
	if (AWKS.test(name)) return args.some((w) => /system\s*\(|\||getline/.test(w));
	return false;
}

// `GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.x ...`, `export GIT_CONFIG_PARAMETERS=...`.
function gitConfigEnvironment(words: string[]): boolean {
	const isConfig = (w: string) => /^GIT_CONFIG(_[A-Za-z0-9_]*)?(=|$)/.test(w);
	let i = 0;
	for (; i < words.length && ASSIGNMENT.test(words[i]); i++) if (isConfig(words[i])) return true;
	for (const at of commandPositions(words)) {
		if (isConfig(words[at])) return true;
		if (DECLARERS.has(program(words[at])) && words.slice(at + 1).some(isConfig)) return true;
	}
	return false;
}

function ruleMatches(words: string[], at: number, rule: Rule): boolean {
	const name = program(words[at]);
	if (rule.words.length === 0) return rule.test!(words, at);
	// An unreadable word where a program may stand (after a wrapper, every word
	// may) meets a rule only through its literal subcommand words; an expanded
	// name at a real name position is refused on its own (namePositions).
	if (name !== rule.words[0] && !(unreadable(words[at]) && rule.words.length > 1 && !rule.test)) return false;
	if (rule.test) return rule.test(words, at);
	if (rule.flag && !words.slice(at + 1).some((w) => rule.flag!.test(w))) return false;
	const rest = (from: number, depth: number): boolean => depth === rule.words.length
		|| subcommandCandidates(words, from, depth === 1 ? name : "")
			.some((i) => (words[i] === rule.words[depth] || unreadable(words[i])) && rest(i + 1, depth + 1));
	return rest(at + 1, 1);
}

/** The restricted.json Bash deny a command meets at a command position, else undefined. */
// Dolt's SQL procedures sync a remote too (`bd sql "call dolt_push(...)"`).
function doltProcedure(text: string): string | undefined {
	const sql = /\bdolt_(push|pull|clone|remote)\s*\(/i.exec(text);
	return sql ? { push: "dolt push", pull: "dolt pull", clone: "bd dolt clone", remote: "dolt remote" }[sql[1].toLowerCase()] : undefined;
}

export function matchesRestricted(command: string): string | undefined {
	if (typeof command !== "string") return undefined;
	const raw = doltProcedure(command);
	if (raw) return raw;
	for (const { words: lexed, feeds } of shellCommandsWithFeeds(command)) {
		// `bd sql "call dolt_""push()"`: the quotes join only after lexing.
		const sql = doltProcedure([...lexed, ...feeds].join(" "));
		if (sql) return sql;
		if (gitConfigEnvironment(lexed)) return "GIT_CONFIG_* environment";
		const positions = commandPositions(lexed);
		// `echo push | xargs git`: xargs appends words the guard cannot read.
		const words = positions.some((at) => /^(xargs|parallel)$/.test(program(lexed[at]))) ? [...lexed, "$stdin"] : lexed;
		for (const at of namePositions(lexed)) if (expandedName(lexed[at])) return "an expanded command name";
		for (const at of positions) {
			if (inlineCode(words, at, feeds)) return "inline interpreter code";
			const normal = normalised(words, at);
			const rule = RESTRICTED_RULES.find((r) => ruleMatches(normal, at, r));
			if (rule) return rule.name;
		}
	}
	return undefined;
}

export function restrictedRefusal(hit: string): string {
	const advice = RESTRICTED_RULES.find((r) => r.name === hit)?.advice ?? SPECIAL_ADVICE[hit] ?? FLOOR_ADVICE_DEFAULT;
	return `Nogging restricted authority refuses "${hit}"; allowed instead: ${advice}`;
}

// --- Specialists (pi-harness-parity Decision 8) ------------------------------
// A specialist (an in-process child of the `specialist` tool, or an
// out-of-process `--role specialist:<type>` session) never commits or changes
// Beads: the Lead owns both. Over-inclusive like the rest of the guard: Git
// acts that make or move commits, any Git subcommand an alias could stand for,
// every `bd` subcommand but four reads and every `nogg` subcommand but five.

/** True in a specialist: the role says so, or the `specialist` tool started this child. */
export function specialistRole(env: Env = process.env): boolean {
	return (env.NOGG_SESSION_ROLE ?? "").startsWith("specialist:") || !!env.NOGG_SPECIALIST_OF;
}

const SPECIALIST_GIT_DENY = new Set(["commit", "commit-tree", "push", "send-pack", "http-push", "subtree", "merge",
	"pull", "rebase", "reset", "tag", "mktag", "cherry-pick", "revert", "am", "update-ref", "stash", "notes", "replace",
	// Ref, index and worktree plumbing, and the subcommands that run a tool or a command of their choice.
	"symbolic-ref", "read-tree", "checkout-index", "update-index", "difftool", "mergetool", "bisect", "submodule",
	"filter-branch", "fast-import"]);
// Git options whose value is a command Git runs (`clone --upload-pack=...`, `grep -O<cmd>`).
const GIT_COMMAND_OPTIONS = /^(--upload-pack|--receive-pack|--exec|--extcmd|--open-files-in-pager|--ext-diff|-O.*)(=.*)?$/;
const BD_SPECIALIST_ALLOW = new Set(["show", "list", "ready", "search"]);
const NOGG_SPECIALIST_ALLOW = new Set(["test", "run-quiet", "validate", "doctor", "recover"]);
// bd's global options (bd --help): those that take the next word, and the switches.
const BD_VALUE_OPTIONS = new Set(["--actor", "--db", "-C", "--directory", "--dolt-auto-commit"]);
const BD_SWITCHES = new Set(["--global", "-h", "--help", "--ignore-schema-skew", "--json", "--profile", "-q", "--quiet",
	"--readonly", "--sandbox", "-v", "--verbose", "-V", "--version"]);
// `git branch -f|-d|-m|-c|-u ...` moves, deletes or copies a branch; `checkout -B` / `switch -C` reset one.
const BRANCH_MOVES = /^(-[a-zA-Z]*[fdDmMcCu][a-zA-Z]*|--(force|delete|move|copy|set-upstream-to|unset-upstream|edit-description)(=.*)?)$/;
const BRANCH_RESETS = /^(-[a-zA-Z]*[BC][a-zA-Z]*|--force-create(=.*)?)$/;
// `git config` reads (a pager or a hook in the configuration runs later, out of the guard's sight).
const CONFIG_READS = /^(--get(-all|-regexp|-urlmatch|-color|-colorbool)?(=.*)?|-l|--list|get|list)$/;
const CONFIG_WRITES = /^(--add|--unset(-all)?|--replace-all|--rename-section|--remove-section|-e|--edit|set|unset|edit|rename-section|remove-section)$/;

const LEAD_OWNS = "the Lead owns commits and Bead changes";
const SPECIALIST_ADVICE = "leave your changes uncommitted and name in your result what the Lead should commit, close or record; read with git status, diff, log or show, `bd show|list|ready|search`, and run `./scripts/nogg test|run-quiet|validate|doctor|recover`";

// The index of bd's subcommand, "option" for an option the guard cannot place, or undefined for none.
function bdSubcommand(words: string[], at: number): number | "option" | undefined {
	let i = at + 1;
	while (i < words.length && words[i].startsWith("-")) {
		if (BD_VALUE_OPTIONS.has(words[i])) i += 2;
		else if (BD_SWITCHES.has(words[i]) || /^--[a-z-]+=/.test(words[i])) i += 1;
		else return "option";
	}
	return i < words.length ? i : undefined;
}

// Where `nogg` runs at this position: the program itself, or the script a Python interpreter runs.
function noggAt(words: string[], at: number): number | undefined {
	const name = program(words[at]);
	if (name === "nogg") return at;
	if (!/^python[0-9.]*$/.test(name)) return undefined;
	const script = words.findIndex((w, j) => j > at && !w.startsWith("-"));
	return script > 0 && program(words[script]) === "nogg" ? script : undefined;
}

function specialistHit(words: string[], at: number): string | undefined {
	const name = program(words[at]);
	if (name === "git") {
		if (gitCommandLineAlias(words, at)) return "git -c alias";
		const sub = subcommandCandidates(words, at + 1, "git")[0];
		if (sub === undefined) return undefined;
		const word = words[sub];
		if (unreadable(word)) return "git with an expanded subcommand";
		if (SPECIALIST_GIT_DENY.has(word)) return `git ${word}`;
		const flags = words.slice(sub + 1);
		// Reads only: a pager, a hook or an alias in the configuration runs later, out of the guard's sight.
		if (word === "config") {
			return flags.some((w) => CONFIG_WRITES.test(w)) || !flags.some((w) => CONFIG_READS.test(w)) ? "git config writing Git's configuration" : undefined;
		}
		if (!GIT_LOCAL.has(word)) return "git outside its local subcommands";
		if (flags.some((w) => GIT_COMMAND_OPTIONS.test(w) && !(w.startsWith("-O") && word !== "grep"))
			|| (/^(clone|fetch|ls-remote|archive)$/.test(word) && flags.includes("-u"))) return `git ${word} with an option that runs a command`;
		if (word === "branch" && flags.some((w) => BRANCH_MOVES.test(w))) return "git branch moving or deleting a branch";
		if ((word === "checkout" || word === "switch") && flags.some((w) => BRANCH_RESETS.test(w))) return `git ${word} resetting a branch`;
		return undefined;
	}
	if (name === "bd") {
		const sub = bdSubcommand(words, at);
		if (sub === undefined) return undefined;
		if (sub === "option") return "bd with an option the guard cannot place";
		if (unreadable(words[sub])) return "bd with an expanded subcommand";
		return BD_SPECIALIST_ALLOW.has(words[sub]) ? undefined : `bd ${words[sub]}`;
	}
	const nogg = noggAt(words, at);
	if (nogg !== undefined) {
		// An option without `=` may have taken the first word as its value, so every candidate must be allowed.
		for (const sub of subcommandCandidates(words, nogg + 1, "")) {
			if (unreadable(words[sub])) return "nogg with an expanded subcommand";
			if (!NOGG_SPECIALIST_ALLOW.has(words[sub])) return `nogg ${words[sub]}`;
		}
	}
	return undefined;
}

// What else a specialist could commit or change Beads through (security review
// of PR #555, M1): code the guard cannot read (inline code, a shell reading its
// input), a file it could have written run as a program, another agent runtime
// that would start without this guard, and Git's own files (a hook). Still
// guard rules, not an OS boundary: a committed runner (`nogg test`, a test
// framework) runs the files it collects, which the guard never reads.

/** Why the file at `path` may have been written by this specialist, else undefined (the Lead committed it). */
export type FileCheck = (path: string) => string | undefined;

// Programs that run a command later, elsewhere or from their own script language,
// out of the guard's sight: terminal multiplexers, schedulers, editors and
// debuggers with a command line, expect, and containers.
const COMMAND_RUNNERS = new Set(["tmux", "screen", "byobu", "zellij", "dtach", "abduco", "at", "batch", "crontab",
	"vim", "vi", "nvim", "view", "vimdiff", "ex", "ed", "emacs", "emacsclient", "gdb", "lldb", "expect", "docker",
	"podman", "nerdctl", "systemd-run", "launchctl",
	// Remote shells: even to localhost they run their command in a fresh environment.
	"ssh", "scp", "sftp", "slogin", "mosh", "autossh", "rsh", "rlogin"]);
// Clients that write the Beads database without bd.
const DATABASE_CLIENTS = new Set(["dolt", "mysql", "mariadb", "mysqlsh", "mycli"]);
// Variables that make a program load or run code of their choice (BASH_ENV,
// LD_PRELOAD, ...) or undo the specialist's own environment (PATH with its
// shims, the Git configuration pinned by the specialist tool, NOGG_*).
// Also the options programs read from their environment (TAR_OPTIONS, MANOPT),
// the homes Git reads its configuration from, and Git's and Beads' own places.
const PROTECTED_ENV = /^(BASH_ENV|ENV|LD_[A-Z0-9_]+|DYLD_[A-Z0-9_]+|NODE_OPTIONS|PERL5OPT|PERL5LIB|PERLLIB|RUBYOPT|RUBYLIB|PYTHONSTARTUP|PS4|SHELLOPTS|BASHOPTS|PATH|GIT_EXEC_PATH|GIT_CONFIG[A-Z0-9_]*|NOGG_[A-Z0-9_]+|TAR_OPTIONS|MANOPT|RSYNC_RSH|RSYNC_CONNECT_PROG|HOME|XDG_CONFIG_HOME|GIT_DIR|GIT_COMMON_DIR|GIT_WORK_TREE|GIT_INDEX_FILE|GIT_OBJECT_DIRECTORY|GIT_ALTERNATE_OBJECT_DIRECTORIES|BEADS_[A-Z0-9_]+)$/;

// The protected variable a command sets, exports or unsets, else undefined;
// "env -i or -u" when `env` clears or unsets variables.
function protectedEnvironment(words: string[]): string | undefined {
	const named = (w: string) => {
		const found = /^([A-Za-z_][A-Za-z0-9_]*)(\+?=|$)/.exec(w);
		return found && PROTECTED_ENV.test(found[1]) ? found[1] : undefined;
	};
	for (let i = 0; i < words.length && ASSIGNMENT.test(words[i]); i++) { const hit = named(words[i]); if (hit) return hit; }
	for (const at of commandPositions(words)) {
		const name = program(words[at]);
		if (ASSIGNMENT.test(words[at])) { const hit = named(words[at]); if (hit) return hit; }
		if (name === "env") {
			for (const w of words.slice(at + 1)) {
				if (/^(-[a-zA-Z]*[iu][a-zA-Z]*|-|--ignore-environment|--unset(=.*)?)$/.test(w)) return "env -i or -u";
				if (!w.startsWith("-") && !ASSIGNMENT.test(w)) break;
			}
		}
		if (DECLARERS.has(name) || name === "unset" || name === "let") {
			// `declare -n ref=PATH` makes every later `ref=` an assignment to PATH.
			const nameref = words.slice(at + 1).some((w) => /^-[A-Za-z]*n/.test(w));
			for (const w of words.slice(at + 1)) {
				const target = w.slice(w.indexOf("=") + 1);
				const hit = named(w) ?? (nameref && ASSIGNMENT.test(w) && PROTECTED_ENV.test(target) ? target : undefined);
				if (hit) return hit;
			}
		}
		// Builtins that assign the variables they name (security verification round 3).
		if (/^(read|mapfile|readarray|getopts)$/.test(name)) {
			const hit = words.slice(at + 1).find((w) => PROTECTED_ENV.test(w));
			if (hit) return hit;
		}
		if (name === "printf") {
			for (let j = at + 1; j < words.length; j++) {
				const target = words[j] === "-v" ? words[j + 1] : /^-v(.+)$/.exec(words[j])?.[1];
				if (target !== undefined && PROTECTED_ENV.test(target)) return target;
			}
		}
		if ((name === "for" || name === "select") && PROTECTED_ENV.test(words[at + 1] ?? "")) return words[at + 1];
	}
	return undefined;
}

// A long option `--name[=value]` that GNU getopt takes as `full`: the name or an
// abbreviation of at least two letters.
function longOption(word: string, full: string): boolean {
	const found = /^--([^=]+)/.exec(word);
	return !!found && found[1].length >= 2 && full.startsWith(found[1]);
}

// Options whose value is a command the program runs (security verification
// round 3 of PR #555): tar's checkpoint actions, filters and scripts, sort's
// compressor, rsync's remote shell, man's pager and browser, ripgrep's preprocessor.
function commandOptionHit(words: string[], at: number): string | undefined {
	const name = program(words[at]);
	const args = words.slice(at + 1);
	// `--checkpoint[=N]` is tar's own option, not an abbreviation of --checkpoint-action.
	const long = (...names: string[]) => args.some((w) => !/^--checkpoint(=|$)/.test(w) && names.some((n) => longOption(w, n)));
	const short = (letters: RegExp) => args.some((w) => /^-[A-Za-z0-9]+$/.test(w) && letters.test(w.slice(1)));
	let hit = false;
	if (/^(g|bsd)?tar$/.test(name)) {
		hit = long("checkpoint-action", "to-command", "use-compress-program", "rsh-command", "rmt-command", "info-script", "new-volume-script")
			|| short(/[IF]/) || (/^[A-Za-z]+$/.test(args[0] ?? "") && /[IF]/.test(args[0]));   // `tar cvfI a.tar prog`
	} else if (name === "sort") hit = long("compress-program");
	else if (name === "rsync") hit = long("rsh", "rsync-path") || short(/e/) || args.some((w) => /^rsync:\/\/|^[^-/][^/]*:/.test(w));
	else if (name === "man") hit = long("pager", "html", "browser") || short(/[PH]/);
	else if (/^(rg|ripgrep)$/.test(name)) hit = long("pre");
	return hit ? `${name} with an option that runs a command` : undefined;
}

// sed (security verification round 3 of PR #555): the `e` command and the `e`
// flag of `s` run a command; `w`, `W` and the `w` flag write a file. True when a
// script has one, or when the parser cannot follow it (fail closed).
function sedScriptHit(script: string): boolean {
	const n = script.length;
	let i = 0;
	const blank = () => { while (i < n && (script[i] === " " || script[i] === "\t")) i++; };
	// From just after an opening delimiter `d` to just after the closing one.
	const delimited = (d: string, brackets: boolean): boolean => {
		while (i < n) {
			const c = script[i];
			if (c === "\\") { i += 2; continue; }
			if (c === "\n" && brackets) return false;
			if (brackets && c === "[" && d !== "[") {
				// A bracket expression: a leading `]` is literal, `[:alpha:]` closes on its own `]`.
				let j = i + 1;
				if (script[j] === "^") j++;
				if (script[j] === "]") j++;
				while (j < n && script[j] !== "]") {
					const close = script[j] === "[" && /[:.=]/.test(script[j + 1] ?? "") ? script.indexOf(script[j + 1] + "]", j + 2) : -1;
					j = close > 0 ? close + 2 : j + 1;
				}
				if (j >= n) return false;
				i = j + 1;
				continue;
			}
			i++;
			if (c === d) return true;
		}
		return false;
	};
	const address = (): boolean => {
		const c = script[i];
		if (c !== undefined && /[0-9]/.test(c)) { while (i < n && /[0-9~]/.test(script[i])) i++; return true; }
		if (c === "$") { i++; return true; }
		if (c === "/" || c === "\\") {
			const d = c === "/" ? "/" : script[i + 1];
			i += c === "/" ? 1 : 2;
			if (d === undefined || d === "\n" || !delimited(d, true)) return false;
			while (i < n && /[IM]/.test(script[i])) i++;
		}
		return true;
	};
	while (i < n) {
		blank();
		const c0 = script[i];
		if (c0 === undefined) break;
		if (c0 === "\n" || c0 === ";" || c0 === "}" || c0 === "{") { i++; continue; }
		if (c0 === "#") { while (i < n && script[i] !== "\n") i++; continue; }
		if (!address()) return true;
		blank();
		if (script[i] === ",") {
			i++;
			blank();
			if (script[i] === "+" || script[i] === "~") { i++; while (i < n && /[0-9]/.test(script[i])) i++; }
			else if (!address()) return true;
			blank();
		}
		while (script[i] === "!") { i++; blank(); }
		const cmd = script[i++];
		if (cmd === undefined) return true;
		if (cmd === "{" || /[=dDgGhHnNpPxzF]/.test(cmd)) continue;
		if (cmd === "e" || cmd === "w" || cmd === "W") return true;
		if (/[aic]/.test(cmd)) { while (i < n && script[i] !== "\n") i += script[i] === "\\" ? 2 : 1; continue; }
		if (/[:btTv]/.test(cmd)) { while (i < n && script[i] !== "\n" && script[i] !== ";") i++; continue; }
		if (/[rR]/.test(cmd)) { while (i < n && script[i] !== "\n") i++; continue; }
		if (/[qQlL]/.test(cmd)) { blank(); while (i < n && /[0-9]/.test(script[i])) i++; continue; }
		if (cmd === "s" || cmd === "y") {
			const d = script[i++];
			if (d === undefined || d === "\n" || d === "\\" || !delimited(d, cmd === "s") || !delimited(d, false)) return true;
			if (cmd === "y") continue;
			while (i < n && /[gpiImM0-9e]/.test(script[i])) { if (script[i] === "e") return true; i++; }
			if (script[i] === "w") return true;
			continue;
		}
		return true;
	}
	return false;
}

// The scripts of sed at `at`: each -e or --expression value, else its first
// operand. A script file is a file run (filesRun) when given as `-f <file>` or
// `--file[=]<file>`; any other spelling of it is refused.
function sedHit(words: string[], at: number, literal: boolean[] = []): string | undefined {
	if (!/^g?sed$/.test(program(words[at]))) return undefined;
	const scripts: Array<{ text: string; from: number }> = [];
	let explicit = false;
	let first: number | undefined;
	let options = true;
	for (let i = at + 1; i < words.length; i++) {
		const w = words[i];
		if (options && w === "--") { options = false; continue; }
		if (options && w.startsWith("--")) {
			const value = w.includes("=") ? w.slice(w.indexOf("=") + 1) : undefined;
			if (longOption(w, "expression")) { explicit = true; if (value === undefined) i++; scripts.push({ text: value ?? words[i] ?? "", from: i }); }
			else if (longOption(w, "file")) {
				explicit = true;
				if (!/^--file(=|$)/.test(w)) return "sed with a script file the guard cannot place";
				if (value === undefined) i++;
			} else if (longOption(w, "line-length") && value === undefined) i++;
			continue;
		}
		if (options && /^-./.test(w)) {
			for (let k = 1; k < w.length; k++) {
				const c = w[k];
				if (c === "i") break;   // -i[SUFFIX]
				if (c === "e" || c === "f" || c === "l") {
					if (k + 1 >= w.length) i++;
					const value = k + 1 < w.length ? w.slice(k + 1) : words[i] ?? "";
					if (c === "e") { explicit = true; scripts.push({ text: value, from: i }); }
					if (c === "f") { explicit = true; if (w !== "-f") return "sed with a script file the guard cannot place"; }
					break;
				}
			}
			continue;
		}
		if (first === undefined) first = i;
	}
	if (!explicit && first !== undefined) scripts.push({ text: words[first], from: first });
	for (const { text, from } of scripts) {
		// A `$` the shell expands (outside single quotes) could bring in any command.
		if (text === undefined || text.includes(EXPANDS) || (text.includes("$") && !literal[from])) return "sed with a script the guard cannot read";
		if (sedScriptHit(text)) return "sed's e or w command, which runs a command or writes a file";
	}
	return undefined;
}

// The protected place a word may name: Git's directory, Beads' directory, the
// Git configuration in the home, the launch snapshot and its specialist layer,
// as a path segment, also after quote removal (`.g''it`), or a glob or brace
// segment bash may expand to it (`.gi?`, `.{git,x}`).
function braces(text: string, depth = 0): string[] {
	const found = /\{([^{}]*,[^{}]*)\}/.exec(text);
	if (!found || depth > 4) return [text];
	return found[1].split(",").flatMap((part) => braces(text.slice(0, found.index) + part + text.slice(found.index + found[0].length), depth + 1));
}
function globMatches(pattern: string, name: string): boolean {
	return braces(pattern).some((alt) => {
		// A leading `*`, `?` or `[` never matches a leading dot (no dotglob).
		if (name.startsWith(".") && !alt.startsWith(".")) return alt === name;
		let source = "";
		for (let i = 0; i < alt.length; i++) {
			const c = alt[i];
			const end = c === "[" ? alt.indexOf("]", i + 2) : -1;
			if (c === "*") source += ".*";
			else if (c === "?") source += ".";
			else if (end > 0) { source += `[${alt.slice(i + 1, end).replace(/^!/, "^").replace(/\\/g, "\\\\")}]`; i = end; }
			else source += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
		}
		try { return new RegExp(`^${source}$`).test(name); } catch { return true; }
	});
}
const PROTECTED_SEGMENTS = [".git", ".beads", ".gitconfig"];
function namesProtected(word: string): boolean {
	const text = word.replaceAll(EXPANDS, "");
	return /(^|\/)\.config\/git(\/|$)/.test(text) || text.split("/").some((segment) => PROTECTED_SEGMENTS.includes(segment)
		|| segment === "specialist-layer" || segment.endsWith(".pi-extensions")
		|| (/[*?[{]/.test(segment) && PROTECTED_SEGMENTS.some((name) => globMatches(segment, name))));
}

// Programs that write no file of their own: a command line that names a
// protected place with only these reads it. Any other program may write there
// (security verification round 3 of PR #555: tar, `sed w`, `git log --output`).
const READ_ONLY_PROGRAMS = new Set(["cat", "head", "tail", "ls", "stat", "file", "wc", "grep", "egrep", "fgrep", "rg",
	"diff", "cmp", "comm", "cut", "tr", "nl", "od", "hexdump", "strings", "du", "df", "realpath", "readlink", "basename",
	"dirname", "pwd", "true", "false", "echo", "printf", "test", "[", "[[", "jq", "md5sum", "sha1sum", "sha256sum",
	"sha512sum", "b2sum", "cksum", "column", "fold", "rev", "tac", "paste", "join", "cd", "pushd", "popd", "find", "sort",
	"uniq", "sed", "git", "xargs", "env", "command", "builtin", "time", "timeout", "nice", "nohup", "exec",
	// Shell keywords and builtins that write no file.
	"read", "mapfile", "readarray", "export", "declare", "local", "typeset", "readonly", "unset", "set", "shift", ":",
	"type", "hash", "for", "do", "done", "if", "then", "else", "elif", "fi", "while", "until", "case", "esac", "select",
	"in", "{", "}", "!", "return", "break", "continue", "wait"]);

// The files git at `at` writes by an option: --output (log, diff, show),
// -o or --output-directory (archive, format-patch), `bundle create <file>`.
function gitOutputs(words: string[], at: number): string[] {
	const sub = subcommandCandidates(words, at + 1, "git")[0];
	if (sub === undefined) return [];
	const args = words.slice(sub + 1);
	const out: string[] = [];
	args.forEach((w, j) => {
		if (longOption(w, "output") || longOption(w, "output-directory")) out.push(w.includes("=") ? w.slice(w.indexOf("=") + 1) : args[j + 1] ?? "");
		else if (/^(archive|format-patch)$/.test(words[sub]) && /^-o/.test(w)) out.push(w.length > 2 ? w.slice(2) : args[j + 1] ?? "");
	});
	if (words[sub] === "bundle" && args[0] === "create") out.push(args[1] ?? "");
	return out;
}

// True when the program at `at` may write a file of its own choosing.
function mayWrite(words: string[], at: number): boolean {
	const word = words[at];
	// After a wrapper every word is a position: options, numbers and `{}` are none.
	if (word === "" || /^[-+;]/.test(word) || word === "{}" || /^\d+$/.test(word) || ASSIGNMENT.test(word)) return false;
	const name = program(word);
	if (!READ_ONLY_PROGRAMS.has(name)) return true;
	const args = words.slice(at + 1);
	if (name === "find") return args.some((w) => /^-(delete|fprint0?|fprintf|fls)$/.test(w));
	if (name === "sort") return args.some((w) => /^-[A-Za-z]*o/.test(w) || longOption(w, "output"));
	if (name === "uniq") return args.filter((w) => !w.startsWith("-")).length > 1;
	if (name === "sed") return args.some((w) => /^-[A-Za-z]*i/.test(w) || longOption(w, "in-place"));
	if (name === "git") return gitOutputs(words, at).length > 0;
	return false;
}

// A write whose target comes from the specialist's own environment or a lookup
// (`rm "$(command -v git)"`, `cp x "$GIT_CONFIG_VALUE_0/pre-commit"`): the layer.
const UNRESOLVED_WRITE = /\$\{?(PATH|GIT_CONFIG|NOGG_|HOME\b|XDG_CONFIG_HOME|BEADS_)|\bcommand\s+-[vV]\b|\bwhich\s|\btype\s+-[pPaf]|\bwhereis\b/;

// What a shell command that may write (a redirection, a writing program, or
// any program not known to write nothing) writes that is protected: a place
// named by text, by a word or target, or by a path that resolves into one
// through a link (`ln -s .git g; cp t g/hooks/x`).
function writesProtected(command: string, commands: Command[], protectedPath?: (path: string) => boolean): string | undefined {
	const writes = SHELL_WRITE.test(command) || commands.some((c) => c.writes?.length)
		|| commands.some(({ words }) => commandPositions(words).some((at) => mayWrite(words, at)));
	if (!writes) return undefined;
	const hit = "a write to Git's or Beads' own files";
	if (PROTECTED_TEXT.test(command)) return hit;
	const words = commands.flatMap((c) => [...c.words.slice(1), ...(c.writes ?? []),
		...commandPositions(c.words).filter((at) => program(c.words[at]) === "git").flatMap((at) => gitOutputs(c.words, at))])
		.filter((w) => w && !w.startsWith("-"));
	if (words.some(namesProtected)) return hit;
	if (protectedPath && words.some((w) => !unreadable(w) && protectedPath(w))) return hit;
	if (UNRESOLVED_WRITE.test(command)) return "a write to a path the guard cannot resolve";
	return undefined;
}

// Other agent runtimes, by program and npm package name.
const AGENT_CLIS = new Set(["pi", "pi-coding-agent", "claude", "claude-code", "codex", "agy", "antigravity", "gemini",
	"gemini-cli", "opencode", "aider", "goose", "cursor-agent", "amp", "crush", "qwen", "droid"]);
const SHELL_RUNNERS = /^((ba|z|da|k|fi)?sh|source|\.)$/;
const SCRIPT_RUNNERS = /^((python|pypy)[0-9.]*|node|nodejs|bun|deno|tsx|ts-node|(perl|ruby|php|lua|luajit)[0-9.]*|Rscript|tclsh|osascript)$/;
// Runner options that take the next word; those whose value is itself a file the runner loads.
const RUNNER_VALUE_OPTIONS = new Set(["-o", "-O", "+o", "+O", "-W", "-X", "-I", "-M", "-C", "--conditions", "--input-type"]);
const RUNNER_FILE_OPTIONS = /^(-r|--require|--import|--loader|--experimental-loader|--rcfile|--init-file)$/;
const PACKAGE_RUNNERS = /^(npm|pnpm|yarn|bun|deno)$/;
const PACKAGE_SCRIPTS = new Set(["run", "run-script", "test", "t", "start", "restart", "stop", "exec", "x", "task"]);
// Text that names a protected place: a `.git`, `.beads` or `.gitconfig` path
// segment, `.config/git`, the launch snapshot and its layer, or the options and
// variables that print or set Git's and Beads' directories.
const PROTECTED_TEXT = /(^|[\s"'`=:(\\/])\.(git|beads|gitconfig)([\\/]|$|[\s"'`;)|&])|\.config[\\/]+git([\\/]|$|[\s"'`;)|&])|specialist-layer|\.pi-extensions\b|--git-(dir|common-dir|path)\b|\bGIT_(DIR|COMMON_DIR)\b|\bBEADS_(DIR|DB)\b/;

type FileRun = { word: string; strict: boolean };

// The files a program at `at` runs: the script of a shell or an interpreter and
// the modules it preloads, awk's -f program, make's makefiles, a package's scripts.
// `strict` files must exist; the others are checked only where they do.
function filesRun(words: string[], at: number): FileRun[] | "stdin" {
	const name = program(words[at]);
	const out: FileRun[] = [];
	const args = words.slice(at + 1);
	if (AWKS.test(name) || /^g?sed$/.test(name)) {
		args.forEach((w, j) => {
			if (/^(-f|--file)$/.test(args[j - 1] ?? "")) out.push({ word: w, strict: true });
			else if (/^--file=/.test(w)) out.push({ word: w.slice(7), strict: true });
		});
		return out;
	}
	if (/^g?make$/.test(name)) {
		let dir = ".";
		let named = false;
		for (let j = 0; j < args.length; j++) {
			const w = args[j];
			if (/^(-f|--file|--makefile)$/.test(w)) { out.push({ word: args[++j] ?? "", strict: true }); named = true; }
			else if (/^--(file|makefile)=/.test(w)) { out.push({ word: w.slice(w.indexOf("=") + 1), strict: true }); named = true; }
			else if (/^-f./.test(w)) { out.push({ word: w.slice(2), strict: true }); named = true; }
			else if (/^(-C|--directory)$/.test(w)) dir = args[++j] ?? dir;
			else if (/^--directory=/.test(w)) dir = w.slice(12);
		}
		if (!named) for (const file of ["GNUmakefile", "makefile", "Makefile"]) out.push({ word: `${dir}/${file}`, strict: false });
		return out;
	}
	const sub = args.find((w) => !w.startsWith("-"));
	if (PACKAGE_RUNNERS.test(name) && sub !== undefined && PACKAGE_SCRIPTS.has(sub)) {
		out.push({ word: "package.json", strict: false });
		if (name === "deno") out.push({ word: "deno.json", strict: false });
		// `bun run x.ts`, `deno run x.ts`: a file, or else a package script.
		if (!(/^(bun|deno)$/.test(name) && sub === "run")) return out;
		const after = args.slice(args.indexOf(sub) + 1).find((w) => !w.startsWith("-"));
		if (after !== undefined) out.push({ word: after, strict: name === "deno" });
		return out;
	}
	if (!SHELL_RUNNERS.test(name) && !SCRIPT_RUNNERS.test(name)) return out;
	// A shell's -c text is read as commands of its own (shellCommandsWithFeeds).
	if (SHELL_RUNNERS.test(name) && args.some((w) => /^-[A-Za-z]*c[A-Za-z]*$/.test(w))) return out;
	let j = 0;
	for (; j < args.length; j++) {
		const w = args[j];
		if (w === "--") { j++; break; }
		if (!/^[-+]/.test(w)) break;
		if (/^(python|pypy)/.test(name) && w === "-m") {
			const module = (args[j + 1] ?? "").replace(/\./g, "/");
			for (const file of [`${module}.py`, `${module}/__main__.py`, `${module}/__init__.py`]) out.push({ word: file, strict: false });
			return out;
		}
		if (RUNNER_FILE_OPTIONS.test(w)) { out.push({ word: args[++j] ?? "", strict: true }); continue; }
		const preload = /^--(require|import|loader|experimental-loader|rcfile|init-file)=(.*)$/.exec(w);
		if (preload) { out.push({ word: preload[2], strict: true }); continue; }
		if (RUNNER_VALUE_OPTIONS.has(w)) j++;
	}
	// No script: a shell reads its program from its input (`bash < t.sh`); an
	// interpreter's input is inline code (inlineCode).
	if (j >= args.length) return SHELL_RUNNERS.test(name) && !args.some((w) => /^-[A-Za-z]*[hV]|--(help|version)$/.test(w)) ? "stdin" : out;
	if (/^(bun|deno)$/.test(name) && !/[./]/.test(args[j])) return out;    // a subcommand, handled above
	out.push({ word: args[j], strict: true });
	return out;
}

// The file-run hit of one simple command, else undefined.
function fileRunHit(words: string[], check: FileCheck, changesDir: boolean, runs: { any: boolean }): string | undefined {
	const verdict = (word: string, strict: boolean): string | undefined => {
		if (word === "" || unreadable(word)) return strict ? `${word || "a file"} cannot be read by the guard` : undefined;
		if (changesDir && !word.startsWith("/")) return `${word} is a relative path after a change of directory`;
		const why = check(word);
		if (why === undefined) return undefined;
		return strict || why !== "does not exist" ? `${word} ${why}` : undefined;
	};
	const positions = commandPositions(words);
	for (const at of positions) {
		const word = words[at];
		// A program run by its path: the command's own program strictly, a later word after a wrapper where it exists.
		if (word.includes("/")) {
			runs.any = true;
			const why = verdict(word, at === positions[0]);
			if (why) return `a script you could have written (${why})`;
		}
		const files = filesRun(words, at);
		if (files === "stdin") return "a shell reading its program from its input";
		for (const { word: file, strict } of files) {
			runs.any = true;
			const why = verdict(file, strict);
			if (why) return `a script you could have written (${why})`;
		}
	}
	return undefined;
}

/** The commit or Beads act a specialist's shell command reaches, else undefined.
 * `check` says whether a file it runs is one the Lead committed (shellRefusal
 * passes the real one); without it, file runs are not checked. */
export function matchesSpecialist(command: string, check?: FileCheck, protectedPath?: (path: string) => boolean): string | undefined {
	if (typeof command !== "string") return undefined;
	const commands = shellCommandsWithFeeds(command);
	const changesDir = commands.some(({ words }) => commandPositions(words).some((at) => /^(cd|pushd|popd)$/.test(program(words[at]))
		|| (program(words[at]) === "env" && words.slice(at + 1).some((w) => /^(-C|--chdir)/.test(w)))));
	const runs = { any: false };
	for (const { words: lexed, feeds, literal } of commands) {
		if (gitConfigEnvironment(lexed)) return "GIT_CONFIG_* environment";
		const variable = protectedEnvironment(lexed);
		if (variable) return `an environment change that alters what runs (${variable})`;
		for (const at of namePositions(lexed)) if (expandedName(lexed[at])) return "an expanded command name";
		const positions = commandPositions(lexed);
		// `echo commit | xargs git`: xargs appends words the guard cannot read.
		const words = positions.some((at) => /^(xargs|parallel)$/.test(program(lexed[at]))) ? [...lexed, "$stdin"] : lexed;
		for (const at of positions) {
			if (inlineCode(words, at, feeds)) return "inline interpreter code";
			const name = program(words[at]);
			if (AGENT_CLIS.has(name)) return `another agent runtime (${name})`;
			if (name === "trap") return "a trap, which runs its text later";
			if (COMMAND_RUNNERS.has(name)) return `a program that runs commands out of the guard's sight (${name})`;
			if (DATABASE_CLIENTS.has(name)) return `a direct Beads database client (${name})`;
			const option = commandOptionHit(words, at) ?? sedHit(words, at, literal);
			if (option) return option;
			if (name === "git" && gitUnsafeSetting(words, at)) return "git -c with a setting that runs a command";
			const hit = specialistHit(normalised(words, at), at);
			if (hit) return hit;
		}
		if (check) {
			const hit = fileRunHit(lexed, check, changesDir, runs);
			if (hit) return hit;
		}
	}
	// `printf 'git commit' > t.sh; sh t.sh`: the file is checked before the line writes it.
	if (runs.any && commands.length > 1 && SHELL_WRITE.test(command)) return "a command line that writes files and runs a script";
	return writesProtected(command, commands, protectedPath);
}

// The advice of a specialist refusal, by the start of its hit.
const SPECIALIST_HIT_ADVICE: Array<[string, string]> = [
	["inline interpreter code", "run a script or test the Lead committed; inline code (-c, -e, stdin, awk system()) is refused in a specialist because the guard cannot read the commands it builds"],
	["a shell reading its program", "run a committed script by its path, or run commands directly"],
	["a script you could have written", "run only scripts, makefiles and package scripts the Lead committed, from your working directory; name a script you wrote or changed in your result and the Lead runs it"],
	["a command line that writes files and runs a script", "write the file and run the script in separate calls, so the guard can check what runs"],
	["another agent runtime", "do the work yourself; a nested agent would run without the Nogging guard, and the Lead asks another specialist if one is needed"],
	["a write to Git's or Beads' own files", "leave Git's own files (hooks, config, refs, index), your Git configuration, the Beads database and the launch snapshot alone; read them only with cat, ls, grep or git, and name what should change in your result"],
	["a write to a path the guard cannot resolve", "write to literal paths, or use the write and edit tools; a target from PATH, a lookup or Git's environment could be the specialist layer"],
	["sed's e or w command", "edit files with the edit tool or `sed -i`; sed's e runs a command and w writes a file the guard cannot see"],
	["sed with a script", "pass the sed script literally, as -e <script> or as its first operand, or a committed file as -f <file>"],
	["git config writing", "read the configuration with `git config --get` or `--list`; a configuration change is the Lead's"],
	["git -c with a setting", "pass only identity or output settings with `git -c` (user.name, color.*, ...)"],
	["a trap", "run the command directly; a trap's text runs later, where the guard cannot judge it"],
	["a program that runs commands", "run the command itself, directly, so the guard can read it"],
	["tar with an option", "run tar without checkpoint actions, filters, compressor programs or scripts"],
	["sort with an option", "sort without --compress-program"],
	["rsync with an option", "copy locally with cp or rsync without -e, --rsh, --rsync-path or a remote host"],
	["man with an option", "read the page with plain `man <page>`, or `man <page> | cat`"],
	["rg with an option", "search without --pre"],
	["a direct Beads database client", "read Beads with `bd show|list|ready|search`; the Lead makes every Beads change"],
	["an environment change that alters what runs", "run the program with the environment it already has; variables such as BASH_ENV, LD_PRELOAD, NODE_OPTIONS or PATH make it load code the guard never sees"],
];

/** Why the file at `path` (from `cwd`) may have been written by a specialist, else undefined. */
export function specialistFileCheck(cwd: string): FileCheck {
	let top: string | undefined | null = null;
	const git = (args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", timeout: 5000,
		env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" }, stdio: ["ignore", "pipe", "ignore"] });
	const toplevel = () => {
		if (top === null) { try { top = physicalPath(git(["rev-parse", "--show-toplevel"]).trim()); } catch { top = undefined; } }
		return top;
	};
	return (path: string) => {
		let target: string;
		try { target = realpathSync(resolve(cwd, path)); } catch { return "does not exist"; }
		try {
			const stat = statSync(target);
			// `python3 dir` runs dir/__main__.py; other runners refuse a directory on their own.
			if (stat.isDirectory()) return existsSync(resolve(target, "__main__.py")) ? specialistFileCheck(cwd)(resolve(target, "__main__.py")) : undefined;
			const root = toplevel();
			if (!root || !(target === root || target.startsWith(root + sep))) {
				return stat.uid === process.getuid?.() ? "lies outside the worktree and belongs to you" : undefined;
			}
			const status = git(["status", "--porcelain=v1", "--ignored", "--untracked-files=all", "--", target]);
			if (!status.trim()) return undefined;
			return /^(\?\?|!!)/.test(status) ? "is not committed" : "differs from what the Lead committed";
		} catch {
			return "cannot be checked";
		}
	};
}

/** True when `inputPath` (from `cwd`) lies in Git's directory: a `.git` path segment, or the repository's Git dirs. */
export function pathInGitDir(inputPath: string, cwd: string): boolean {
	return protectedPaths(cwd)(inputPath, true);
}

/** True when `inputPath` (from `cwd`) lies in a place a specialist never writes:
 * Git's directories, Beads' directory, the Git configuration in its home, the
 * launch snapshot. A path that cannot be resolved counts as inside. */
export function pathProtected(inputPath: string, cwd: string): boolean {
	return protectedPaths(cwd)(inputPath, false);
}

/** pathProtected for many paths from one `cwd`, asking Git for its directories once. */
export function protectedPaths(cwd: string): (inputPath: string, gitOnly?: boolean) => boolean {
	let gitDirs: string[] | undefined;
	const home = process.env.HOME ?? "";
	const config = process.env.XDG_CONFIG_HOME || (home && resolve(home, ".config"));
	const under = (target: string, dir: string) => !!dir && (target === dir || target.startsWith(dir + sep));
	return (inputPath, gitOnly = false) => {
		if (typeof inputPath !== "string" || inputPath === "") return false;
		const expanded = home && /^~(\/|$)/.test(inputPath) ? home + inputPath.slice(1) : inputPath;
		let target: string;
		try { target = physicalPath(resolve(cwd, expanded)); } catch { return true; }
		const segments = target.split(sep);
		if (segments.includes(".git")) return true;
		if (!gitOnly && (segments.includes(".beads") || segments.includes(".gitconfig") || segments.includes("specialist-layer")
			|| segments.some((s) => s.endsWith(".pi-extensions")) || (config && under(target, physicalPath(resolve(config, "git")))))) return true;
		if (gitDirs === undefined) {
			try {
				gitDirs = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"],
					{ cwd, encoding: "utf8", timeout: 5000, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" }, stdio: ["ignore", "pipe", "ignore"] })
					.split("\n").filter(Boolean).map(physicalPath);
			} catch {
				// Not a Git worktree, or Git cannot answer: only the segments count.
				gitDirs = [];
			}
		}
		return gitDirs.some((git) => under(target, git));
	};
}

export function specialistRefusal(hit: string): string {
	const own = SPECIALIST_HIT_ADVICE.find(([start]) => hit.startsWith(start))?.[1] ?? SPECIAL_ADVICE[hit];
	const advice = own ? `${own}; and ${SPECIALIST_ADVICE}` : SPECIALIST_ADVICE;
	return `Nogging specialist role refuses "${hit}": ${LEAD_OWNS}; allowed instead: ${advice}`;
}

/** Why a shell command is refused in this session: the floor always, a specialist's
 * commit and Beads acts in a specialist (`check` judges the files it runs; by
 * default against the process's working directory), the restricted denies under
 * restricted authority. */
export function shellRefusal(command: string, env: Env = process.env, check?: FileCheck,
	protectedPath?: (path: string) => boolean): string | undefined {
	const floor = matchesFloor(command);
	if (floor) return floorRefusal(floor);
	if (specialistRole(env)) {
		const hit = matchesSpecialist(command, check ?? specialistFileCheck(process.cwd()),
			protectedPath ?? protectedPaths(process.cwd()));
		if (hit) return specialistRefusal(hit);
	}
	if (sessionAuthority(env) !== "restricted") return undefined;
	const hit = matchesRestricted(command);
	return hit ? restrictedRefusal(hit) : undefined;
}

const MCP_RESOURCE_TOOLS = new Set(["list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource"]);

/** A tool this session may not call at all: all but read, grep, find and ls when
 * read-only; MCP tools and any tool that is not one of Pi's built-ins when restricted. */
const READ_ONLY_TOOLS = new Set(["read", "grep", "find", "ls"]);
const BUILTIN_TOOLS = new Set(["read", "bash", "edit", "write", "grep", "find", "ls"]);

// Nogging's own Beads tools (nogging-beads.ts, agent-work-context Decision 4) run
// only `nogg bead context|progress|discovery` with argument arrays, and that command
// checks the caller's session, role, Bead, directory and prose itself, so they are
// no way around this guard. The brief never writes: every session may read it, a
// read-only one too. The writes stay closed to a read-only session, a specialist
// (it reports to its Lead), a planner and a loop. The tools are admitted by name: a
// supervised launch loads only Nogging's snapshot, the operator's `pi_extensions` and
// herdr's integration, and any of those could run commands while it loads anyway.
const BEADS_WRITE_TOOLS = new Set(["bead_progress", "bead_discovery"]);

export function beadsToolRefusal(toolName: string, env: Env = process.env): string | undefined {
	if (!BEADS_WRITE_TOOLS.has(toolName)) return undefined;
	if (readOnlySession(env)) {
		return `Nogging read-only session refuses the ${toolName} tool; allowed instead: read the brief with bead_context, and report what you found in your reply`;
	}
	const role = env.NOGG_SESSION_ROLE ?? "";
	if (env.NOGG_SPECIALIST_OF || role === "specialist" || role.startsWith("specialist:")) {
		return `Nogging specialist role refuses the ${toolName} tool: a specialist reports to its Lead; allowed instead: put the progress or the discovery in your result`;
	}
	if (role === "planning" || role === "loop") {
		return `Nogging ${role} session refuses the ${toolName} tool: it writes no execution notes; allowed instead: the Lead of the Bead records them`;
	}
	return undefined;
}

export function toolRefusal(toolName: string, env: Env = process.env): string | undefined {
	if (toolName === "bead_context" || BEADS_WRITE_TOOLS.has(toolName)) return beadsToolRefusal(toolName, env);
	const readOnly = readOnlySession(env);
	// The `specialist` tool runs a child Pi under this guard, with this session's
	// authority and read-only setting (nogging-specialists.ts), so it is no way
	// around them; a specialist itself never delegates.
	if (toolName === "specialist") {
		return specialistRole(env)
			? "Nogging specialist role refuses the specialist tool: a specialist never delegates; allowed instead: do the work yourself, or say in your result that the Lead should ask another specialist"
			: undefined;
	}
	// An allowlist: a tool registered by an extension is refused too.
	if (readOnly && !READ_ONLY_TOOLS.has(toolName)) {
		return `Nogging read-only session refuses the ${toolName} tool; allowed instead: read, grep, find and ls, and report what you found in your reply`;
	}
	const restricted = readOnly || sessionAuthority(env) === "restricted";
	const name = String(toolName).toLowerCase();
	if (restricted && (name.startsWith("mcp__") || MCP_RESOURCE_TOOLS.has(name))) {
		return "Nogging restricted authority refuses MCP tools; allowed instead: the built-in tools, or ask the operator for a trusted session";
	}
	// An allowlist: a tool an extension registers may run commands the guard never sees.
	if (restricted && !BUILTIN_TOOLS.has(toolName)) {
		return `Nogging restricted authority refuses the ${toolName} tool; allowed instead: Pi's built-in tools (read, bash, edit, write, grep, find, ls), or ask the operator for a trusted session`;
	}
	return undefined;
}

// A supervised session loads this file from its launch snapshot, so the CLI
// helper comes from the checkout that launched it (NOGG_SESSION_ROOT).
function helperPath(): string {
	// A specialist child has no session name but loads the same snapshot.
	const root = process.env.NOGG_SESSION_NAME || process.env.NOGG_SPECIALIST_OF ? process.env.NOGG_SESSION_ROOT : undefined;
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

// The planning lock's owner (t3-foundation Decision 1), the same table as
// scripts/lib/openspec_guard.py: the Nogging session, else the T3 thread, else the
// terminal. An environment value is a claim, not proof.
export function callerOwner(env: NodeJS.ProcessEnv = process.env): [string, string | null] {
	if (env.NOGG_SESSION_NAME) return ["session", env.NOGG_SESSION_NAME];
	const thread = (env.T3CODE_THREAD_ID ?? "").trim();
	return thread ? ["t3-thread", thread] : ["terminal", null];
}

export function lockOwner(lock: any): [string, string] | null {
	if (!lock || typeof lock !== "object" || Array.isArray(lock)) return null;
	const { owner_kind: kind, owner_id: owner, session_name: session } = lock;
	const named = (value: unknown): value is string => typeof value === "string" && value.length > 0;
	if (kind === undefined || kind === null) return named(session) ? ["session", session] : null;
	if (kind === "session") {
		return named(session) && (owner === undefined || owner === null || owner === session) ? ["session", session] : null;
	}
	if ((kind === "t3-thread" || kind === "terminal") && !session && typeof owner === "string" && owner.trim()) return [kind, owner];
	return null;
}

// The write decision for `target` (default: the caller checkout's openspec/). The
// execution role, the sentinels and the lock's validity and age come first, then the
// owner table; a lock without an owner admits nobody.
export function openspecWriteVerdict(cwd: string, target?: string, role = process.env.NOGG_SESSION_ROLE ?? "",
	env: NodeJS.ProcessEnv = process.env): { allowed: boolean; reason?: string } {
	// Reuse the CLI's canonical Git/worktree resolver. An absent local locks
	// directory must never hide a closed boundary in the main checkout.
	const no = (reason: string) => ({ allowed: false, reason });
	if (role && role !== "planning") return no(`a ${role} session never writes openspec/`);
	try {
		const state = repositoryState(cwd);
		if (typeof state.locks_dir !== "string" || typeof state.config_path !== "string") return no("the repository state is unreadable");
		for (const sentinel of new Set([resolve(state.locks_dir, "openspec.readonly"),
			resolve(cwd, ".nogging/locks/openspec.readonly")])) {
			try {
				lstatSync(sentinel);
				return no("the read-only sentinel closes openspec/ (no planning lock is open)");
			} catch (error) {
				if (!error || typeof error !== "object" || !("code" in error) || error.code !== "ENOENT") return no("the sentinel is unreadable");
			}
		}
		const config = JSON.parse(readFileSync(state.config_path, "utf8"));
		if (!config || typeof config !== "object" || Array.isArray(config)) return no("the configuration is unreadable");
		const ttl = config.planning_lock_ttl_seconds === undefined ? 7200 : config.planning_lock_ttl_seconds;
		if (typeof ttl !== "number" || !Number.isFinite(ttl) || ttl <= 0) return no("the planning lock lifetime is not configured validly");
		const lock = JSON.parse(readFileSync(resolve(state.locks_dir, "planning.lock"), "utf8"));
		if (!lock || typeof lock !== "object" || Array.isArray(lock)
			|| !Number.isInteger(lock.pid) || lock.pid <= 0
			|| typeof lock.host !== "string" || !lock.host.trim()
			|| typeof lock.created_at !== "string"
			|| !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(lock.created_at)) return no("the planning lock is malformed");
		const created = Date.parse(lock.created_at);
		const age = Date.now() - created;
		if (!(Number.isFinite(created) && age >= 0 && age < ttl * 1000)) return no("the planning lock is stale and confers nothing");
		const owner = lockOwner(lock);
		const held = `the planning lock is held by ${owner ? owner.join(" ") : "no owner"} in ${lock.checkout ?? "an unnamed checkout"}`;
		if (typeof lock.session_name === "string" ? lock.session_name.length > 0 : Boolean(lock.session_name)) {
			if (!owner || owner[0] !== "session") return no("the planning lock names no owner it can prove (its owner_kind contradicts its session); run plan-end, then plan-begin");
			const refused = no(`${held}; only its owning session writes there`);
			if (lock.session_name !== env.NOGG_SESSION_NAME
				|| lock.session_root !== resolve(env.NOGG_SESSION_ROOT ?? state.main_checkout)
				|| typeof lock.pid_start !== "string") return refused;
			const sessionConfig = JSON.parse(readFileSync(resolve(lock.session_root, ".nogging/config.json"), "utf8"));
			const session = JSON.parse(readFileSync(resolve(lock.session_root,
				sessionConfig.session_state_dir ?? ".nogging/state/sessions", lock.session_name + ".json"), "utf8"));
			if (lock.host !== hostname() || session.host !== lock.host
				|| session.name !== lock.session_name || session.role !== "planning"
				|| !["starting", "running", "idle"].includes(session.state)
				|| session.session_pid !== lock.pid || session.session_pid_start !== lock.pid_start
				|| resolve(session.working_dir) !== resolve(state.checkout_root)) return refused;
			const stat = readFileSync(`/proc/${lock.pid}/stat`, "utf8");
			if (stat.slice(stat.lastIndexOf(")") + 2).trim().split(/\s+/)[19] !== lock.pid_start) return refused;
			return { allowed: true };
		}
		if (env.NOGG_SESSION_NAME) return no(`${held}; only that owner writes openspec/`);
		if (!owner) return no("the planning lock names no owner (an older plan-begin took it); run plan-end, then plan-begin");
		if (owner[0] === "session") return no(`${held}; only that session writes openspec/`);
		const caller = callerOwner(env);
		if (caller[0] !== owner[0] || (owner[0] === "t3-thread" && caller[1] !== owner[1])) return no(`${held}; only its owner writes openspec/`);
		if (lock.host !== hostname()) return no(`${held} on host ${lock.host}, not this host`);
		if (typeof lock.checkout !== "string" || !lock.checkout) return no(`${held}, but the lock names no checkout; run plan-end, then plan-begin`);
		const scope = physicalPath(resolve(lock.checkout, "openspec"));
		const aimed = physicalPath(resolve(cwd, target ?? resolve(state.checkout_root, "openspec")));
		if (aimed !== scope && !aimed.startsWith(scope + sep)) return no(`${held}; its owner writes only that checkout's openspec/`);
		return { allowed: true };
	} catch {
		return no("the planning ownership cannot be established");
	}
}

export function openspecBoundaryOpen(cwd: string, role = process.env.NOGG_SESSION_ROLE ?? "", target?: string): boolean {
	return openspecWriteVerdict(cwd, target, role).allowed;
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

// The Pi public search key (the removed `web_search`, t3-remove-console Decision 4) stays closed to
// agents: it is the owner's own provider credential and nothing reads it any more. The guard stays
// so that the key file the owner may still hold is never read through a tool. It is closed like the
// Console state: the persistent key file (`~/.config/nogging/pi-search.key`, or the file
// NOGG_PI_SEARCH_KEY_FILE names, a path the launcher passes for this check only), its setting,
// and the per-launch runtime directory beside NOGG_PI_RESEARCH_SOCKET where the broker's one-read
// key copy briefly lives. A file tool's path is resolved through links and refused when it is the
// key file (or its link target) or lies in the runtime directory. A shell command is matched by
// its text, deliberately over-inclusively: the key file's name, its configured path and link target,
// the setting's name, the
// runtime directory's name, `.config/nogging`, and a glob right under `.config/`. Connecting to
// the broker socket stays allowed: it can only ask the Console owner. Without OS isolation this
// is no boundary against another process of the same user; it keeps the model from reading the
// key through its own tools.
const SEARCH_KEY_TEXT = /pi-search\.key|\bNOGG_PI_SEARCH_KEY_FILE\b|nogg-pi-search\.|\.config[\\/]+(nogging(?![\w.-])|[^\s\\/]*[*?[{])/;
const SEARCH_KEY_REASON = "the Pi search key and its setting are the owner's provider credential and are closed to agents (Nogging guard); no Nogging tool uses them any more";

/** The physical paths a session's search key may have: the configured file and its link target. */
export function searchKeyPaths(env: Record<string, string | undefined> = process.env): string[] {
	const fallback = resolve(env.XDG_CONFIG_HOME || resolve(env.HOME || "/nonexistent", ".config"), "nogging/pi-search.key");
	const paths = new Set<string>();
	for (const path of [env.NOGG_PI_SEARCH_KEY_FILE, fallback]) {
		if (!path) continue;
		paths.add(resolve(path));
		try { paths.add(physicalPath(resolve(path))); } catch { /* an unresolvable path is still named */ }
	}
	return [...paths];
}

export function namesSearchKey(text: string, env: Record<string, string | undefined> = process.env): boolean {
	if (typeof text !== "string") return false;
	if (SEARCH_KEY_TEXT.test(text)) return true;
	// A configured key file is named by its path and by the path its link resolves to.
	if (env.NOGG_PI_SEARCH_KEY_FILE && searchKeyPaths(env).some((path) => path !== "/" && text.includes(path))) return true;
	const socket = env.NOGG_PI_RESEARCH_SOCKET;
	return !!socket && text.includes(dirname(socket));
}

export function pathIsSearchKey(inputPath: string, cwd: string, env: Record<string, string | undefined> = process.env): boolean {
	if (typeof inputPath !== "string" || inputPath === "") return false;
	try {
		const target = physicalPath(resolve(cwd, inputPath));
		if (searchKeyPaths(env).includes(target)) return true;
		const socket = env.NOGG_PI_RESEARCH_SOCKET;
		if (socket) {
			const runtime = physicalPath(dirname(resolve(socket)));
			if (target === runtime || target.startsWith(runtime + sep)) return true;
		}
		return false;
	} catch {
		// A path that cannot be resolved cannot be shown not to be the key.
		return true;
	}
}

/** True when a tool call names the search key: a shell command by its text, any other tool by its paths. */
export function touchesSearchKey(toolName: string, input: Record<string, unknown>, cwd: string,
	env: Record<string, string | undefined> = process.env): boolean {
	if (!input || typeof input !== "object") return false;
	if (toolName === "bash") return namesSearchKey(input.command as string, env);
	const values: unknown[] = [];
	for (const [key, value] of Object.entries(input)) {
		if (PATH_KEYS.has(key)) values.push(...(Array.isArray(value) ? value : [value]));
		else if (key === "pattern" && toolName === "find" && namesSearchKey(value as string, env)) return true;
	}
	return values.some((value) => typeof value === "string" && value !== "" && pathIsSearchKey(value, cwd, env));
}

// A supervised Pi session's inbox (`<sessions dir>/<name>.pi-inbox/`) and the
// session state beside it are written only by Nogging: a message an agent wrote
// there would reach a session as if the operator had sent it (pi-harness-parity
// Decision 7). A file tool's write is refused when its path, resolved through
// links, lies in a `*.pi-inbox` directory, in `.nogging/state/sessions/`, or in
// this session's own sessions directory. A shell command is matched by its text:
// any command naming an inbox or NOGG_PI_INBOX, and one naming the sessions
// directory together with a write (a redirection, tee, cp, mv, ln, rm, touch,
// sed -i and the like). Reading the session state stays allowed. This stops the
// accidental and the naive write; it is no boundary against a determined
// process of the same user, which could also type into the pane.
const INBOX_TEXT = /\.pi-inbox(?![\w-])|\bNOGG_PI_INBOX\b/;
const SESSION_STATE_TEXT = /\.nogging[\\/]+state[\\/]+sessions(?![\w.-])|(^|[\s"'`=:(\\/])(\.\/)?state[\\/]+sessions(?![\w.-])/;
const SHELL_WRITE = /(^|[^0-9&>])>{1,2}(?!&)|\b(tee|cp|mv|ln|rm|rmdir|touch|truncate|install|rsync|chmod|mkdir|unlink|dd)\b|\bsed\b[^|;&]*\s-i/;
const SESSION_STATE_SEGMENTS = [".nogging", "state", "sessions"];
const INBOX_REASON = "the Pi inbox and the session state are written only by Nogging (Nogging guard); allowed instead: ./scripts/nogg session send <name> <message>, or read the state";

export function pathInSessionState(inputPath: string, cwd: string): boolean {
	if (typeof inputPath !== "string" || inputPath === "") return false;
	try {
		const target = physicalPath(resolve(cwd, inputPath));
		const parts = target.split(sep);
		if (parts.some((part) => part.endsWith(".pi-inbox"))) return true;
		if (parts.some((_, i) => SESSION_STATE_SEGMENTS.every((segment, j) => parts[i + j] === segment))) return true;
		const own = process.env.NOGG_PI_INBOX;
		if (own) {
			const sessions = physicalPath(dirname(resolve(own)));
			if (target === sessions || target.startsWith(sessions + sep)) return true;
		}
		return false;
	} catch {
		// A path that cannot be resolved cannot be shown to lie outside the state.
		return true;
	}
}

/** True when a tool call would write a Pi inbox or the session state (see INBOX_TEXT above). */
export function writesSessionState(toolName: string, input: Record<string, unknown>, cwd: string): boolean {
	if (!input || typeof input !== "object") return false;
	if (toolName === "bash") {
		const command = input.command;
		if (typeof command !== "string") return false;
		return INBOX_TEXT.test(command) || (SESSION_STATE_TEXT.test(command) && SHELL_WRITE.test(command));
	}
	if (toolName !== "write" && toolName !== "edit") return false;
	return pathInSessionState(input.path as string, cwd);
}

export default function (pi: ExtensionAPI) {
	pi.on("tool_call", async (event, ctx) => {
		try {
			return await decide(event, ctx);
		} catch (error) {
			// A guard that cannot decide refuses: it never lets a call through by failing.
			return { block: true, reason: `Nogging guard failed closed (${error instanceof Error ? error.message : String(error)}); allowed instead: retry the call, or signal blocked naming this error` };
		}
	});
}

// biome-ignore lint/suspicious/noExplicitAny: Pi's event and context types
async function decide(event: any, ctx: any): Promise<{ block: true; reason: string } | undefined> {
	if (touchesConsoleState(event.toolName, event.input as Record<string, unknown>, ctx.cwd)) {
		if (ctx.hasUI) ctx.ui.notify("Nogging guard blocked a call that names the Console state", "warning");
		return { block: true, reason: CONSOLE_STATE_REASON };
	}
	if (touchesSearchKey(event.toolName, event.input as Record<string, unknown>, ctx.cwd)) {
		if (ctx.hasUI) ctx.ui.notify("Nogging guard blocked a call that names the Pi search key", "warning");
		return { block: true, reason: SEARCH_KEY_REASON };
	}
	if (writesSessionState(event.toolName, event.input as Record<string, unknown>, ctx.cwd)) {
		if (ctx.hasUI) ctx.ui.notify("Nogging guard blocked a write to a Pi inbox or the session state", "warning");
		return { block: true, reason: INBOX_REASON };
	}
	const refused = toolRefusal(event.toolName);
	if (refused) {
		if (ctx.hasUI) ctx.ui.notify(`Nogging guard blocked the ${event.toolName} tool`, "warning");
		return { block: true, reason: refused };
	}
	if (event.toolName === "bash") {
		const command = event.input.command as string;
		const check = specialistRole() ? specialistFileCheck(ctx.cwd) : undefined;
		const protectedPath = protectedPaths(ctx.cwd);
		const reason = shellRefusal(command, process.env, check, protectedPath);
		if (reason) {
			const hit = matchesFloor(command);
			const special = !hit && check ? matchesSpecialist(command, check, protectedPath) : undefined;
			if (ctx.hasUI) ctx.ui.notify(hit ? `Nogging floor blocked: ${hit}`
				: special ? `Nogging specialist role blocked: ${special}`
				: `Nogging restricted authority blocked: ${matchesRestricted(command)}`, "warning");
			return { block: true, reason };
		}
		return undefined;
	}
	if (event.toolName === "write" || event.toolName === "edit") {
		const path = event.input.path as string;
		// A hook or a config entry in Git's directory would run, or commit, outside the
		// guard; the Beads database, the Git configuration and the snapshot likewise.
		if (specialistRole() && pathProtected(path, ctx.cwd)) {
			if (ctx.hasUI) ctx.ui.notify(`Nogging specialist role blocked a write to Git's or Beads' own files: ${path}`, "warning");
			return { block: true, reason: specialistRefusal("a write to Git's or Beads' own files") };
		}
		const verdict = openspecWriteVerdict(ctx.cwd, path);
		let allowed = verdict.allowed;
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
			return { block: true, reason: `Nogging write boundary: openspec/ opens only for the planning lock owner${verdict.reason ? ` (${verdict.reason})` : ""}; allowed instead: record a discovery note on your Bead` };
		}
		return undefined;
	}
	return undefined;
}
