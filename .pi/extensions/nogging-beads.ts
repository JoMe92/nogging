/**
 * Nogging Beads tools for Pi (agent-work-context design Decision 4).
 *
 * A supervised Pi session gets the task brief and the validated Beads writes as
 * tools, limited by its role:
 *
 * | Role                                      | bead_context        | bead_progress | bead_discovery |
 * | ----------------------------------------- | ------------------- | ------------- | -------------- |
 * | lead                                      | own Bead            | own Bead      | own Bead       |
 * | planning                                  | any Bead, read-only | no            | no             |
 * | specialist child, specialist, read-only, loop | own (parent's) Bead | no        | no             |
 *
 * A session that holds no Bead (a loop, as launched today) gets no tool.
 *
 * Each tool runs the matching command (`nogg bead context`, `nogg bead progress`,
 * `nogg bead discovery`, scripts/lib/bead_writes.py) of the checkout that
 * launched the session (NOGG_SESSION_ROOT), through `pi.exec` with an argument
 * array, never a shell; the command checks the caller, its Bead, its directory
 * and the prose again, so this table only decides what the model is offered.
 * Each result is the command's text, cut at 16 KiB.
 *
 * The role comes from the session record (`<root>/.nogging/state/sessions/<name>.json`)
 * and the launcher's environment together; either one restricting restricts. A
 * specialist child has no NOGG_SESSION_NAME: it takes its parent's record,
 * named by NOGG_SPECIALIST_OF, for the parent's Bead. Inert outside a supervised
 * session, in a Pi child of another runtime, for the Orchestration Agent and
 * whenever the record is unreadable or no longer live, or the helper is missing. Following pi-harness-parity
 * Decision 14, it keeps no process-global marker: the tools are registered on
 * `session_start`, once per load, and `session_shutdown` (idempotent) aborts a
 * running command, so after `/reload` exactly one set is active.
 *
 * Plain erasable TypeScript with Node built-ins only, like the other Nogging
 * extensions. `createBeadsExtension` and the exported helpers exist for the
 * offline tests (scripts/pi-beads-tools.test.sh), which drive a fake `pi`.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const RESULT_LIMIT_BYTES = 16 * 1024;
// Above `nogg bead`'s own 20 s bound on `bd` (scripts/nogg BEAD_WRITE_BD_TIMEOUT), so a
// slow tracker is ended, and reported, by the command; the tool's bound is the backstop.
export const EXEC_TIMEOUT_MS = 45_000;
export const TOOL_NAMES = ["bead_context", "bead_progress", "bead_discovery"] as const;
export const SECTIONS = ["bead", "task", "requirements", "non-goals", "dependencies",
	"discoveries", "rules", "progress", "checks", "next-step"];
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const BEAD_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ACTIVE_STATES = new Set(["starting", "running", "idle"]);
const active = (record: any) => ACTIVE_STATES.has(record?.state);

type Env = Record<string, string | undefined>;
/** What this Pi process is offered: the brief of its own Bead or of any, and whether it may write. */
export type Grant = { session: string; context: "own" | "any"; bead?: string; write: boolean };
export type BeadsOptions = { env?: Env };

/** The session record `name` in the checkout `root`, or undefined. */
export function readSessionRecord(root: string, name: string): any {
	if (!NAME_RE.test(name)) return undefined;
	try {
		let dir = ".nogging/state/sessions";
		try {
			const config = JSON.parse(readFileSync(resolve(root, ".nogging/config.json"), "utf8"));
			if (typeof config?.session_state_dir === "string" && config.session_state_dir) dir = config.session_state_dir;
		} catch { /* the default store */ }
		const record = JSON.parse(readFileSync(resolve(root, dir, `${name}.json`), "utf8"));
		return record && typeof record === "object" && record.name === name ? record : undefined;
	} catch {
		return undefined;
	}
}

const specialistRole = (role: unknown) => typeof role === "string" && (role === "specialist" || role.startsWith("specialist:"));

/** The tools this process gets by the role table, or undefined where the extension stays inert. */
export function grantFor(env: Env, read: (name: string) => any): Grant | undefined {
	const agent = env.NOGG_SESSION_AGENT;
	if (agent && agent !== "pi") return undefined;
	const name = env.NOGG_SESSION_NAME;
	const parent = env.NOGG_SPECIALIST_OF;
	if (!name) {
		// A specialist child: its parent's Bead, to read only.
		if (!parent) return undefined;
		const record = read(parent);
		const bead = record?.bead_id;
		if (typeof bead !== "string" || !BEAD_RE.test(bead) || record?.role !== "lead" || !active(record)) return undefined;
		return { session: parent, context: "own", bead, write: false };
	}
	const record = read(name);
	if (!record || !active(record)) return undefined;
	const role = typeof record.role === "string" ? record.role : "";
	const envRole = env.NOGG_SESSION_ROLE ?? role;
	if (role === "orchestrator" || envRole === "orchestrator") return undefined;
	if (role === "planning" || envRole === "planning") {
		return role === envRole ? { session: name, context: "any", write: false } : undefined;
	}
	const bead = record.bead_id;
	if (typeof bead !== "string" || !BEAD_RE.test(bead)) return undefined;
	const readOnly = env.NOGG_SESSION_READ_ONLY === "1" || record.read_only === true;
	const write = role === "lead" && envRole === "lead" && !readOnly && !parent
		&& !specialistRole(role) && !specialistRole(envRole);
	return { session: name, context: "own", bead, write };
}

/** `text` cut at `limit` UTF-8 bytes on a character boundary, with a note saying so. */
export function capResult(text: string, limit = RESULT_LIMIT_BYTES, hint = ""): string {
	const bytes = Buffer.from(text, "utf8");
	if (bytes.length <= limit) return text;
	const cut = new TextDecoder("utf-8").decode(bytes.subarray(0, limit)).replace(/�+$/, "");
	return `${cut}\n\n[cut at ${Math.round(limit / 1024)} KiB${hint ? `; ${hint}` : ""}]`;
}

const SECTION_PARAM = { type: "string", enum: SECTIONS, description: "Only this section of the brief." };
const FULL_PARAM = { type: "boolean", description: "Lift the brief's 40-line excerpt limit (the result stays cut at 16 KiB)." };

export function createBeadsExtension(options: BeadsOptions = {}) {
	const env = options.env ?? process.env;
	return function (pi: ExtensionAPI) {
		if (!env.NOGG_SESSION_NAME && !env.NOGG_SPECIALIST_OF) return;
		const api = pi as any;
		let open = false;
		let registered = false;
		let grant: Grant | undefined;
		let helper = "";
		const running = new Set<AbortController>();

		const run = async (args: string[], ctx: any, signal: AbortSignal | undefined, okCodes: number[], hint: string) => {
			if (!open) throw new Error("the Nogging session has ended; the Beads tools are closed");
			const controller = new AbortController();
			const abort = () => controller.abort();
			if (signal?.aborted) throw new Error(`nogg bead ${args[0]} was cancelled before it ran; nothing was written`);
			signal?.addEventListener?.("abort", abort, { once: true });
			running.add(controller);
			try {
				const cwd = typeof ctx?.cwd === "string" ? ctx.cwd : process.cwd();
				const done = await api.exec("python3", [helper, "bead", ...args], { cwd, timeout: EXEC_TIMEOUT_MS, signal: controller.signal });
				const said = [done?.stdout, done?.stderr].filter((s: unknown) => typeof s === "string" && s.trim()).join("\n").trim();
				if (done?.killed) {
					const check = args[0] === "context" ? "" : `; the note may or may not be on ${args[1]}: read bead_context with section ${args[0] === "progress" ? "progress" : "discoveries"} before writing it again`;
					throw new Error(capResult(`nogg bead ${args[0]} stopped after ${EXEC_TIMEOUT_MS / 1000} s or was cancelled${check}${said ? `: ${said}` : ""}`));
				}
				if (!okCodes.includes(done?.code)) throw new Error(capResult(said || `nogg bead ${args[0]} exited ${done?.code}`));
				return { content: [{ type: "text" as const, text: capResult(said, RESULT_LIMIT_BYTES, hint) }], details: { exitCode: done.code } };
			} finally {
				running.delete(controller);
				signal?.removeEventListener?.("abort", abort);
			}
		};

		const register = (g: Grant) => {
			const own = g.context === "own";
			api.registerTool({
				name: "bead_context",
				label: "Bead brief",
				description: own
					? `Read the sourced task brief of your Bead ${g.bead} (\`nogg bead context\`): the Bead, its task, the cited design and requirements, non-goals, dependencies, discoveries, rules, the newest progress note, the test runs and the next step. Read-only.`
					: "Read the sourced task brief of any Bead (`nogg bead context <id>`): the Bead, its task, the cited design and requirements, non-goals, dependencies, discoveries, rules, progress, test runs and next step. Read-only.",
				promptSnippet: own ? `bead_context: the task brief of your Bead ${g.bead}` : "bead_context: the task brief of a Bead",
				parameters: {
					type: "object",
					properties: own ? { section: SECTION_PARAM, full: FULL_PARAM }
						: { bead: { type: "string", description: "The Bead ID, e.g. SPEC-abc." }, section: SECTION_PARAM, full: FULL_PARAM },
					required: own ? [] : ["bead"],
					additionalProperties: false,
				},
				annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
				async execute(_id: string, params: any, signal: AbortSignal | undefined, _onUpdate: unknown, ctx: any) {
					const bead = own ? g.bead! : String(params?.bead ?? "");
					if (!BEAD_RE.test(bead)) throw new Error(`${JSON.stringify(bead)} is not a Bead ID`);
					const section = params?.section;
					if (section !== undefined && !SECTIONS.includes(section)) throw new Error(`unknown section ${JSON.stringify(section)}; one of ${SECTIONS.join(", ")}`);
					const args = ["context", bead, ...(section ? ["--section", section] : []), ...(params?.full === true ? ["--full"] : [])];
					// Exit 3: Beads is unreachable, and the brief still gives the plan side.
					return run(args, ctx, signal, [0, 3], "read one section with the section parameter");
				},
			});
			if (!g.write) return;
			api.registerTool({
				name: "bead_progress",
				label: "Bead progress note",
				description: `Append a one-line \`progress: <text>\` to your Bead ${g.bead}'s notes (\`nogg bead progress\`): what is done and what is next, as prose, at most 4 KiB. Use it before an expensive or hard-to-reverse step and before ending a turn with the Bead in progress.`,
				promptSnippet: `bead_progress: record a progress note on your Bead ${g.bead}`,
				parameters: {
					type: "object",
					properties: { text: { type: "string", description: "What is done and what is next, as prose." } },
					required: ["text"],
					additionalProperties: false,
				},
				annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
				async execute(_id: string, params: any, signal: AbortSignal | undefined, _onUpdate: unknown, ctx: any) {
					return run(["progress", g.bead!, "--", String(params?.text ?? "")], ctx, signal, [0], "");
				},
			});
			api.registerTool({
				name: "bead_discovery",
				label: "Bead discovery",
				description: `Record a material discovery on your Bead ${g.bead} (\`nogg bead discovery\`): the \`discovery\` label and a prose note of what was found, the evidence and the suggested follow-up (40 characters to 4 KiB, never JSON or key: value lines). Set blocking when the task cannot be finished as specified; that also sets the Bead blocked.`,
				promptSnippet: `bead_discovery: record a discovery on your Bead ${g.bead}`,
				parameters: {
					type: "object",
					properties: {
						prose: { type: "string", description: "What was found, the evidence and the suggested follow-up, as sentences." },
						blocking: { type: "boolean", description: "The task cannot be finished sensibly as specified: also set the Bead blocked." },
					},
					required: ["prose"],
					additionalProperties: false,
				},
				annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
				async execute(_id: string, params: any, signal: AbortSignal | undefined, _onUpdate: unknown, ctx: any) {
					const args = ["discovery", g.bead!, ...(params?.blocking === true ? ["--blocking"] : []), "--", String(params?.prose ?? "")];
					return run(args, ctx, signal, [0], "");
				},
			});
		};

		api.on("session_start", () => {
			try {
				open = true;
				if (registered) return;
				const root = env.NOGG_SESSION_ROOT;
				if (!root || !existsSync(resolve(root, "scripts/nogg"))) return;
				grant = grantFor(env, (name) => readSessionRecord(root, name));
				if (!grant) return;
				helper = resolve(root, "scripts/nogg");
				register(grant);
				registered = true;
			} catch { /* a tool set this process cannot establish is no tool set */ }
		});

		api.on("session_shutdown", () => {
			open = false;
			for (const controller of running) controller.abort();
			running.clear();
		});
	};
}

export default createBeadsExtension();
