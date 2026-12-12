// Small tests of the Pi lifecycle extension's inbox (TASK-PIH-006, design
// Decisions 7, 14 and 16), run by scripts/pi-inbox.test.sh with Node's type
// stripping. A fake `pi` records `sendUserMessage` and answers it the way Pi's
// prompt path does (an `input` event, then a run start or a queued follow-up);
// the inbox is a temporary directory; no real Pi, model or network is involved.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire, syncBuiltinESMExports } from "node:module";

const extension = process.env.PI_LIFECYCLE_EXTENSION;
const mod = await import(extension);
const {
  openInbox, prepareInbox, entryProblem, writeReadyMarker, removeReadyMarker, acquireReaderLock,
  INBOX_MAX_BYTES, INBOX_PROTOCOL, ACCEPT_TIMEOUT_MS, INBOX_MAX_HORIZON_MS, INBOX_SCAN_LIMIT, READER_LOCK,
} = mod;
const uid = process.getuid();
let seq = 0;
const roots = [];
after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

function tempInbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-inbox-"));
  roots.push(root);
  const dir = path.join(root, "sf-lead-x.pi-inbox");
  fs.mkdirSync(dir, { mode: 0o700 });
  return { root, dir };
}

// Every message nogg writes carries an expiry; `expires: null` leaves it out.
function put(dir, text, { id, mode = 0o600, body, expires = Date.now() + 60_000 } = {}) {
  id = id ?? `${++seq}-${String(seq).padStart(8, "0")}abcdef`;
  const file = path.join(dir, `${id}.msg.json`);
  const message = { id, text, deliver: "prompt" };
  if (expires !== null) message.expires_at = expires;
  fs.writeFileSync(file, body ?? JSON.stringify(message), { mode });
  fs.chmodSync(file, mode);
  return id;
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const ackOf = (dir, id) => {
  const file = path.join(dir, `${id}.ack.json`);
  return fs.existsSync(file) ? readJson(file).status : null;
};
function ledger(dir) {
  const file = path.join(dir, "ledger.json");
  return fs.existsSync(file) ? Object.fromEntries(readJson(file).entries.map((e) => [e.id, e.state])) : {};
}

// An inbox the test drives by hand: no watcher, the poll captured, an adjustable clock.
function manual(dir, extra = {}) {
  const submitted = [];
  const ticks = [];
  const clock = { now: Date.now() };
  const inbox = openInbox({
    dir, uid, watch: null, defer: () => {}, now: () => clock.now,
    setInterval: (fn) => { ticks.push(fn); return 1; }, clearInterval: () => {},
    submit: (text) => submitted.push(text), ...extra,
  });
  assert.ok(inbox, "the inbox opens");
  return { inbox, submitted, ticks, clock };
}

test("a message is taken once and acknowledged as started only when Pi starts a run for it", () => {
  const { dir } = tempInbox();
  const { inbox, submitted } = manual(dir);
  const id = put(dir, "Claim Bead SPEC-x");
  assert.deepEqual(inbox.scan(), [{ id, status: "submitted" }]);
  assert.deepEqual(submitted, ["Claim Bead SPEC-x"]);
  assert.equal(ackOf(dir, id), null, "no acknowledgement before Pi shows it accepted the message");
  assert.equal(ledger(dir)[id], "taken");
  inbox.observeInput("Claim Bead SPEC-x", "extension", undefined);
  assert.equal(ackOf(dir, id), null, "reaching the input path is not yet a run");
  inbox.observeRunStart("Claim Bead SPEC-x");
  assert.equal(ackOf(dir, id), "started");
  assert.equal(fs.statSync(path.join(dir, `${id}.ack.json`)).mode & 0o777, 0o600);
  assert.equal(ledger(dir)[id], "started");
  assert.ok(!fs.existsSync(path.join(dir, `${id}.msg.json`)) && !fs.existsSync(path.join(dir, `${id}.msg.taken`)));
  assert.deepEqual(inbox.scan(), [], "a second scan finds nothing");
  assert.equal(submitted.length, 1);
});

test("a follow-up while a run is active is acknowledged as queued", () => {
  const { dir } = tempInbox();
  const { inbox, submitted } = manual(dir);
  const id = put(dir, "also do this");
  inbox.scan();
  inbox.observeInput("also do this", "extension", "followUp");
  assert.equal(ackOf(dir, id), "queued");
  assert.deepEqual(submitted, ["also do this"]);
});

test("one message is in flight: the next waits until Pi accepted the first", () => {
  const { dir } = tempInbox();
  const { inbox, submitted } = manual(dir);
  const first = put(dir, "first");
  const second = put(dir, "second");
  assert.deepEqual(inbox.scan(), [{ id: first, status: "submitted" }]);
  assert.ok(fs.existsSync(path.join(dir, `${second}.msg.json`)), "the second message is left for later");
  inbox.observeRunStart("first");
  assert.equal(ackOf(dir, first), null, "a run start before the input event proves nothing");
  inbox.observeInput("first", "interactive", undefined);
  assert.equal(inbox.inflight, first, "the operator's own typing does not settle it");
  inbox.observeInput("first", "extension", undefined);
  inbox.observeRunStart("first");
  assert.equal(ackOf(dir, first), "started");
  assert.deepEqual(inbox.scan(), [{ id: second, status: "submitted" }]);
  inbox.observeInput("second", "extension", "followUp");
  assert.equal(ackOf(dir, second), "queued");
  assert.deepEqual(submitted, ["first", "second"]);
});

test("a prompt the operator typed at the same moment does not count as this message's run", () => {
  const { dir } = tempInbox();
  const { inbox } = manual(dir);
  const id = put(dir, "from nogg");
  inbox.scan();
  inbox.observeInput("from nogg", "extension", undefined);
  inbox.observeInput("typed by hand", "interactive", undefined);
  inbox.observeRunStart("typed by hand");
  assert.equal(ackOf(dir, id), null);
  inbox.observeRunStart("from nogg");
  assert.equal(ackOf(dir, id), "started");
});

test("a message Pi never accepts is acknowledged as unknown and never resubmitted", () => {
  const { dir } = tempInbox();
  const { inbox, submitted, clock } = manual(dir);
  const id = put(dir, "lost?");
  inbox.scan();
  // Pi refused the prompt (no model, expired credentials): no run ever starts.
  inbox.observeInput("lost?", "extension", undefined);
  clock.now += ACCEPT_TIMEOUT_MS + 1;
  assert.deepEqual(inbox.scan(), [{ id, status: "unknown" }]);
  assert.equal(ackOf(dir, id), "unknown");
  assert.equal(ledger(dir)[id], "unknown");
  inbox.observeRunStart("lost?");
  assert.equal(ackOf(dir, id), "unknown", "late evidence changes nothing");
  assert.deepEqual(submitted, ["lost?"]);
});

test("a submit a stale Pi runtime refuses at once is acknowledged as unknown", () => {
  const { dir } = tempInbox();
  const { inbox } = manual(dir, {
    submit: () => {
      throw new Error("This extension ctx is stale after session replacement or reload.");
    },
  });
  const id = put(dir, "to a stale runtime");
  assert.deepEqual(inbox.scan(), [{ id, status: "unknown" }]);
  assert.equal(ackOf(dir, id), "unknown");
  assert.equal(ledger(dir)[id], "unknown");
  assert.equal(inbox.inflight, null, "the next message is not held back");
});

test("nothing is taken or expired while Pi is busy compacting", () => {
  const { dir } = tempInbox();
  let state = "busy";
  const { inbox, submitted, clock } = manual(dir, { state: () => state });
  const id = put(dir, "wait");
  assert.deepEqual(inbox.scan(), []);
  assert.ok(fs.existsSync(path.join(dir, `${id}.msg.json`)));
  state = "ready";
  inbox.scan();
  state = "busy";
  clock.now += ACCEPT_TIMEOUT_MS + 1;
  assert.deepEqual(inbox.scan(), [], "an in-flight message is not expired during compaction");
  assert.equal(inbox.inflight, id);
  assert.deepEqual(submitted, ["wait"]);
});

test("an expired message is rejected, never delivered late", () => {
  const { dir } = tempInbox();
  const { inbox, submitted, clock } = manual(dir);
  const id = put(dir, "stale", { expires: clock.now - 1 });
  assert.deepEqual(inbox.scan(), [{ id, status: "rejected" }]);
  assert.match(readJson(path.join(dir, `${id}.rejected.json`)).reason, /^expired/);
  assert.deepEqual(submitted, []);
  const fresh = put(dir, "fresh", { expires: clock.now + 1000 });
  assert.deepEqual(inbox.scan(), [{ id: fresh, status: "submitted" }]);
});

test("a message without an expiry, or with one too far ahead, is rejected", () => {
  const { dir } = tempInbox();
  const { inbox, submitted, clock } = manual(dir);
  const none = put(dir, "no expiry", { expires: null });
  const text = put(dir, "text expiry", { expires: "soon" });
  const far = put(dir, "lingering", { expires: clock.now + INBOX_MAX_HORIZON_MS + 1000 });
  inbox.scan();
  assert.equal(readJson(path.join(dir, `${none}.rejected.json`)).reason, "it carries no expiry");
  assert.equal(readJson(path.join(dir, `${text}.rejected.json`)).reason, "it carries no expiry");
  assert.equal(readJson(path.join(dir, `${far}.rejected.json`)).reason, "its expiry is too far ahead");
  assert.deepEqual(submitted, []);
});

test("a hard-linked message is rejected and its other name left alone", () => {
  const { root, dir } = tempInbox();
  const id = put(dir, "linked twice");
  const other = path.join(root, "other-name.json");
  fs.linkSync(path.join(dir, `${id}.msg.json`), other);
  const { inbox, submitted } = manual(dir);
  assert.deepEqual(inbox.scan(), [{ id, status: "rejected" }]);
  assert.equal(readJson(path.join(dir, `${id}.rejected.json`)).reason, "hard-linked");
  assert.deepEqual(submitted, []);
  assert.equal(readJson(other).text, "linked twice");
});

test("a scan examines a bounded number of entries", () => {
  const { dir } = tempInbox();
  const { inbox } = manual(dir);
  for (let i = 0; i < INBOX_SCAN_LIMIT + 8; i++) put(dir, "", { body: "{flood" });
  assert.equal(inbox.scan().length, INBOX_SCAN_LIMIT, "the first scan stops at the limit");
  assert.equal(inbox.scan().length, 8, "the next scan takes the rest");
});

test("A planted link is not followed", () => {
  const { root, dir } = tempInbox();
  const target = path.join(root, "elsewhere.json");
  const id = "7-0000000077abcdef";
  fs.writeFileSync(target, JSON.stringify({ id, text: "planted", deliver: "prompt" }), { mode: 0o600 });
  fs.symlinkSync(target, path.join(dir, `${id}.msg.json`));
  const { inbox, submitted } = manual(dir);
  assert.deepEqual(inbox.scan(), [{ id, status: "rejected" }]);
  assert.deepEqual(submitted, []);
  assert.equal(readJson(path.join(dir, `${id}.rejected.json`)).reason, "a symbolic link");
  assert.ok(fs.lstatSync(path.join(dir, `${id}.msg.rejected`)).isSymbolicLink(), "the link itself is moved aside");
  assert.equal(readJson(target).text, "planted", "its target is untouched");
});

test("a world-writable message is rejected", () => {
  const { dir } = tempInbox();
  const { inbox, submitted } = manual(dir);
  const id = put(dir, "loose", { mode: 0o666 });
  assert.deepEqual(inbox.scan(), [{ id, status: "rejected" }]);
  assert.equal(readJson(path.join(dir, `${id}.rejected.json`)).reason, "group- or world-writable");
  assert.deepEqual(submitted, []);
});

test("a message owned by another user is rejected", () => {
  const stats = { isSymbolicLink: () => false, isFile: () => true, uid: uid + 1, mode: 0o100600, size: 10, nlink: 1 };
  assert.equal(entryProblem(stats, uid), "owned by another user");
  assert.equal(entryProblem({ ...stats, uid }, uid), "");
  assert.equal(entryProblem({ ...stats, uid, isFile: () => false }, uid), "not a regular file");
  assert.equal(entryProblem({ ...stats, uid, nlink: 2 }, uid), "hard-linked");
});

test("an oversize message is rejected", () => {
  const { dir } = tempInbox();
  const { inbox, submitted } = manual(dir);
  const id = put(dir, "x".repeat(INBOX_MAX_BYTES));
  assert.deepEqual(inbox.scan(), [{ id, status: "rejected" }]);
  assert.equal(readJson(path.join(dir, `${id}.rejected.json`)).reason, "larger than 64 KiB");
  assert.deepEqual(submitted, []);
});

test("a malformed message is moved aside with its reason", () => {
  const { dir } = tempInbox();
  const { inbox, submitted } = manual(dir);
  const bad = put(dir, "", { body: "{not json" });
  const other = put(dir, "", { body: JSON.stringify({ id: "1-ffffffffffff", text: "spoofed" }) });
  const mode = put(dir, "", { body: JSON.stringify({ id: "x", text: "t", deliver: "steer" }) });
  inbox.scan();
  assert.equal(readJson(path.join(dir, `${bad}.rejected.json`)).reason, "not valid JSON");
  assert.equal(readJson(path.join(dir, `${other}.rejected.json`)).reason, "its id does not match the file name");
  assert.ok(readJson(path.join(dir, `${mode}.rejected.json`)).reason);
  assert.deepEqual(submitted, []);
});

test("a second reader cannot take the same file", () => {
  const { dir } = tempInbox();
  const first = manual(dir);
  // The second reader sees the file, and the first takes it before the second can.
  const second = manual(dir, {
    state: () => {
      first.inbox.scan();
      return "ready";
    },
  });
  const id = put(dir, "once");
  assert.deepEqual(second.inbox.scan(), []);
  assert.deepEqual(first.submitted, ["once"]);
  assert.deepEqual(second.submitted, []);
  assert.equal(first.inbox.inflight, id);
  assert.equal(second.inbox.inflight, null);
});

test("A crash between take and acknowledgement is not resent", () => {
  const { dir } = tempInbox();
  // What a crash after the take leaves: the ledger names the ID as taken and
  // the claimed file is still there.
  const id = "3-00000000aaaabbbb";
  fs.writeFileSync(path.join(dir, `${id}.msg.taken`), JSON.stringify({ id, text: "maybe ran", deliver: "prompt" }), { mode: 0o600 });
  // A crash between the claim and the ledger write: no ledger entry at all.
  const early = "4-00000000ccccdddd";
  fs.writeFileSync(path.join(dir, `${early}.msg.taken`), JSON.stringify({ id: early, text: "claimed", deliver: "prompt" }), { mode: 0o600 });
  // A crash after the acknowledgement and before the ledger update keeps the acknowledgement.
  const acked = "5-00000000eeeeffff";
  fs.writeFileSync(path.join(dir, `${acked}.ack.json`), JSON.stringify({ id: acked, status: "started" }), { mode: 0o600 });
  fs.writeFileSync(path.join(dir, "ledger.json"), JSON.stringify({
    version: 1, entries: [{ id, state: "taken" }, { id: acked, state: "taken" }],
  }), { mode: 0o600 });
  const { inbox, submitted } = manual(dir); // the restart
  assert.equal(ackOf(dir, id), "unknown");
  assert.equal(ackOf(dir, early), "unknown");
  assert.equal(ackOf(dir, acked), "started");
  assert.deepEqual(ledger(dir), { [id]: "unknown", [acked]: "started", [early]: "unknown" });
  assert.ok(!fs.existsSync(path.join(dir, `${id}.msg.taken`)), "the claimed copy is gone");
  // The same message offered again is never submitted.
  put(dir, "maybe ran", { id });
  assert.deepEqual(inbox.scan(), [{ id, status: "rejected" }]);
  assert.equal(readJson(path.join(dir, `${id}.rejected.json`)).reason, "this message ID was already delivered");
  assert.deepEqual(submitted, []);
});

test("the poll refreshes the readiness marker as the reader's heartbeat", () => {
  const { dir } = tempInbox();
  const marker = path.join(dir, "ready.json");
  fs.writeFileSync(marker, "{}", { mode: 0o600 });
  fs.utimesSync(marker, new Date(1_000_000_000_000), new Date(1_000_000_000_000));
  const { ticks, clock } = manual(dir, { marker });
  assert.equal(ticks.length, 1);
  ticks[0]();
  assert.equal(Math.round(fs.statSync(marker).mtimeMs), clock.now);
});

test("the inbox directory must be this user's own, owner-only directory", () => {
  const { root, dir } = tempInbox();
  fs.chmodSync(dir, 0o755);
  assert.equal(prepareInbox(dir, uid), "");
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700, "a loose mode is tightened");
  const link = path.join(root, "linked.pi-inbox");
  fs.symlinkSync(dir, link);
  assert.equal(prepareInbox(link, uid), "the inbox is not a directory");
  assert.equal(prepareInbox(dir, uid + 1), "the inbox belongs to another user");
  assert.equal(prepareInbox(path.join(root, "other"), uid), "the inbox path is not a Nogging Pi inbox");
  const fresh = path.join(root, "fresh.pi-inbox");
  assert.equal(prepareInbox(fresh, uid), "");
  assert.equal(fs.statSync(fresh).mode & 0o777, 0o700);
  // A link swapped in where the inbox was is refused and its target left as it was.
  const target = path.join(root, "target");
  fs.mkdirSync(target, { mode: 0o755 });
  fs.chmodSync(target, 0o755);
  const swapped = path.join(root, "swapped.pi-inbox");
  fs.symlinkSync(target, swapped);
  assert.equal(prepareInbox(swapped, uid), "the inbox is not a directory");
  assert.equal(fs.statSync(target).mode & 0o777, 0o755);
});

test("one reader holds an inbox's lock at a time", async () => {
  const { dir } = tempInbox();
  const first = acquireReaderLock(dir);
  assert.ok(first, "the first reader takes the lock");
  assert.equal(acquireReaderLock(dir), null, "a second copy in the same process stays out");
  first.release();
  const second = acquireReaderLock(dir);
  assert.ok(second, "a released lock can be taken");
  second.release();
  assert.ok(!fs.existsSync(path.join(dir, READER_LOCK)));
  // A dead holder's lock is taken over.
  const dead = spawn("true");
  await new Promise((resolve) => dead.once("exit", resolve));
  fs.writeFileSync(path.join(dir, READER_LOCK), JSON.stringify({ pid: dead.pid, start_time: "1", token: "x" }), { mode: 0o600 });
  const third = acquireReaderLock(dir);
  assert.ok(third, "a stale lock is taken over");
  assert.equal(fs.readdirSync(dir).filter((n) => n.includes("lock")).length, 1, "nothing is left beside it");
  third.release();
});

test("the readiness marker names this process and the Pi session", () => {
  const { dir } = tempInbox();
  writeReadyMarker(dir, { getSessionId: () => "sid-1", getSessionFile: () => "/s/sid-1.jsonl" });
  const marker = readJson(path.join(dir, "ready.json"));
  assert.equal(marker.protocol, INBOX_PROTOCOL);
  assert.equal(marker.pid, process.pid);
  // Its value is checked against nogg's own reading by the contract test in pi-inbox.test.sh.
  assert.match(marker.start_time, /^\d+$/);
  assert.equal(marker.pi_session_id, "sid-1");
  assert.equal(marker.session_file, "/s/sid-1.jsonl");
  assert.ok(Date.parse(marker.written_at) > 0);
  assert.equal(fs.statSync(path.join(dir, "ready.json")).mode & 0o777, 0o600);
  // Another process's marker is not this process's to remove.
  fs.writeFileSync(path.join(dir, "ready.json"), JSON.stringify({ ...marker, pid: process.pid + 1 }), { mode: 0o600 });
  removeReadyMarker(dir);
  assert.ok(fs.existsSync(path.join(dir, "ready.json")));
});

// --- through the extension's default export ---------------------------------

// A fake Pi: `sendUserMessage` answers like Pi's prompt path, asynchronously.
function fakePi() {
  const handlers = new Map();
  const sent = [];
  const pi = {
    sent,
    handlers,
    running: false,
    on(event, fn) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(fn);
    },
    sendUserMessage(text, options) {
      sent.push({ text, options });
      setImmediate(async () => {
        const streaming = pi.running;
        await pi.fire("input", { text, source: "extension", streamingBehavior: streaming ? options?.deliverAs : undefined });
        if (streaming) return;
        await pi.fire("before_agent_start", { messageType: "user", prompt: text });
        pi.running = true;
        await pi.fire("agent_start");
      });
    },
    async fire(event, payload = {}, ctx = {}) {
      for (const fn of handlers.get(event) ?? []) await fn({ type: event, ...payload }, ctx);
    },
  };
  return pi;
}

const TUI = (sid = "sid-1") => ({
  mode: "tui",
  hasUI: true,
  isIdle: () => true,
  sessionManager: { getSessionId: () => sid, getSessionFile: () => `/s/${sid}.jsonl`, getBranch: () => [] },
});

function withEnv(env, fn) {
  const saved = {};
  for (const key of ["NOGG_SESSION_NAME", "NOGG_SESSION_AGENT", "NOGG_SESSION_ROOT", "NOGG_PI_INBOX"]) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  Object.assign(process.env, env);
  return Promise.resolve(fn()).finally(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

async function until(check, ms = 4000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}

const SESSION = (dir) => ({ NOGG_SESSION_NAME: "sf-lead-x", NOGG_SESSION_AGENT: "pi", NOGG_PI_INBOX: dir });

test("inert without NOGG_SESSION_NAME", async () => {
  const { dir } = tempInbox();
  fs.rmdirSync(dir);
  await withEnv({ NOGG_PI_INBOX: dir, NOGG_SESSION_AGENT: "pi" }, async () => {
    const pi = fakePi();
    mod.default(pi);
    assert.equal(pi.handlers.size, 0, "no handler is registered");
    assert.ok(!fs.existsSync(dir), "no inbox is created");
  });
});

test("the readiness marker is written on start and removed on quit, kept across a reload", async () => {
  const { dir } = tempInbox();
  await withEnv(SESSION(dir), async () => {
    const pi = fakePi();
    mod.default(pi);
    await pi.fire("session_start", { reason: "startup" }, { ...TUI(), mode: "print", hasUI: false });
    assert.ok(!fs.existsSync(path.join(dir, "ready.json")), "a non-interactive Pi writes no marker");
    await pi.fire("session_start", { reason: "startup" }, TUI("sid-1"));
    assert.equal(readJson(path.join(dir, "ready.json")).pi_session_id, "sid-1");
    await pi.fire("session_shutdown", { reason: "reload" });
    assert.ok(fs.existsSync(path.join(dir, "ready.json")), "a reload keeps the marker");
    await pi.fire("session_start", { reason: "reload" }, TUI("sid-1"));
    await pi.fire("session_shutdown", { reason: "quit" });
    assert.ok(!fs.existsSync(path.join(dir, "ready.json")), "quitting removes it");
  });
});

test("a message reaches Pi through the watched inbox; started, then queued behind the run", async () => {
  const { dir } = tempInbox();
  await withEnv(SESSION(dir), async () => {
    const pi = fakePi();
    mod.default(pi);
    await pi.fire("session_start", { reason: "startup" }, TUI());
    const id = put(dir, "hello pi");
    await until(() => ackOf(dir, id));
    assert.deepEqual(pi.sent, [{ text: "hello pi", options: { deliverAs: "followUp" } }]);
    assert.equal(ackOf(dir, id), "started");
    const next = put(dir, "and then");
    await until(() => ackOf(dir, next));
    assert.equal(ackOf(dir, next), "queued");
    await pi.fire("session_shutdown", { reason: "quit" });
  });
});

test("a second Pi in another window stays out of a live reader's inbox", async () => {
  const { dir } = tempInbox();
  const other = spawn("sleep", ["30"], { stdio: "ignore" });
  const gone = new Promise((resolve) => other.once("exit", resolve));
  try {
    await until(() => fs.existsSync(`/proc/${other.pid}/stat`));
    const stat = fs.readFileSync(`/proc/${other.pid}/stat`, "utf8");
    const start = stat.slice(stat.lastIndexOf(")") + 1).trim().split(/\s+/)[19];
    const holder = { pid: other.pid, start_time: start, token: "other" };
    fs.writeFileSync(path.join(dir, READER_LOCK), JSON.stringify(holder), { mode: 0o600 });
    fs.writeFileSync(path.join(dir, "ready.json"), JSON.stringify({ protocol: 1, pid: other.pid, start_time: start }), { mode: 0o600 });
    await withEnv(SESSION(dir), async () => {
      const pi = fakePi();
      mod.default(pi);
      await pi.fire("session_start", { reason: "startup" }, TUI());
      const id = put(dir, "not for the second Pi");
      await new Promise((r) => setTimeout(r, 1200));
      assert.ok(fs.existsSync(path.join(dir, `${id}.msg.json`)), "the second Pi takes nothing");
      assert.equal(readJson(path.join(dir, "ready.json")).pid, other.pid, "and leaves the marker alone");
      assert.equal(readJson(path.join(dir, READER_LOCK)).token, "other", "and the lock");
      assert.deepEqual(pi.sent, []);
      await pi.fire("session_shutdown", { reason: "quit" });
    });
  } finally {
    other.kill();
  }
  await gone;
  const taken = acquireReaderLock(dir);
  assert.ok(taken, "a lock whose holder is gone is free to take over");
  taken.release();
});

test("Readers starting together: only one takes the inbox", async () => {
  const { dir } = tempInbox();
  await withEnv(SESSION(dir), async () => {
    const runtimes = [fakePi(), fakePi()];
    for (const pi of runtimes) mod.default(pi);
    await Promise.all(runtimes.map((pi) => pi.fire("session_start", { reason: "startup" }, TUI())));
    const id = put(dir, "exactly one reader");
    await until(() => ackOf(dir, id));
    await new Promise((r) => setTimeout(r, 1100)); // one more poll of each runtime
    assert.deepEqual(runtimes.map((pi) => pi.sent.length).sort(), [0, 1]);
    const [reader, idle] = runtimes[0].sent.length ? runtimes : [runtimes[1], runtimes[0]];
    await idle.fire("session_shutdown", { reason: "quit" });
    assert.ok(fs.existsSync(path.join(dir, READER_LOCK)), "the idle runtime does not release the reader's lock");
    await reader.fire("session_shutdown", { reason: "quit" });
    assert.ok(!fs.existsSync(path.join(dir, READER_LOCK)), "the reader releases it on quit");
  });
});

test("After a reload there is one watcher", async () => {
  const { dir } = tempInbox();
  const realFs = createRequire(import.meta.url)("node:fs");
  const realWatch = realFs.watch;
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  const watchers = new Set();
  const timers = new Set();
  realFs.watch = (...args) => {
    const watcher = realWatch(...args);
    watchers.add(watcher);
    const close = watcher.close.bind(watcher);
    watcher.close = () => { watchers.delete(watcher); close(); };
    return watcher;
  };
  syncBuiltinESMExports();
  globalThis.setInterval = (fn, ms) => { const t = realSetInterval(fn, ms); timers.add(t); return t; };
  globalThis.clearInterval = (t) => { timers.delete(t); realClearInterval(t); };
  try {
    await withEnv(SESSION(dir), async () => {
      const before = fakePi();
      mod.default(before);
      await before.fire("session_start", { reason: "startup" }, TUI());
      await before.fire("session_start", { reason: "new" }, TUI("sid-2"));
      assert.equal(watchers.size, 1, "a second start in one runtime keeps one watcher");
      assert.equal(timers.size, 1);
      // /reload: the old runtime shuts down, then a new runtime loads and starts.
      await before.fire("session_shutdown", { reason: "reload" });
      assert.equal(watchers.size, 0, "shutdown closes the watcher");
      assert.equal(timers.size, 0, "shutdown stops the poll");
      await before.fire("session_shutdown", { reason: "reload" });
      const after = fakePi();
      mod.default(after);
      assert.ok(after.handlers.has("session_start"), "the new runtime registers again");
      await after.fire("session_start", { reason: "reload" }, TUI("sid-2"));
      assert.equal(watchers.size, 1);
      assert.equal(timers.size, 1);
      const id = put(dir, "after reload");
      await until(() => ackOf(dir, id));
      assert.equal(after.sent.length, 1);
      assert.equal(before.sent.length, 0, "the old runtime delivers nothing");
      await after.fire("session_shutdown", { reason: "quit" });
      assert.equal(watchers.size, 0);
      assert.equal(timers.size, 0);
    });
  } finally {
    realFs.watch = realWatch;
    syncBuiltinESMExports();
    globalThis.setInterval = realSetInterval;
    globalThis.clearInterval = realClearInterval;
  }
});
