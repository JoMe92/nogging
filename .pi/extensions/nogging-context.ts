/**
 * Nogging context extension for Pi (pi-harness-parity design Decisions 3, 13, 14).
 *
 * Gives a Pi session the project context Claude and Codex sessions get:
 *
 * - Beads priming. `bd prime` runs at every session start (startup, resume,
 *   reload, new, fork) and again after each compaction, bounded to 10 s and
 *   32 KiB. Its output, together with every `.claude/rules/*.md` that has no
 *   `paths:`, reaches the model as one custom message: through
 *   `before_agent_start` for the next run, or straight away when a compaction
 *   happened inside a run. A `context` handler keeps only the newest such
 *   message in every request, so a later prime replaces an earlier one instead
 *   of stacking. A failure, a timeout or a missing `bd` adds nothing and never
 *   holds a run up longer than the bound, like Claude's advisory SessionStart hook.
 * - The task brief (agent-work-context design Decision 5). In a supervised
 *   session (`NOGG_SESSION_NAME` set) of a checkout with `scripts/nogg`,
 *   `scripts/nogg bead context --hook pi` runs beside `bd prime`, under the same
 *   bounds, and its text joins the same message, so the brief comes back after a
 *   compaction or a resume once and replaces the earlier copy. It reads the
 *   session's Bead from its record and prints nothing for a session without one,
 *   the same brief Claude's and Codex's `SessionStart` hooks print.
 * - Path rules. A `.claude/rules/*.md` whose `paths:` globs match the path of a
 *   `read`, `edit` or `write` call, taken relative to the checkout root, is
 *   appended to the first such result of the session, and once more after each
 *   compaction. A call the guard blocks produces no result, so it uses nothing up.
 *
 * Inert in a Pi child of another runtime (`NOGG_SESSION_AGENT` set and not
 * `pi`) and in a specialist child. It keeps no process-global "already loaded"
 * marker: a supervised launch passes it exactly once, it starts nothing before
 * `session_start`, and `session_shutdown` (idempotent) kills a running `bd` or brief and
 * clears its timer, so after `/reload` exactly one priming is active.
 *
 * Plain erasable TypeScript with Node built-ins only, like the guard and the
 * lifecycle extension. The exported helpers and `createContextExtension` exist
 * for the offline tests (scripts/pi-context.test.sh), which inject the process
 * spawner and the clock.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const PRIME_TIMEOUT_MS = 10_000;
export const PRIME_LIMIT_BYTES = 32 * 1024;
export const CUSTOM_TYPE = "nogging-context";
export const BRIEF_ARGS = ["bead", "context", "--hook", "pi"];
const RULE_TOOLS = new Set(["read", "edit", "write"]);

type Env = Record<string, string | undefined>;
type Clock = {
	setTimeout: (fn: () => void, ms: number) => unknown;
	clearTimeout: (timer: any) => void;
};
export type ContextOptions = {
	env?: Env;
	spawn?: (file: string, args: string[], options: Record<string, unknown>) => any;
	clock?: Clock;
	timeoutMs?: number;
	limitBytes?: number;
};
export type Rule = { file: string; globs: string[]; matchers: RegExp[]; body: string };
type Prime = { generation: number; text: Promise<string | undefined>; cancel: () => void; claimed: boolean };

/** True where the extension must stay silent: a child of another runtime, or a specialist child. */
export function isInert(env: Env): boolean {
	const agent = env.NOGG_SESSION_AGENT;
	if (agent && agent !== "pi") return true;
	if (env.NOGG_SPECIALIST_OF) return true;
	return !env.NOGG_SESSION_NAME && (env.NOGG_SESSION_ROLE ?? "").startsWith("specialist:");
}

function splitTopLevel(text: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let current = "";
	for (const c of text) {
		if (c === "{") depth++;
		if (c === "}") depth = Math.max(0, depth - 1);
		if (c === "," && depth === 0) {
			parts.push(current);
			current = "";
		} else current += c;
	}
	parts.push(current);
	return parts;
}

function globSource(glob: string): string {
	let out = "";
	for (let i = 0; i < glob.length; i++) {
		const c = glob[i];
		if (c === "*") {
			if (glob[i + 1] === "*") {
				const segmentStart = i === 0 || glob[i - 1] === "/";
				i++;
				if (segmentStart && glob[i + 1] === "/") {
					out += "(?:.*/)?";
					i++;
				} else out += ".*";
			} else out += "[^/]*";
		} else if (c === "?") out += "[^/]";
		else if (c === "{") {
			let depth = 0;
			let end = -1;
			for (let j = i; j < glob.length; j++) {
				if (glob[j] === "{") depth++;
				if (glob[j] === "}" && --depth === 0) { end = j; break; }
			}
			if (end < 0) { out += "\\{"; continue; }
			out += "(?:" + splitTopLevel(glob.slice(i + 1, end)).map(globSource).join("|") + ")";
			i = end;
		} else if (c === "[") {
			const end = glob.indexOf("]", i + 2);
			if (end < 0) { out += "\\["; continue; }
			const body = glob.slice(i + 1, end).replace(/\\/g, "\\\\");
			out += "[" + (body.startsWith("!") ? "^" + body.slice(1) : body) + "]";
			i = end;
		} else out += /[.+^$()|\\\]]/.test(c) ? "\\" + c : c;
	}
	return out;
}

/** A `paths:` glob as an anchored RegExp over a checkout-relative path with `/` separators. */
export function globToRegExp(glob: string): RegExp {
	return new RegExp("^" + globSource(glob.trim().replace(/^\.\//, "").replace(/^\/+/, "")) + "$");
}

function unquote(value: string): string {
	const v = value.trim();
	return /^(["']).*\1$/.test(v) ? v.slice(1, -1) : v;
}

/** One rule file: its `paths:` globs (none means it applies everywhere) and its body. */
export function parseRule(file: string, text: string): Rule {
	const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
	const end = lines[0]?.trim() === "---" ? lines.findIndex((l, i) => i > 0 && l.trim() === "---") : -1;
	if (end < 0) return { file, globs: [], matchers: [], body: text.trim() };
	const globs: string[] = [];
	let inPaths = false;
	for (const line of lines.slice(1, end)) {
		const key = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
		if (key) {
			inPaths = key[1] === "paths";
			const inline = key[2].trim();
			if (inPaths && inline) globs.push(...splitTopLevel(inline.replace(/^\[(.*)\]$/, "$1")).map(unquote));
			continue;
		}
		const item = /^\s*-\s*(.+)$/.exec(line);
		if (inPaths && item) globs.push(unquote(item[1]));
	}
	const kept = globs.filter((g) => g !== "");
	return { file, globs: kept, matchers: kept.map(globToRegExp), body: lines.slice(end + 1).join("\n").trim() };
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

function inBeadsWorkspace(cwd: string): boolean {
	for (let dir = resolve(cwd); ; dir = dirname(dir)) {
		try { if (statSync(join(dir, ".beads")).isDirectory()) return true; } catch { /* keep looking */ }
		if (dirname(dir) === dir) return false;
	}
}

/** Every readable `.claude/rules/*.md` of the checkout, in name order. */
export function loadRules(root: string): Rule[] {
	const dir = join(root, ".claude", "rules");
	let names: string[] = [];
	try { names = readdirSync(dir).filter((n) => n.endsWith(".md")).sort(); } catch { return []; }
	const rules: Rule[] = [];
	for (const name of names) {
		try { rules.push(parseRule(`.claude/rules/${name}`, readFileSync(join(dir, name), "utf8"))); } catch { /* unreadable: skip */ }
	}
	return rules.filter((r) => r.body !== "");
}

/** A tool's path relative to the checkout root with `/` separators, or undefined outside it. */
export function checkoutPath(root: string, cwd: string, input: unknown): string | undefined {
	if (typeof input !== "string" || input.trim() === "") return undefined;
	const target = physicalPath(resolve(cwd, input.replace(/^@/, "")));
	const rel = relative(root, target);
	if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return undefined;
	return rel.split(/[\\/]/).join("/");
}

/** The checkout's `scripts/nogg` for the task brief: only in a supervised session, else undefined. */
export function briefCommand(root: string, env: Env): string | undefined {
	if (!env.NOGG_SESSION_NAME) return undefined;
	const nogg = join(root, "scripts", "nogg");
	return existsSync(nogg) ? nogg : undefined;
}

/** Runs `file args`: its stdout, cut at the byte limit, or undefined on any failure or the timeout. */
function runBounded(file: string, args: string[], cwd: string, env: Env, spawn: NonNullable<ContextOptions["spawn"]>, clock: Clock, timeoutMs: number, limit: number) {
	let settle: (value: string | undefined) => void = () => {};
	const promise = new Promise<string | undefined>((r) => { settle = r; });
	let settled = false;
	let timer: unknown;
	let child: any;
	const chunks: Buffer[] = [];
	let size = 0;
	const done = (value: string | undefined) => {
		if (settled) return;
		settled = true;
		if (timer !== undefined) clock.clearTimeout(timer);
		timer = undefined;
		settle(value);
	};
	const kill = () => { try { child?.kill?.("SIGKILL"); } catch { /* already gone */ } };
	const text = (truncated: boolean) => {
		let out = new TextDecoder("utf-8").decode(Buffer.concat(chunks));
		const command = [basename(file), ...args].join(" ");
		if (truncated) out = out.replace(/\uFFFD+$/, "") + `\n\n[${command} output cut at ${Math.round(limit / 1024)} KiB; run \`${command}\` for the rest]`;
		return out;
	};
	try {
		child = spawn(file, args, { cwd, env, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
	} catch {
		done(undefined);
		return { promise, cancel: () => {} };
	}
	timer = clock.setTimeout(() => { kill(); done(undefined); }, timeoutMs);
	(timer as any)?.unref?.();
	child.on?.("error", () => done(undefined));
	child.stdout?.on?.("error", () => {});
	child.stdout?.on?.("data", (chunk: unknown) => {
		if (settled) return;
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
		if (size + buf.length > limit) {
			chunks.push(buf.subarray(0, limit - size));
			size = limit;
			kill();
			done(text(true));
			return;
		}
		chunks.push(buf);
		size += buf.length;
	});
	child.on?.("close", (code: number | null) => done(code === 0 ? text(false) : undefined));
	return { promise, cancel: () => { kill(); done(undefined); } };
}

/** The priming message text: the `bd prime` output, the rules without `paths:` and the task brief, or undefined. */
export function primeText(bdOutput: string | undefined, rules: Rule[], brief?: string): string | undefined {
	const parts: string[] = [];
	if (bdOutput && bdOutput.trim()) parts.push(bdOutput.trim());
	for (const rule of rules) if (!rule.globs.length) parts.push(`## Project rule ${rule.file}\n\n${rule.body}`);
	if (brief && brief.trim()) parts.push(brief.trim());
	if (!parts.length) return undefined;
	return ["# Nogging session context (bd prime, project rules and the task brief; replaces any earlier copy)", ...parts].join("\n\n");
}

const isPrime = (m: any) => m?.role === "custom" && m?.customType === CUSTOM_TYPE;

export function createContextExtension(options: ContextOptions = {}) {
	const env = options.env ?? process.env;
	const spawn = options.spawn ?? (nodeSpawn as unknown as NonNullable<ContextOptions["spawn"]>);
	const clock: Clock = options.clock ?? { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t) };
	const timeoutMs = options.timeoutMs ?? PRIME_TIMEOUT_MS;
	const limit = options.limitBytes ?? PRIME_LIMIT_BYTES;

	return function (pi: ExtensionAPI) {
		if (isInert(env)) return;
		const api = pi as any;
		let open = false;
		let root = "";
		let rules: Rule[] = [];
		let generation = 0;
		let job: Prime | undefined;
		const given = new Set<string>();

		const message = (text: string, gen: number) => ({ customType: CUSTOM_TYPE, content: text, display: false, details: { generation: gen } });
		const idle = (ctx: any) => { try { return ctx?.isIdle?.() !== false; } catch { return true; } };

		const startPrime = (ctx: any) => {
			job?.cancel();
			const cwd = typeof ctx?.cwd === "string" ? ctx.cwd : process.cwd();
			const nothing = { promise: Promise.resolve(undefined), cancel: () => {} };
			const prime = inBeadsWorkspace(cwd) ? runBounded("bd", ["prime"], cwd, env, spawn, clock, timeoutMs, limit) : nothing;
			const nogg = briefCommand(root, env);
			const brief = nogg ? runBounded(nogg, BRIEF_ARGS, cwd, env, spawn, clock, timeoutMs, limit) : nothing;
			const text = Promise.all([prime.promise, brief.promise]).then(([out, task]) => primeText(out, rules, task));
			const cancel = () => { prime.cancel(); brief.cancel(); };
			const current: Prime = { generation: ++generation, text, cancel, claimed: false };
			job = current;
			// A prime that is ready while a run is active (a compaction inside the run)
			// joins that run now; otherwise the next run's before_agent_start takes it.
			current.text.then((text) => {
				if (!open || job !== current || current.claimed || !text || idle(ctx)) return;
				current.claimed = true;
				api.sendMessage(message(text, current.generation), { triggerTurn: false });
			}).catch(() => {});
		};

		const on = (event: string, handler: (event: any, ctx: any) => unknown) => {
			api.on(event, async (e: any, ctx: any) => {
				try { return await handler(e, ctx); } catch { return undefined; }
			});
		};

		on("session_start", (_event, ctx) => {
			open = true;
			root = checkoutRoot(typeof ctx?.cwd === "string" ? ctx.cwd : process.cwd());
			rules = loadRules(root);
			given.clear();
			startPrime(ctx);
		});

		on("session_compact", (_event, ctx) => {
			if (!open) return;
			given.clear();
			startPrime(ctx);
		});

		on("before_agent_start", async () => {
			const current = job;
			if (!open || !current || current.claimed) return undefined;
			current.claimed = true;
			const text = await current.text;
			if (!open || job !== current || !text) return undefined;
			return { message: message(text, current.generation) };
		});

		// Only the newest prime is sent: an earlier one is replaced, never stacked.
		on("context", (event) => {
			const messages = event?.messages;
			if (!Array.isArray(messages)) return undefined;
			let last = -1;
			messages.forEach((m: any, i: number) => { if (isPrime(m)) last = i; });
			if (last < 0) return undefined;
			const kept = messages.filter((m: any, i: number) => !isPrime(m) || i === last);
			return kept.length === messages.length ? undefined : { messages: kept };
		});

		on("tool_result", (event, ctx) => {
			if (!open || event?.parentToolCallId || !RULE_TOOLS.has(event?.toolName)) return undefined;
			const path = checkoutPath(root, typeof ctx?.cwd === "string" ? ctx.cwd : root, event?.input?.path);
			if (!path) return undefined;
			const due = rules.filter((r) => r.matchers.length && !given.has(r.file) && r.matchers.some((m) => m.test(path)));
			if (!due.length) return undefined;
			for (const rule of due) given.add(rule.file);
			const text = due.map((r) => `[Nogging path rule ${r.file}, for ${path}]\n\n${r.body}`).join("\n\n");
			return { content: [...(Array.isArray(event.content) ? event.content : []), { type: "text", text }], structuredContent: event.structuredContent };
		});

		on("session_shutdown", () => {
			open = false;
			job?.cancel();
			job = undefined;
			given.clear();
		});
	};
}

export default createContextExtension();
