/**
 * Nogging lifecycle reporter and message inbox for supervised Pi sessions.
 *
 * Maps Pi's lifecycle events onto `scripts/nogg session emit` so `session
 * watch`, `session send` and the dispatcher see a Pi session as idle,
 * working or waiting for input instead of `unknown` (session-wake design
 * Decision 2). It is inert unless `NOGG_SESSION_NAME` is set, and every failure
 * is swallowed. One thing changes a run: the stop guard (Decision 5) continues
 * an autonomous Lead that would settle with gaps, once per user input. Anything
 * wrong with that check allows the settle.
 *
 * In an interactive supervised session it also owns the session's inbox
 * (pi-harness-parity Decisions 7, 14 and 16): a readiness marker, then each
 * message `scripts/nogg` writes there is checked, taken once and submitted to
 * Pi as a user message. It is acknowledged only on Pi's own evidence: `queued`
 * when Pi's input path queues it behind a running turn, `started` when Pi
 * starts a run for it, `unknown` when neither shows within the bound. A
 * ledger of the IDs it took keeps that exactly once across a crash: a message
 * taken but not acknowledged is reported as `unknown` after a restart and
 * never submitted again. No RPC reader is ever attached; this is the
 * session's only reader.
 *
 * `agent_end` is deliberately not used: a retry, recovery, compaction or
 * queued message can start another run after it. Only `agent_settled` means
 * the run is finished.
 *
 * No process-global "already loaded" marker (Decision 14): Pi loads each path
 * once, and the inbox watcher is created on `session_start` and closed in an
 * idempotent `session_shutdown`, so a `/reload` leaves exactly one watcher.
 *
 * Plain erasable TypeScript with Node built-ins only, so Node can run it by
 * type stripping and it loads in every supervised session.
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { basename, isAbsolute, join } from "node:path";

/** The inbox protocol this file speaks; `scripts/nogg` records it at launch. */
export const INBOX_PROTOCOL = 1;
export const INBOX_MAX_BYTES = 64 * 1024;
export const INBOX_POLL_MS = 1000;
export const READY_MARKER = "ready.json";
export const LEDGER_FILE = "ledger.json";
const LEDGER_MAX_BYTES = 256 * 1024;
const LEDGER_LIMIT = 500;
// How long a submitted message may go without Pi showing that it queued it or
// started a run for it (Pi reports a refused prompt only to its own error
// listener). Inside `scripts/nogg`'s default 15 s delivery bound.
export const ACCEPT_TIMEOUT_MS = 10000;
// A message must expire, and no further ahead than this: nothing written long
// ago, or meant to linger, is ever delivered.
export const INBOX_MAX_HORIZON_MS = 10 * 60 * 1000;
// At most this many entries are examined per scan, so a flood of files cannot
// stall Pi; the rest wait for the next scan.
export const INBOX_SCAN_LIMIT = 32;
export const READER_LOCK = "reader.lock";
const COMPACTING_MAX_MS = 10 * 60 * 1000;
const MESSAGE_RE = /^(\d{1,20}-[0-9a-f]{8,64})\.msg\.json$/;
const TAKEN_RE = /^(\d{1,20}-[0-9a-f]{8,64})\.msg\.taken$/;

const EMIT_TIMEOUT_MS = 20000;
const DRAIN_MS = 1000;
const GUARD_TIMEOUT_MS = 8000;
const STDIN_LIMIT = 60 * 1024;

type Json = Record<string, unknown>;
type Clock = () => number;

function lastAssistantMessage(ctx: any): { text: string; error: string } {
	try {
		const branch = ctx?.sessionManager?.getBranch?.();
		if (!Array.isArray(branch)) return { text: "", error: "" };
		for (let i = branch.length - 1; i >= 0; i--) {
			const message = branch[i]?.type === "message" ? branch[i].message : undefined;
			if (message?.role !== "assistant") continue;
			const content = message.content;
			const text = typeof content === "string"
				? content
				: Array.isArray(content)
					? content.filter((p: any) => p?.type === "text" && typeof p.text === "string").map((p: any) => p.text).join("\n")
					: "";
			const failed = message.stopReason === "error" && typeof message.errorMessage === "string";
			return { text, error: failed ? message.errorMessage : "" };
		}
	} catch {
		// A shape Pi changed must not break the session.
	}
	return { text: "", error: "" };
}

function errorKind(detail: string): string {
	return /rate.?limit|too many requests|\b429\b|quota|usage limit/i.test(detail) ? "rate_limit" : "error";
}

// --- inbox: files ----------------------------------------------------------

function lstatOrNull(path: string): fs.Stats | null {
	try {
		return fs.lstatSync(path);
	} catch {
		return null;
	}
}

/** Why a message entry may not be read, or "" when it may. */
export function entryProblem(st: fs.Stats, uid: number): string {
	if (st.isSymbolicLink()) return "a symbolic link";
	if (!st.isFile()) return "not a regular file";
	if (st.uid !== uid) return "owned by another user";
	if ((st.mode & 0o022) !== 0) return "group- or world-writable";
	if (st.size > INBOX_MAX_BYTES) return "larger than 64 KiB";
	if (st.nlink !== 1) return "hard-linked";
	return "";
}

/** Write `name` in `dir` owner-only: a fresh temporary file, then a rename. */
function writeAtomic(dir: string, name: string, body: string): void {
	const temporary = join(dir, `.${name}.${randomBytes(6).toString("hex")}.tmp`);
	const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0);
	const fd = fs.openSync(temporary, flags, 0o600);
	try {
		fs.writeSync(fd, body);
		fs.fsyncSync(fd);
	} finally {
		fs.closeSync(fd);
	}
	try {
		fs.renameSync(temporary, join(dir, name));
	} catch (error) {
		fs.rmSync(temporary, { force: true });
		throw error;
	}
}

/** Read an owner-only regular file without following a link; null if it is not one. */
function readOwnFile(path: string, uid: number, limit: number): string | null {
	let fd: number;
	try {
		fd = fs.openSync(path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
	} catch {
		return null;
	}
	try {
		const st = fs.fstatSync(fd);
		if (!st.isFile() || st.uid !== uid || (st.mode & 0o022) !== 0 || st.nlink !== 1 || st.size > limit) return null;
		const buffer = Buffer.alloc(limit + 1);
		let length = 0;
		while (length < buffer.length) {
			const read = fs.readSync(fd, buffer, length, buffer.length - length, length);
			if (read === 0) break;
			length += read;
		}
		return length > limit ? null : buffer.subarray(0, length).toString("utf8");
	} finally {
		fs.closeSync(fd);
	}
}

/**
 * Make sure `dir` is this user's owner-only inbox. Returns "" when it is, or
 * why it cannot be used: a link, another owner or something that is not a
 * directory is never repaired, only refused.
 */
export function prepareInbox(dir: string, uid: number): string {
	if (!isAbsolute(dir) || !basename(dir).endsWith(".pi-inbox")) return "the inbox path is not a Nogging Pi inbox";
	let st = lstatOrNull(dir);
	if (!st) {
		try {
			fs.mkdirSync(dir, { mode: 0o700 });
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") return "the inbox cannot be created";
		}
		st = lstatOrNull(dir);
	}
	if (!st || !st.isDirectory()) return "the inbox is not a directory";
	// The checks that count are made on the opened directory itself, so a link
	// swapped in after the lstat is neither trusted nor chmodded.
	let fd: number;
	try {
		fd = fs.openSync(dir, fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY ?? 0) | (fs.constants.O_NOFOLLOW ?? 0));
	} catch {
		return "the inbox is not a directory";
	}
	try {
		const opened = fs.fstatSync(fd);
		if (!opened.isDirectory()) return "the inbox is not a directory";
		if (opened.uid !== uid) return "the inbox belongs to another user";
		if ((opened.mode & 0o077) !== 0) fs.fchmodSync(fd, 0o700);
	} catch {
		return "the inbox is not owner-only";
	} finally {
		fs.closeSync(fd);
	}
	return "";
}

/** The Linux start time of this process (field 22 of /proc/self/stat), as `scripts/nogg` reads it. */
export function processStartTime(): string | null {
	try {
		const stat = fs.readFileSync("/proc/self/stat", "utf8");
		return stat.slice(stat.lastIndexOf(")") + 1).trim().split(/\s+/)[19] ?? null;
	} catch {
		return null;
	}
}

function pidNamespace(): string | null {
	try {
		return fs.readlinkSync("/proc/self/ns/pid");
	} catch {
		return null;
	}
}

// --- inbox: ledger ---------------------------------------------------------

type LedgerState = "taken" | "started" | "queued" | "unknown";
const LEDGER_STATES = new Set<string>(["taken", "started", "queued", "unknown"]);

function readLedger(dir: string, uid: number): Map<string, LedgerState> {
	const entries = new Map<string, LedgerState>();
	const text = readOwnFile(join(dir, LEDGER_FILE), uid, LEDGER_MAX_BYTES);
	if (text === null) return entries;
	try {
		const parsed = JSON.parse(text);
		for (const entry of Array.isArray(parsed?.entries) ? parsed.entries : []) {
			if (typeof entry?.id === "string" && LEDGER_STATES.has(entry.state)) entries.set(entry.id, entry.state);
		}
	} catch {
		// An unreadable ledger only loses history; message files are consumed anyway.
	}
	return entries;
}

function writeLedger(dir: string, entries: Map<string, LedgerState>, now: Clock): void {
	const kept = [...entries].slice(-LEDGER_LIMIT);
	const at = new Date(now()).toISOString();
	writeAtomic(dir, LEDGER_FILE, JSON.stringify({ version: 1, entries: kept.map(([id, state]) => ({ id, state, at })) }) + "\n");
}

// --- inbox: the reader -----------------------------------------------------

export type InboxOptions = {
	dir: string;
	/** Hand `text` to Pi. Pi's own events then show whether it was queued or started a run. */
	submit: (text: string) => void;
	/** "busy" while Pi refuses a prompt (it compacts): nothing is taken or expired then. */
	state?: () => "ready" | "busy";
	/** The readiness marker, whose time the poll refreshes as the reader's heartbeat. */
	marker?: string;
	uid?: number;
	now?: Clock;
	watch?: ((dir: string, listener: () => void) => { close(): void; on?(event: string, fn: () => void): unknown; unref?(): void }) | null;
	setInterval?: (fn: () => void, ms: number) => unknown;
	clearInterval?: (handle: any) => void;
	defer?: (fn: () => void) => void;
};

export type Inbox = {
	/** Take and submit the next message, and settle an overdue one; returns each outcome (never the text). */
	scan(): Array<{ id: string; status: string }>;
	/** Pi's `input` event: a submitted message reached Pi's input path, queued when `streamingBehavior` is set. */
	observeInput(text: unknown, source: unknown, streamingBehavior: unknown): void;
	/** Pi's `before_agent_start` for a user message (`prompt` is its text): the in-flight message starts a run. */
	observeRunStart(prompt?: unknown): void;
	stop(): void;
	readonly active: boolean;
	/** The ID of the submitted message Pi has not yet accepted, if any. */
	readonly inflight: string | null;
};

/**
 * Open the inbox in `options.dir`: recover what a crash left, then watch it
 * (with a poll as a fallback). Returns null when the directory cannot be used.
 */
export function openInbox(options: InboxOptions): Inbox | null {
	const uid = options.uid ?? process.getuid?.() ?? -1;
	const now = options.now ?? Date.now;
	const dir = options.dir;
	if (prepareInbox(dir, uid)) return null;
	const iso = () => new Date(now()).toISOString();
	const ack = (id: string, status: string) =>
		writeAtomic(dir, `${id}.ack.json`, JSON.stringify({ id, status, at: iso() }) + "\n");

	const reject = (id: string, path: string | null, reason: string) => {
		// Moved aside, never read again; nogg reports and removes it.
		if (path) {
			try {
				fs.renameSync(path, join(dir, `${id}.msg.rejected`));
			} catch {
				fs.rmSync(path, { force: true });
			}
		}
		writeAtomic(dir, `${id}.rejected.json`, JSON.stringify({ id, reason, at: iso() }) + "\n");
		return { id, status: "rejected" };
	};

	const ackedStatus = (id: string): LedgerState | null => {
		const text = readOwnFile(join(dir, `${id}.ack.json`), uid, INBOX_MAX_BYTES);
		try {
			const status = text === null ? null : JSON.parse(text)?.status;
			return LEDGER_STATES.has(status) && status !== "taken" ? status : null;
		} catch {
			return null;
		}
	};

	// A crash between take and acknowledgement: the outcome is unknown, and the
	// message is never submitted again. An acknowledgement written just before
	// the crash still stands.
	const recover = () => {
		const ledger = readLedger(dir, uid);
		let changed = false;
		const settleLost = (id: string) => {
			const found = ackedStatus(id);
			ledger.set(id, found ?? "unknown");
			if (!found) ack(id, "unknown");
			changed = true;
		};
		for (const [id, state] of ledger) {
			if (state === "taken") settleLost(id);
		}
		for (const name of fs.readdirSync(dir)) {
			const id = TAKEN_RE.exec(name)?.[1];
			if (!id) continue;
			if (!ledger.has(id) || ledger.get(id) === "taken") settleLost(id);
			fs.rmSync(join(dir, name), { force: true });
		}
		if (changed) writeLedger(dir, ledger, now);
	};

	// The one submitted message Pi has not yet shown it accepted. Later messages
	// wait, so each acknowledgement is unambiguous.
	let inflight: {
		id: string;
		text: string;
		taken: string;
		since: number;
		phase: "submitted" | "starting";
		/** Other input (the operator typing) reached Pi after this message did. */
		crossed: boolean;
	} | null = null;
	const settle = (status: LedgerState) => {
		if (!inflight) return null;
		const { id, taken } = inflight;
		inflight = null;
		// The acknowledgement first: nogg waits for it, and recovery keeps it.
		ack(id, status);
		const ledger = readLedger(dir, uid);
		ledger.set(id, status);
		writeLedger(dir, ledger, now);
		fs.rmSync(taken, { force: true });
		return { id, status };
	};
	const busy = () => {
		try {
			return options.state?.() === "busy";
		} catch {
			return false;
		}
	};

	const takeOne = (name: string, id: string): { id: string; status: string } | null => {
		const path = join(dir, name);
		const st = lstatOrNull(path);
		if (!st) return null; // withdrawn, or another reader took it
		const problem = entryProblem(st, uid);
		if (problem) return reject(id, path, problem);
		if (inflight || busy()) return null; // next scan
		const taken = join(dir, `${id}.msg.taken`);
		if (lstatOrNull(taken)) return null; // the same ID is already being handled
		try {
			fs.renameSync(path, taken);
		} catch {
			return null; // withdrawn, or another reader took it first
		}
		// From here on the message is this reader's: it is submitted at most once.
		const raw = readOwnFile(taken, uid, INBOX_MAX_BYTES);
		if (raw === null) return reject(id, taken, "not a readable owner-only regular file");
		let message: any;
		try {
			message = JSON.parse(raw);
		} catch {
			return reject(id, taken, "not valid JSON");
		}
		if (!message || typeof message !== "object" || Array.isArray(message)) return reject(id, taken, "not a JSON object");
		if (message.id !== id) return reject(id, taken, "its id does not match the file name");
		if (typeof message.text !== "string" || !message.text.trim()) return reject(id, taken, "it holds no message text");
		if (message.deliver !== undefined && message.deliver !== "prompt" && message.deliver !== "followUp") {
			return reject(id, taken, "unknown delivery mode");
		}
		// A sender that stopped waiting has withdrawn it, or would have: never late.
		if (typeof message.expires_at !== "number" || !Number.isFinite(message.expires_at)) {
			return reject(id, taken, "it carries no expiry");
		}
		if (now() > message.expires_at) return reject(id, taken, "expired: its sender stopped waiting for it");
		if (message.expires_at > now() + INBOX_MAX_HORIZON_MS) return reject(id, taken, "its expiry is too far ahead");
		const ledger = readLedger(dir, uid);
		if (ledger.has(id)) {
			fs.rmSync(taken, { force: true });
			return reject(id, null, "this message ID was already delivered");
		}
		ledger.set(id, "taken");
		writeLedger(dir, ledger, now);
		inflight = { id, text: message.text, taken, since: now(), phase: "submitted", crossed: false };
		try {
			options.submit(message.text);
		} catch {
			return settle("unknown");
		}
		return { id, status: "submitted" };
	};

	let active = true;
	let scanning = false;
	const scan = () => {
		const outcomes: Array<{ id: string; status: string }> = [];
		if (!active || scanning) return outcomes;
		scanning = true;
		try {
			if (inflight && !busy() && now() - inflight.since > ACCEPT_TIMEOUT_MS) {
				const overdue = settle("unknown");
				if (overdue) outcomes.push(overdue);
			}
			const names = fs.readdirSync(dir).filter((n) => MESSAGE_RE.test(n)).sort((a, b) => {
				const [sa, sb] = [a, b].map((n) => BigInt(n.slice(0, n.indexOf("-"))));
				return sa < sb ? -1 : sa > sb ? 1 : a < b ? -1 : 1;
			}).slice(0, INBOX_SCAN_LIMIT);
			for (const name of names) {
				const outcome = takeOne(name, MESSAGE_RE.exec(name)![1]);
				if (outcome) outcomes.push(outcome);
			}
		} catch {
			// A failed scan leaves every untaken message for the next one.
		} finally {
			scanning = false;
		}
		return outcomes;
	};

	try {
		recover();
	} catch {
		return null;
	}
	const defer = options.defer ?? ((fn: () => void) => setImmediate(fn));
	let queued = false;
	const schedule = () => {
		if (queued || !active) return;
		queued = true;
		defer(() => {
			queued = false;
			scan();
		});
	};
	const watch = options.watch === undefined
		? (target: string, listener: () => void) => fs.watch(target, { persistent: false }, listener)
		: options.watch;
	let watcher: ReturnType<NonNullable<InboxOptions["watch"]>> | null = null;
	try {
		watcher = watch ? watch(dir, schedule) : null;
		watcher?.on?.("error", () => {
			// The poll keeps working without the watcher.
			try {
				watcher?.close();
			} catch {}
			watcher = null;
		});
	} catch {
		watcher = null;
	}
	const startTimer = options.setInterval ?? ((fn: () => void, ms: number) => {
		const timer = setInterval(fn, ms);
		timer.unref?.();
		return timer;
	});
	const stopTimer = options.clearInterval ?? ((handle: any) => clearInterval(handle));
	// The poll also refreshes the marker's time: nogg treats a marker whose
	// reader stopped polling (a failed reload) as stale.
	const heartbeat = () => {
		if (!options.marker) return;
		try {
			const at = new Date(now());
			fs.lutimesSync(options.marker, at, at);
		} catch {
			// No marker yet, or it was removed: nothing to refresh.
		}
	};
	let timer: unknown = startTimer(() => {
		heartbeat();
		scan();
	}, INBOX_POLL_MS);
	schedule();

	return {
		scan,
		observeInput(_text, source, streamingBehavior) {
			if (!inflight) return;
			if (inflight.phase === "starting") {
				if (source !== "extension") inflight.crossed = true;
				return;
			}
			// Only one message is in flight and no other Nogging extension submits
			// user messages, so an extension input now is this one, even when an
			// earlier input handler rewrote its text.
			if (source !== "extension") return;
			if (streamingBehavior === "followUp" || streamingBehavior === "steer") {
				settle("queued");
				schedule();
				return;
			}
			inflight.phase = "starting";
		},
		observeRunStart(prompt) {
			if (inflight?.phase !== "starting") return;
			// When the operator's own prompt crossed it, only a run for this text counts.
			if (inflight.crossed && prompt !== inflight.text) return;
			settle("started");
			schedule();
		},
		get inflight() {
			return inflight?.id ?? null;
		},
		stop() {
			if (!active) return;
			active = false;
			try {
				watcher?.close();
			} catch {}
			watcher = null;
			if (timer !== null) stopTimer(timer);
			timer = null;
		},
		get active() {
			return active;
		},
	};
}

/** Write the readiness marker `scripts/nogg` waits for before it writes a message. */
export function writeReadyMarker(dir: string, sessionManager: any, now: Clock = Date.now): void {
	let sessionId: string | null = null;
	let sessionFile: string | null = null;
	try {
		sessionId = sessionManager?.getSessionId?.() ?? null;
		sessionFile = sessionManager?.getSessionFile?.() ?? null;
	} catch {
		// A marker without the session ID is still a marker; nogg compares what it has.
	}
	writeAtomic(dir, READY_MARKER, JSON.stringify({
		protocol: INBOX_PROTOCOL,
		pid: process.pid,
		start_time: processStartTime(),
		pid_ns: pidNamespace(),
		pi_session_id: sessionId,
		session_file: sessionFile,
		written_at: new Date(now()).toISOString(),
	}) + "\n");
}

/** The start time of `pid` as /proc shows it, or null. */
function startTimeOf(pid: number): string | null {
	try {
		const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
		return stat.slice(stat.lastIndexOf(")") + 1).trim().split(/\s+/)[19] ?? null;
	} catch {
		return null;
	}
}

function liveHolder(holder: any): boolean {
	const pid = holder?.pid;
	if (!Number.isInteger(pid) || pid <= 0) return false;
	if (pid !== process.pid) {
		try {
			process.kill(pid, 0);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EPERM") return false;
		}
	}
	const start = startTimeOf(pid);
	return start !== null && start === holder.start_time;
}

/**
 * Take the inbox's exclusive reader lock, or return null while another live
 * reader holds it: another Pi started in the session's terminal (it inherits
 * the environment), or a second copy of this extension in the same process.
 * The lock appears whole (a hard link of a complete file); a dead holder's
 * lock is moved aside under a unique name, so only one starter removes it.
 */
export function acquireReaderLock(dir: string, uid: number = process.getuid?.() ?? -1): { release(): void } | null {
	const path = join(dir, READER_LOCK);
	const token = randomBytes(8).toString("hex");
	const parse = (file: string): any => {
		const text = readOwnFile(file, uid, INBOX_MAX_BYTES);
		try {
			return text === null ? undefined : JSON.parse(text);
		} catch {
			return null;
		}
	};
	for (let attempt = 0; attempt < 2; attempt++) {
		const temporary = join(dir, `.${READER_LOCK}.${token}.tmp`);
		try {
			writeAtomic(dir, `.${READER_LOCK}.${token}.tmp`, JSON.stringify({
				pid: process.pid, start_time: processStartTime(), token,
			}) + "\n");
			fs.linkSync(temporary, path);
			return {
				release() {
					if (parse(path)?.token === token) fs.rmSync(path, { force: true });
				},
			};
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") return null;
		} finally {
			fs.rmSync(temporary, { force: true });
		}
		const holder = parse(path);
		// A lock that cannot be read as this user's own file is not taken over.
		if (holder === undefined || liveHolder(holder)) return null;
		const aside = `${path}.${token}.stale`;
		try {
			fs.renameSync(path, aside);
		} catch {
			continue; // another starter moved it first
		}
		const moved = parse(aside);
		if (moved && liveHolder(moved)) {
			// A racing starter's fresh lock: put it back and stay out.
			try {
				fs.linkSync(aside, path);
			} catch {}
			fs.rmSync(aside, { force: true });
			return null;
		}
		fs.rmSync(aside, { force: true });
	}
	return null;
}

/** Remove the readiness marker, but only this process's own. */
export function removeReadyMarker(dir: string, uid: number = process.getuid?.() ?? -1): void {
	const path = join(dir, READY_MARKER);
	const text = readOwnFile(path, uid, INBOX_MAX_BYTES);
	try {
		if (text !== null && JSON.parse(text)?.pid === process.pid) fs.rmSync(path, { force: true });
	} catch {
		// A marker this process cannot read is not its own to remove.
	}
}

function interactive(ctx: any): boolean {
	return ctx?.mode === "tui" || (ctx?.mode === undefined && ctx?.hasUI === true);
}

export default function (pi: any) {
	const name = process.env.NOGG_SESSION_NAME;
	const root = process.env.NOGG_SESSION_ROOT;
	if (!name) return;
	// A Pi child of a Claude or Codex session inherits its environment and must
	// not answer for it.
	const agent = process.env.NOGG_SESSION_AGENT;
	if (agent && agent !== "pi") return;
	const inboxDir = process.env.NOGG_PI_INBOX;

	let running = false;
	let errored = false;
	let compactingSince = 0;
	let inbox: Inbox | null = null;
	let readerLock: { release(): void } | null = null;
	// In memory on purpose: Pi offers no stop_hook_active, and this bound must not
	// depend on anything a broken check could lose.
	let guarded = false;

	// Emits run one after another so events append in the order Pi fired them;
	// a stuck child delays only later events, by at most EMIT_TIMEOUT_MS each.
	let tail: Promise<void> = Promise.resolve();
	const emit = (event: string, payload?: Json) => {
		if (!root) return;
		tail = tail.then(() => new Promise<void>((resolve) => {
			try {
				const child = execFile(
					join(root, "scripts", "nogg"),
					["session", "emit", event],
					{ timeout: EMIT_TIMEOUT_MS, killSignal: "SIGKILL", windowsHide: true, env: process.env },
					() => resolve(),
				);
				child.on("error", () => resolve());
				child.stdin?.on("error", () => {});
				child.stdin?.end(payload ? JSON.stringify(payload).slice(0, STDIN_LIMIT) : "");
				// A stuck child must never hold Pi open on exit.
				child.stdout?.unref?.();
				child.stderr?.unref?.();
				child.unref();
			} catch {
				// Observability never affects the session.
				resolve();
			}
		}));
	};

	// The fixed continuation text, or "" for anything but a clear answer.
	const guardMessage = () => new Promise<string>((resolve) => {
		if (!root) return resolve("");
		try {
			const child = execFile(
				join(root, "scripts", "nogg"),
				["session", "completion-check", "--json"],
				{ timeout: GUARD_TIMEOUT_MS, killSignal: "SIGKILL", windowsHide: true, env: process.env },
				// Exit 1 only means "gaps": stdout is what counts.
				(_error, stdout) => {
					try {
						const message = JSON.parse(String(stdout)).message;
						resolve(typeof message === "string" ? message : "");
					} catch {
						resolve("");
					}
				},
			);
			child.on("error", () => resolve(""));
			child.stdin?.on("error", () => {});
			child.stdin?.end();
		} catch {
			resolve("");
		}
	});

	// Give queued events a short, bounded chance to land before Pi exits.
	const drain = () => new Promise<void>((resolve) => {
		const timer = setTimeout(resolve, DRAIN_MS);
		timer.unref();
		tail.then(() => { clearTimeout(timer); resolve(); });
	});

	const on = (event: string, handler: (event: any, ctx: any) => unknown) => {
		pi.on(event, async (e: any, ctx: any) => {
			try {
				return await handler(e, ctx);
			} catch {
				// Handler errors never reach Pi.
				return undefined;
			}
		});
	};

	// Pi refuses a prompt while it compacts, so the inbox waits instead.
	const inboxState = (): "ready" | "busy" =>
		compactingSince && Date.now() - compactingSince < COMPACTING_MAX_MS ? "busy" : "ready";

	const closeInbox = () => {
		inbox?.stop();
		inbox = null;
		try {
			readerLock?.release();
		} catch {}
		readerLock = null;
	};

	on("session_start", (_event, ctx) => {
		closeInbox();
		if (!inboxDir || !interactive(ctx)) return;
		const uid = process.getuid?.() ?? -1;
		if (prepareInbox(inboxDir, uid)) return;
		readerLock = acquireReaderLock(inboxDir, uid);
		if (!readerLock) return; // another live reader owns this inbox
		inbox = openInbox({
			dir: inboxDir,
			uid,
			// Always a follow-up: Pi ignores it when idle and queues it behind a running turn.
			submit: (text) => pi.sendUserMessage(text, { deliverAs: "followUp" }),
			state: inboxState,
			marker: join(inboxDir, READY_MARKER),
		});
		if (inbox) writeReadyMarker(inboxDir, ctx?.sessionManager);
		else closeInbox();
	});

	on("input", (event) => {
		guarded = false;
		inbox?.observeInput(event?.text, event?.source, event?.streamingBehavior);
	});

	on("before_agent_start", (event) => {
		if (event?.messageType === "user") inbox?.observeRunStart(event?.prompt);
		return undefined;
	});

	on("agent_start", () => {
		running = true;
		errored = false;
		emit("turn_start");
	});

	on("session_before_compact", () => {
		compactingSince = Date.now();
	});

	on("session_compact", () => {
		compactingSince = 0;
	});

	on("session_compact_failed", () => {
		compactingSince = 0;
	});

	on("agent_before_settle", async (event, ctx) => {
		const last = lastAssistantMessage(ctx);
		if (event?.outcome === "error") {
			errored = true;
			emit("turn_error", { error: errorKind(last.error), last_assistant_message: last.text });
			return undefined;
		}
		if (event?.outcome !== "completed" || guarded || event?.continue) return undefined;
		const message = await guardMessage();
		if (!message) return undefined;
		guarded = true;
		emit("guard_continue", { last_assistant_message: last.text });
		// A handler's entries replace the chain, so keep what others proposed.
		const entry = { type: "custom_message", customType: "nogging-stop-guard", content: message, display: true };
		return { continue: true, entries: [...(event?.entries ?? []), entry] };
	});

	on("agent_settled", (event, ctx) => {
		running = false;
		if (errored) {
			// turn_error already ended the run and keeps a `limit` state a turn_end would erase.
			errored = false;
			return;
		}
		emit("turn_end", { last_assistant_message: lastAssistantMessage(ctx).text });
	});

	on("ui_prompt_start", () => emit("needs_input"));

	on("ui_prompt_end", () => emit(running ? "turn_start" : "turn_end"));

	on("session_shutdown", async (event) => {
		closeInbox();
		// A reload, new session, resume or fork keeps the process alive: the next
		// session_start rewrites the marker, so a sender never sees it vanish.
		const quitting = event?.reason === undefined || event.reason === "quit";
		if (quitting && inboxDir) removeReadyMarker(inboxDir);
		if (quitting) emit("session_end");
		await drain();
	});
}
